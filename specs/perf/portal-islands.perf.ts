/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { commitFilterRow, pickFilterField } from '@/specs/helpers/filter-bar-rows'
import {
  countRequests,
  quantile,
  settleAfterScroll,
  startNetworkLog,
  timeUntil,
  waitForQuiet,
  type NetworkLog,
} from './_perf-measure'
import { perfDialects, perfMode, perfRecorder } from './_perf-record'
import {
  clickAndSettle,
  returnAndSettle,
  heading,
  measurePageLoad,
  measureTtfb,
  recordInteraction,
  revisitNote,
  settleOn,
  sidebarLink,
  type Record,
} from './_perf-scenarios'
import {
  PORTAL_DESK,
  PORTAL_DESK_FILTER_TEST_ID,
  PORTAL_DESK_GRID_TEST_ID,
  PORTAL_FETCH_BUTTON,
  PORTAL_GRID_TEST_ID,
  PORTAL_MESSAGE_KPI_LABEL,
  PORTAL_TASK_DIALOG_BUTTON,
  PORTAL_TASK_KPI_LABEL,
  portalIslandsApp,
  portalIslandsSeed,
  PORTAL_ROW_COUNTS,
} from './shapes/portal-islands'
import type { APIRequestContext, Page, WebSocket } from '@playwright/test'

/**
 * Performance check, shape `portal-islands`: a staff portal of about fifteen
 * islands per page, and the moments a reader lives through on it.
 *
 * | Scenario | What it measures |
 * |---|---|
 * | `load` | the home page, as every page load is measured |
 * | `navigation` | a sidebar click: document loads, requests, the section-only entry appearing |
 * | `revisit` | back to a page already seen, by its link |
 * | `back-forward` | back to it with the browser's Back |
 * | `own-write` | the writer's own write appearing in a figure on her page |
 * | `two-contexts` | another user's write appearing on her page |
 * | `row-burst` | another user's batch of {@link BURST_ROWS} new tasks reaching her open page over its one connection |
 * | `filter-page:read-ahead` | the grid and its pager coming into view: the next page read ahead |
 * | `filter-page` | turning the grid's page once it was read ahead: the turn reads nothing itself, and the page after it is read ahead |
 * | `filter-page:filter` | a filter added in the task desk's filter bar, read by its grid |
 * | `write-refresh:<kind>` | per write kind: document loads and which elements re-read |
 * | `write-refresh:grid-<edit,delete,create>` | a grid write on the task desk: document loads (0), and the requests after the answer (the batched re-read of the figure) |
 *
 * `revisit` and `back-forward` also count the requests ANSWERED BEFORE the page
 * is visible (`answered-before-visible`): a revisit shown from what the browser
 * holds answers none, even while it reads again behind, so the plain request
 * count cannot tell the two apart.
 *
 * A value of `null` (never reached within the limit) or a refresh count of 0 is a measurement,
 * written down like any other, not a failure.
 *
 * Driven by `bun run perf:check` (`docs/infrastructure/testing/performance-check.md`);
 * tagged `@perf`, outside `@regression` and outside the full suite.
 */

/** How long a write may take to show before the scenario records it as never shown. */
const VISIBLE_LIMIT_MS = 5000

/** Runs a timed interaction is repeated over. */
const INTERACTION_RUNS = 10

const kpiValue = (page: Page, label: string) =>
  page
    .locator('[data-component="kpi"]')
    .filter({ has: page.getByText(label, { exact: true }) })
    .locator('[data-role="kpi-value"]')

const kpiShows = (page: Page, label: string, figure: number) => async () =>
  (
    (await kpiValue(page, label)
      .textContent()
      .catch(() => '')) ?? ''
  ).replace(/\D/g, '') === String(figure)

/** The desk's grid, its rows and one row's cell. */
const deskGrid = (page: Page) => page.getByTestId(PORTAL_DESK_GRID_TEST_ID)
const deskRow = (page: Page, title: string | RegExp) =>
  deskGrid(page)
    .locator('tbody tr[data-slot="table-row"]:not([data-add-row])')
    .filter({ hasText: title })

const TASK_WRITE = /^\/api\/tables\/tasks\/records(?:\/\d+)?$/

/** Rows in the other user's burst: the most one write sends as row events, not one `resync`. */
const BURST_ROWS = 100

/** The page connection's frames that carry a row change (DEC-1675). */
const ROW_FRAME = /^(change|delete|resync)$/

/**
 * Watch the page's own connection (`/api/realtime/connection`): how many it
 * opens, and the row frames it is sent, by type. Attached before the page
 * loads, so the connection the page opens on its way is the one watched.
 */
const watchPageConnection = (page: Page) => {
  const state = { opened: 0, frames: new Map<string, number>() }
  const onSocket = (socket: WebSocket): void => {
    if (!socket.url().includes('/api/realtime/connection')) return
    state.opened++
    socket.on('framereceived', ({ payload }) => {
      const type = (() => {
        try {
          return String((JSON.parse(String(payload)) as { type?: unknown }).type)
        } catch {
          return ''
        }
      })()
      if (ROW_FRAME.test(type)) state.frames.set(type, (state.frames.get(type) ?? 0) + 1)
    })
  }
  page.on('websocket', onSocket)
  return {
    opened: () => state.opened,
    frames: (type?: string) =>
      type === undefined
        ? [...state.frames.values()].reduce((sum, count) => sum + count, 0)
        : (state.frames.get(type) ?? 0),
    stop: () => page.off('websocket', onSocket),
  }
}

/**
 * Record one grid write on the desk: the document loads of the whole stretch,
 * and the requests started once the write was answered, the batched re-read
 * (`POST /api/reads`) among them.
 */
const recordGridWrite = (record: Record, scenario: string, log: NetworkLog): void => {
  const write = log.entries.find(
    (entry) => entry.kind === 'api-write' && TASK_WRITE.test(entry.path)
  )
  if (write?.answeredSeq === undefined)
    throw new Error(`${scenario}: the grid write was never answered`)
  // Ordered by the browser's event sequence, not by Node's clock: the answer's
  // `endedAt` is stamped after an await, so a re-read started one browser turn
  // after a small answer could carry an earlier `startedAt` and go uncounted.
  const answeredSeq = write.answeredSeq
  const after = log.entries.filter(
    (entry) =>
      entry !== write &&
      entry.kind !== 'asset' &&
      entry.kind !== 'document' &&
      entry.seq > answeredSeq
  )
  record(scenario, 'document-loads', countRequests(log.entries).documents)
  record(scenario, 'requests-after-answer', after.length)
  record(scenario, 'batched-rereads', after.filter((entry) => entry.path === '/api/reads').length)
}

/** The grid writes, each from a settled desk: an edit, a delete and a create. */
const gridWriteScenarios = async (page: Page, record: Record): Promise<void> => {
  let log = await settleOn(page, PORTAL_DESK.path, PORTAL_DESK.title)
  const edited = deskRow(page, /^Task /).first()
  // The title is the row's first cell.
  await edited.getByRole('gridcell').first().dblclick()
  const editor = page.locator('td input:focus, td textarea:focus')
  await editor.fill('Edited by the performance check')
  await editor.press('Enter')
  await expect(deskRow(page, 'Edited by the performance check')).toHaveCount(1)
  await waitForQuiet(page, log)
  recordGridWrite(record, 'write-refresh:grid-edit', log)
  log.stop()

  log = await settleOn(page, PORTAL_DESK.path, PORTAL_DESK.title)
  await deskRow(page, 'Edited by the performance check')
    .getByRole('button', { name: 'Delete' })
    .click()
  await expect(deskRow(page, 'Edited by the performance check')).toHaveCount(0)
  await waitForQuiet(page, log)
  recordGridWrite(record, 'write-refresh:grid-delete', log)
  log.stop()

  log = await settleOn(page, PORTAL_DESK.path, PORTAL_DESK.title)
  await deskGrid(page)
    .locator('tr[data-add-row]')
    .getByRole('button', { name: /new (row|record)/i })
    .click()
  const title = deskGrid(page).locator('tr[data-add-row] td[data-field="title"] input')
  await title.fill('A Created by the performance check')
  await title.press('Enter')
  await expect(deskRow(page, 'A Created by the performance check')).toHaveCount(1)
  await waitForQuiet(page, log)
  recordGridWrite(record, 'write-refresh:grid-create', log)
  log.stop()
}

/** Add `status is done` in the desk's filter bar; resolves once the grid shows only done tasks. */
const addDeskFilter = async (page: Page): Promise<{ readonly appliedAt: number }> => {
  const bar = page.getByTestId(PORTAL_DESK_FILTER_TEST_ID)
  await pickFilterField(bar, 'status')
  await bar.locator('[data-filter-operator-select]').last().selectOption('eq')
  const value = bar.locator('[data-filter-value-input]')
  await ((await value.evaluate((node) => node.tagName)) === 'SELECT'
    ? value.selectOption('done')
    : value.fill('done'))
  const appliedAt = Date.now()
  await commitFilterRow(bar)
  // Settled on what the grid SHOWS, not on the network: a quiet window counted
  // from before the clicks would end at once, and once the read-ahead lands the
  // filter may need no request at all.
  const statuses = deskGrid(page).locator('tbody tr[data-slot="table-row"]:not([data-add-row])')
  await expect
    .poll(async () => {
      const texts = await statuses.evaluateAll((rows) =>
        rows.map((row) => row.querySelectorAll('td')[1]?.textContent?.trim() ?? '')
      )
      return texts.length > 0 && texts.every((text) => text === 'done')
    })
    .toBe(true)
  return { appliedAt }
}

/** A second signed-in user, on her own request context. */
const secondUser = async (
  newContext: (options: { baseURL: string }) => Promise<APIRequestContext>,
  baseURL: string
): Promise<APIRequestContext> => {
  const context = await newContext({ baseURL })
  const credentials = { email: 'second-user@example.com', password: 'SecondUser123!' }
  await context.post('/api/auth/sign-up/email', { data: { ...credentials, name: 'Second user' } })
  const signedIn = await context.post('/api/auth/sign-in/email', { data: credentials })
  if (!signedIn.ok()) throw new Error(`the second user could not sign in: ${signedIn.status()}`)
  return context
}

/** The counts scenarios, each run once. */
const countScenarios = async (
  page: Page,
  record: Record,
  newContext: (options: { baseURL: string }) => Promise<APIRequestContext>
): Promise<void> => {
  await measurePageLoad(page, '/', 'load', record)

  // navigation: a sidebar click from home to a section page.
  let log = await settleOn(page, '/', 'Home')
  await clickAndSettle(page, log, () => sidebarLink(page, 'Projects').click(), 'Projects')
  recordInteraction(record, 'navigation', log)
  record(
    'navigation',
    'section-entry-shown',
    (await sidebarLink(page, 'Project board').count()) > 0 ? 1 : 0
  )
  log.stop()

  // revisit: back to home by its link, after the section page.
  log = startNetworkLog(page)
  const revisit = await returnAndSettle(page, log, () => sidebarLink(page, 'Home').click(), 'Home')
  recordInteraction(record, 'revisit', log, await revisitNote(page))
  record('revisit', 'answered-before-visible', revisit.answeredBeforeVisible)
  log.stop()

  // back-forward: home -> projects, then the browser's Back.
  log = await settleOn(page, '/', 'Home')
  await clickAndSettle(page, log, () => sidebarLink(page, 'Projects').click(), 'Projects')
  log.stop()
  log = startNetworkLog(page)
  const back = await returnAndSettle(page, log, () => page.goBack(), 'Home')
  recordInteraction(record, 'back-forward', log, await revisitNote(page))
  record('back-forward', 'answered-before-visible', back.answeredBeforeVisible)
  log.stop()

  // filter-page:read-ahead, then filter-page: the grid's next page. A reader
  // reaches the pager before she presses it, and the grid reads the next page
  // once the pager is in view (`hooks/use-read-ahead.ts`): that read is counted
  // where it happens, and the turn after it reads nothing for the page it
  // shows; what its window holds is the read ahead of the page after.
  // The grid is drawn below the fold and mounts as it comes into view, so the
  // window of `filter-page:read-ahead` holds the grid and its pager coming
  // into view, whatever the mount reads with it.
  log = await settleOn(page, '/', 'Home')
  await waitForQuiet(page, log)
  log.stop()
  log = startNetworkLog(page)
  const grid = page.getByTestId(PORTAL_GRID_TEST_ID)
  await grid.scrollIntoViewIfNeeded()
  const next = grid.getByRole('button', { name: /next/i }).first()
  await next.scrollIntoViewIfNeeded()
  // Held for a rendered frame and a quiet window counted from the scroll, so
  // the read ahead is sent here on every run, never in the turn's window.
  await settleAfterScroll(page, log)
  recordInteraction(record, 'filter-page:read-ahead', log)
  log.stop()
  log = startNetworkLog(page)
  await next.click()
  await waitForQuiet(page, log)
  recordInteraction(record, 'filter-page', log)
  log.stop()

  // filter-page:filter: a filter added in the desk's bar, read by its grid.
  log = await settleOn(page, PORTAL_DESK.path, PORTAL_DESK.title)
  await addDeskFilter(page)
  await waitForQuiet(page, log)
  recordInteraction(record, 'filter-page:filter', log)
  log.stop()
  // The bar keeps a signed-in reader's conditions in her view state (DEC-1828
  // A1), so the desk would open filtered for every step after this one. Take
  // the filter off again, outside any measured window, and wait for that save
  // to land before the next step leaves the page.
  const filterRemoved = page.waitForResponse((response) =>
    response.url().includes('/api/view-state/')
  )
  await page
    .getByTestId(PORTAL_DESK_FILTER_TEST_ID)
    .getByRole('button', { name: /^Remove .+ filter$/ })
    .click()
  await filterRemoved

  // own-write and write-refresh:dialog-form: a task created in the dialog form.
  let tasks: number = PORTAL_ROW_COUNTS.tasks
  log = await settleOn(page, '/projects', 'Projects')
  await page.locator(`#${PORTAL_TASK_DIALOG_BUTTON}`).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox').first().fill('Created by the performance check')
  await dialog.getByRole('button', { name: 'Save task' }).click()
  tasks++
  const ownWriteMs = await timeUntil(kpiShows(page, PORTAL_TASK_KPI_LABEL, tasks), VISIBLE_LIMIT_MS)
  await waitForQuiet(page, log)
  recordInteraction(record, 'write-refresh:dialog-form', log)
  record('write-refresh:dialog-form', 'kpi-refreshed', ownWriteMs === null ? 0 : 1)
  record('own-write', 'kpi-refreshed', ownWriteMs === null ? 0 : 1)
  record('own-write', 'document-loads', countRequests(log.entries).documents)
  log.stop()

  // write-refresh:fetch-action: a message logged by a scripted action.
  let messages: number = PORTAL_ROW_COUNTS.messages
  log = await settleOn(page, '/projects', 'Projects')
  await page.locator(`#${PORTAL_FETCH_BUTTON}`).click()
  messages++
  const fetchMs = await timeUntil(
    kpiShows(page, PORTAL_MESSAGE_KPI_LABEL, messages),
    VISIBLE_LIMIT_MS
  )
  await waitForQuiet(page, log)
  recordInteraction(record, 'write-refresh:fetch-action', log)
  record('write-refresh:fetch-action', 'kpi-refreshed', fetchMs === null ? 0 : 1)
  log.stop()

  // two-contexts: another user creates a task; does this reader's page show it?
  const connection = watchPageConnection(page)
  log = await settleOn(page, '/projects', 'Projects')
  const other = await secondUser(newContext, new URL(page.url()).origin)
  const created = await other.post('/api/tables/tasks/records', {
    data: { title: 'Created by another user' },
  })
  if (!created.ok()) throw new Error(`the second user's write failed: ${created.status()}`)
  tasks++
  const otherMs = await timeUntil(kpiShows(page, PORTAL_TASK_KPI_LABEL, tasks), VISIBLE_LIMIT_MS)
  await waitForQuiet(page, log)
  recordInteraction(record, 'two-contexts', log)
  record('two-contexts', 'kpi-refreshed', otherMs === null ? 0 : 1)
  record('write-refresh:other-user', 'kpi-refreshed', otherMs === null ? 0 : 1)
  record('write-refresh:other-user', 'document-loads', countRequests(log.entries).documents)
  log.stop()

  // row-burst: the same user creates BURST_ROWS tasks in one write, on the
  // same open page. What it counts is the reader's side of a burst: the row
  // frames her one connection is sent (one per row, no `resync` at this size),
  // the connections opened for it (none: it rides the page's), and the
  // requests her page makes in answer (the derived figures read again once,
  // coalesced, DEC-1675 point 4). The writer's own statements are the batch's
  // `X-Sovrium-Db-Queries`. The statements the server issues ON BEHALF OF the
  // connection (the standing check, DEC-1675 Amendment 1 point 6) are not
  // here: no counter attributes a statement to a connection, nor counts one
  // outside a request (`docs/infrastructure/testing/performance-check.md`).
  const openedBefore = connection.opened()
  const framesBefore = connection.frames()
  log = startNetworkLog(page)
  // Titled like the seed (`Task …`): the desk's grid writes that follow edit its first such row.
  const burst = await other.post('/api/tables/tasks/records/batch', {
    data: {
      records: Array.from({ length: BURST_ROWS }, (_, index) => ({
        fields: { title: `Task ${index + 1} of the burst` },
      })),
    },
  })
  if (!burst.ok()) throw new Error(`the second user's burst failed: ${burst.status()}`)
  tasks += BURST_ROWS
  const burstMs = await timeUntil(kpiShows(page, PORTAL_TASK_KPI_LABEL, tasks), VISIBLE_LIMIT_MS)
  await timeUntil(async () => connection.frames() - framesBefore >= BURST_ROWS, VISIBLE_LIMIT_MS)
  await waitForQuiet(page, log)
  const burstCounts = countRequests(log.entries)
  record('row-burst', 'row-frames', connection.frames() - framesBefore)
  record('row-burst', 'resync-frames', connection.frames('resync'))
  record('row-burst', 'connections-opened', connection.opened() - openedBefore)
  record('row-burst', 'page-connections', connection.opened())
  record('row-burst', 'document-loads', burstCounts.documents)
  record('row-burst', 'api-requests', burstCounts.api)
  record('row-burst', 'sql-statements-api', burstCounts.sqlApiTotal)
  record('row-burst', 'kpi-refreshed', burstMs === null ? 0 : 1)
  const writerSql = burst.headers()['x-sovrium-db-queries']
  record('row-burst', 'sql-statements-writer', writerSql === undefined ? null : Number(writerSql))
  log.stop()
  connection.stop()
  await other.dispose()

  // write-refresh:grid-*: last, since they change the tasks the figures count.
  await gridWriteScenarios(page, record)
}

/** The timed scenarios: each interaction repeated, reported as percentiles. */
const timedScenarios = async (
  page: Page,
  record: Record,
  newContext: (options: { baseURL: string }) => Promise<APIRequestContext>
): Promise<void> => {
  await measureTtfb(page, '/', 'load', record)

  const navigation: number[] = []
  const navigationVisible: number[] = []
  const revisit: number[] = []
  const backForward: number[] = []
  const filterPage: number[] = []
  const filterAdd: number[] = []
  for (let run = 0; run < INTERACTION_RUNS; run++) {
    let log = await settleOn(page, '/', 'Home')
    const toProjects = await clickAndSettle(
      page,
      log,
      () => sidebarLink(page, 'Projects').click(),
      'Projects'
    )
    navigation.push(toProjects.settledMs)
    navigationVisible.push(toProjects.visibleMs)
    log.stop()
    log = startNetworkLog(page)
    revisit.push(
      (await clickAndSettle(page, log, () => sidebarLink(page, 'Home').click(), 'Home')).visibleMs
    )
    log.stop()
    log = startNetworkLog(page)
    await clickAndSettle(page, log, () => sidebarLink(page, 'Projects').click(), 'Projects')
    log.stop()
    log = startNetworkLog(page)
    backForward.push((await clickAndSettle(page, log, () => page.goBack(), 'Home')).visibleMs)
    log.stop()

    log = startNetworkLog(page)
    const grid = page.getByTestId(PORTAL_GRID_TEST_ID)
    await grid.scrollIntoViewIfNeeded()
    await waitForQuiet(page, log)
    const start = Date.now()
    await grid.getByRole('button', { name: /next/i }).first().click()
    await waitForQuiet(page, log)
    filterPage.push(Math.max(0, log.lastActivity() - start))
    log.stop()

    log = await settleOn(page, PORTAL_DESK.path, PORTAL_DESK.title)
    const { appliedAt } = await addDeskFilter(page)
    const shownAt = Date.now()
    await waitForQuiet(page, log)
    filterAdd.push(Math.max(0, Math.max(shownAt, log.lastActivity()) - appliedAt))
    log.stop()
  }
  record('navigation', 'click-to-visible-p50', quantile(navigationVisible, 0.5), 'ms')
  record('navigation', 'click-to-settled-p50', quantile(navigation, 0.5), 'ms')
  record('navigation', 'click-to-settled-p75', quantile(navigation, 0.75), 'ms')
  record('revisit', 'click-to-visible-p50', quantile(revisit, 0.5), 'ms')
  record('revisit', 'click-to-visible-p75', quantile(revisit, 0.75), 'ms')
  record('back-forward', 'back-to-visible-p50', quantile(backForward, 0.5), 'ms')
  record('back-forward', 'back-to-visible-p75', quantile(backForward, 0.75), 'ms')
  record('filter-page', 'click-to-settled-p75', quantile(filterPage, 0.75), 'ms')
  record('filter-page:filter', 'click-to-settled-p75', quantile(filterAdd, 0.75), 'ms')

  // own-write: from the click on Save to the figure moving, or null.
  let tasks: number = PORTAL_ROW_COUNTS.tasks
  const ownWrite: (number | null)[] = []
  for (let run = 0; run < 3; run++) {
    const log = await settleOn(page, '/projects', 'Projects')
    await page.locator(`#${PORTAL_TASK_DIALOG_BUTTON}`).click()
    const dialog = page.getByRole('dialog')
    await dialog
      .getByRole('textbox')
      .first()
      .fill(`Timed write ${run + 1}`)
    await dialog.getByRole('button', { name: 'Save task' }).click()
    tasks++
    ownWrite.push(await timeUntil(kpiShows(page, PORTAL_TASK_KPI_LABEL, tasks), VISIBLE_LIMIT_MS))
    await waitForQuiet(page, log)
    log.stop()
  }
  const shown = ownWrite.filter((value): value is number => value !== null)
  record('own-write', 'write-to-visible-p75', quantile(shown, 0.75), 'ms')
  record('own-write', 'not-shown-runs', ownWrite.length - shown.length)

  // two-contexts: another user's write to visible, or null.
  const log = await settleOn(page, '/projects', 'Projects')
  const other = await secondUser(newContext, new URL(page.url()).origin)
  await other.post('/api/tables/tasks/records', { data: { title: 'Timed other write' } })
  tasks++
  record(
    'two-contexts',
    'write-to-visible',
    await timeUntil(kpiShows(page, PORTAL_TASK_KPI_LABEL, tasks), VISIBLE_LIMIT_MS),
    'ms'
  )
  log.stop()
  await other.dispose()
}

for (const dialect of perfDialects()) {
  test.describe(`PERF portal-islands [${dialect}]`, () => {
    test(
      `PERF-PORTAL-ISLANDS-${dialect.toUpperCase()}: a staff portal of fifteen islands a page`,
      { tag: ['@perf'] },
      async (
        { startServerWithSchema, createAuthenticatedUser, executeQuery, page, playwright },
        testInfo
      ) => {
        test.setTimeout(900_000)
        const record = perfRecorder(testInfo, 'portal-islands', dialect)
        await startServerWithSchema(portalIslandsApp, {
          databaseEngine: dialect,
          env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
        })
        for (const statement of portalIslandsSeed()) await executeQuery(statement)
        await createAuthenticatedUser()
        const newContext = (options: { baseURL: string }) => playwright.request.newContext(options)

        await (perfMode() === 'counts'
          ? countScenarios(page, record, newContext)
          : timedScenarios(page, record, newContext))

        // The control that the shape drew at all.
        await page.goto('/')
        await expect(heading(page, 'Home')).toBeVisible()
      }
    )
  })
}
