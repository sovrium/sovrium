/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import { countDocumentLoads, MUTATION_ID_HEADER, recordRequests } from './_write-refresh'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Page, Request } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for the write-refresh contract, automation presses: every control
 * that starts an automation names its press with a mutation id, and a run that
 * answers `202` is followed from the moment the press was sent.
 *
 * Source story: docs/user-stories/as-developer/pages/data-loading/write-refresh/automation-presses.md
 *   → US-PAGES-DATA-LOADING-WRITE-REFRESH-AUTOMATION-PRESSES
 * Decision: DEC-1665 (amendment 1), DEC-1667 (amendment 1, and amendment 2, point 5)
 *
 * A sibling of `actions-and-reload.spec.ts`, whose ACTIONS-007 holds the button
 * whose run writes before its answer. A press carries a mutation id, and the page follows a run
 * answered `202` until it ends.
 *
 * Boots: the stock room for -001 and -002; the signed-in aisle tally for -003 and
 * -004. The regression boots both, in that order.
 */

const OPEN = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

/** The automation every press kind starts: it logs which control pressed it. */
const LOG_PRESS = 'log-press'

/** Each control's press, as the run logs it. */
const pressInput = (kind: string) => ({ type: 'automation', name: LOG_PRESS, inputData: { kind } })

/**
 * A stock room. `/stock` holds one control of each kind that starts an
 * automation: a button, a row action of the items grid, a menu item, an alert
 * dialog's confirm, a record sheet's footer action and an automation form; each
 * logs its own kind. `/counts` lists the shelf counts beside an awaited Count
 * aisle 4 button, whose run logs its start, waits ten seconds inside the run
 * (past the eight seconds a request holds its caller, so the press is answered
 * `202`), then logs its end.
 */
const STOCK_ROOM_APP = {
  name: 'stock-room-presses',
  tables: [
    {
      id: 1,
      name: 'stock_items',
      permissions: OPEN,
      fields: [{ id: 1, name: 'name', type: 'single-line-text', required: true }],
    },
    {
      id: 2,
      name: 'press_log',
      permissions: OPEN,
      fields: [{ id: 1, name: 'kind', type: 'single-line-text', required: true }],
    },
    {
      id: 3,
      name: 'shelf_counts',
      permissions: OPEN,
      fields: [{ id: 1, name: 'note', type: 'single-line-text', required: true }],
    },
  ],
  automations: [
    {
      name: LOG_PRESS,
      trigger: { type: 'manual' },
      actions: [
        {
          name: 'logKind',
          type: 'record',
          operator: 'create',
          props: { table: 'press_log', data: { kind: '{{trigger.data.body.kind}}' } },
        },
      ],
    },
    {
      name: 'count-aisle',
      trigger: { type: 'manual' },
      actions: [
        {
          name: 'logStart',
          type: 'record',
          operator: 'create',
          props: { table: 'shelf_counts', data: { note: 'Count started: aisle 4' } },
        },
        {
          // A wait of a minute or less sleeps inside the run, so the run is
          // still going when the request's eight-second budget runs out.
          name: 'countTheShelves',
          type: 'delay',
          operator: 'wait',
          props: { duration: '10s' },
        },
        {
          name: 'logEnd',
          type: 'record',
          operator: 'create',
          props: { table: 'shelf_counts', data: { note: 'Count finished: aisle 4, 212 boxes' } },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'stock',
      path: '/stock',
      meta: { lang: 'en-GB', title: 'Stock', description: 'The stock room' },
      components: [
        { type: 'text', element: 'h1', content: 'Stock room' },
        { type: 'button', content: 'Log a delivery', action: pressInput('button') },
        {
          type: 'table',
          props: { 'data-testid': 'items-grid' },
          dataSource: { table: 'stock_items' },
          columns: [
            { field: 'name', label: 'Item' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [{ label: 'Recount', action: pressInput('row action') }],
            },
          ],
        },
        {
          type: 'dropdown-menu',
          triggerLabel: 'More',
          props: { id: 'stock-more' },
          menuItems: [{ label: 'Log a stock check', action: pressInput('menu item') }],
        },
        {
          type: 'button',
          props: {
            id: 'open-reset',
            label: 'Reset the shelf',
            interactions: { click: { modal: 'confirm-reset' } },
          },
        },
        {
          type: 'alert-dialog',
          props: { id: 'confirm-reset', title: 'Reset the shelf?' },
          content: 'The shelf is emptied in the log.',
          cancelLabel: 'Cancel',
          confirmLabel: 'Yes, reset the shelf',
          action: pressInput('dialog confirm'),
        },
        {
          type: 'sheet',
          id: 'item',
          role: 'region',
          props: { title: 'Item' },
          dataSource: { table: 'stock_items' },
          recordFields: [{ name: 'name', type: 'single-line-text', label: 'Item' }],
          actions: [{ label: 'Send to audit', action: pressInput('record sheet') }],
        },
        {
          type: 'form',
          props: { id: 'press-form' },
          dataSource: { table: 'press_log' },
          action: { type: 'automation', name: LOG_PRESS },
        },
      ],
    },
    {
      name: 'counts',
      path: '/counts',
      meta: { lang: 'en-GB', title: 'Counts', description: 'The shelf counts' },
      components: [
        { type: 'text', element: 'h1', content: 'Shelf counts' },
        {
          type: 'list',
          props: { id: 'counts-list', 'data-testid': 'counts-list' },
          dataSource: { table: 'shelf_counts', sort: [{ field: 'note', direction: 'asc' }] },
          listDisplay: { itemTemplate: { title: '$record.note' } },
        },
        {
          // No refetch, no reload: the run's writes must reach the list on their own
          type: 'button',
          content: 'Count aisle 4',
          action: { type: 'automation', name: 'count-aisle', await: true },
        },
      ],
    },
  ],
} as const

async function resetStockRoom(executeQuery: ExecuteQueryFn): Promise<void> {
  await executeQuery('DELETE FROM press_log')
  await executeQuery('DELETE FROM shelf_counts')
  await executeQuery('DELETE FROM stock_items')
  await executeQuery("INSERT INTO stock_items (id, name) VALUES (1, 'Oak dowels, 8 mm')")
}

interface StockRoom {
  readonly page: Page
  readonly executeQuery: ExecuteQueryFn
}

const isPressOf =
  (automation: string) =>
  (request: Request): boolean =>
    request.method() === 'POST' &&
    new URL(request.url()).pathname === `/api/automations/${automation}/form-action`

const loggedKinds = async (executeQuery: ExecuteQueryFn): Promise<readonly string[]> =>
  (await executeQuery('SELECT kind FROM press_log ORDER BY id')).rows.map((row) => String(row.kind))

/** The stock keeper who runs the counts, signed in so her page holds a live connection. */
const NADIA = {
  name: 'Nadia Benali',
  email: 'nadia@stock-room.example',
  password: 'Nadia-Stock-2026!',
}

const SIGNED_IN = {
  read: 'authenticated',
  create: 'authenticated',
  update: 'authenticated',
} as const

/**
 * An aisle tally, read by a signed-in stock keeper. `log-count` (started from
 * `/tally`) only writes the count it was given into the counts log; the log's
 * `create` sets off `tally`, a record-triggered automation that copies the
 * count onto the aisle's total. So the total the page shows is written by a
 * run the page did NOT start, though the page's own press caused it: that
 * write must reach the page like any other change to the table.
 */
const AISLE_TALLY_APP = {
  name: 'stock-room-tally',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'shelf_counts',
      permissions: SIGNED_IN,
      fields: [{ id: 1, name: 'note', type: 'single-line-text', required: true }],
    },
    {
      id: 2,
      name: 'aisle_totals',
      permissions: SIGNED_IN,
      fields: [
        { id: 1, name: 'aisle', type: 'single-line-text', required: true },
        { id: 2, name: 'last_count', type: 'single-line-text' },
      ],
    },
  ],
  automations: [
    {
      name: 'log-count',
      trigger: { type: 'manual' },
      actions: [
        {
          name: 'logCount',
          type: 'record',
          operator: 'create',
          props: { table: 'shelf_counts', data: { note: '{{trigger.data.body.note}}' } },
        },
      ],
    },
    {
      name: 'tally',
      trigger: { type: 'record', table: 'shelf_counts', events: ['create'] },
      actions: [
        {
          name: 'copyOntoTheAisle',
          type: 'record',
          operator: 'update',
          props: {
            table: 'aisle_totals',
            id: '1',
            data: { last_count: '{{trigger.data.record.note}}' },
          },
        },
      ],
    },
  ],
  pages: [
    {
      name: 'tally',
      path: '/tally',
      access: 'authenticated',
      meta: { lang: 'en-GB', title: 'Tally', description: 'The aisle tally' },
      components: [
        { type: 'text', element: 'h1', content: 'Aisle tally' },
        {
          type: 'list',
          props: { id: 'tally-list', 'data-testid': 'tally-list' },
          dataSource: { table: 'aisle_totals' },
          listDisplay: { itemTemplate: { title: '$record.aisle: $record.last_count' } },
        },
        {
          type: 'list',
          props: { id: 'counts-log', 'data-testid': 'counts-log' },
          dataSource: { table: 'shelf_counts' },
          listDisplay: { itemTemplate: { title: '$record.note' } },
        },
        {
          // No refresh configured: the follow-up's write must reach the list on its own
          type: 'button',
          content: 'Count aisle 4',
          action: {
            type: 'automation',
            name: 'log-count',
            await: true,
            inputData: { note: 'Aisle 4 counted: 212 boxes' },
          },
        },
        {
          type: 'button',
          content: 'Recount aisle 4 and redraw',
          action: {
            type: 'automation',
            name: 'log-count',
            await: true,
            inputData: { note: 'Aisle 4 recounted: 208 boxes' },
            onSuccess: { reload: true },
          },
        },
      ],
    },
  ],
} as const

async function seedAisleTally(executeQuery: ExecuteQueryFn): Promise<void> {
  await executeQuery(
    "INSERT INTO aisle_totals (id, aisle, last_count) VALUES (1, 'Aisle 4', 'not counted yet')"
  )
}

/** What the stored aisle total reads now. */
const storedTotal = async (executeQuery: ExecuteQueryFn): Promise<string> =>
  String(
    (await executeQuery('SELECT last_count FROM aisle_totals WHERE id = 1')).rows[0]?.last_count
  )

// ─── Criteria ───────────────────────────────────────────────────────────────

/** APP-PAGES-WRITE-REFRESH-PRESSES-001 */
async function expectRunAnsweredLaterReachesTheList({
  page,
  executeQuery,
}: StockRoom): Promise<void> {
  // GIVEN: the shelf counts, empty, beside the Count aisle 4 button
  await resetStockRoom(executeQuery)
  await page.goto('/counts')
  await waitForIslandReady(page, '[data-island="list"]')
  const documents = countDocumentLoads(page)
  const presses = recordRequests(page, isPressOf('count-aisle'))
  const answered = page.waitForResponse((response) => isPressOf('count-aisle')(response.request()))

  // WHEN: the person presses Count aisle 4
  const pressedAt = Date.now()
  await page.getByRole('button', { name: 'Count aisle 4' }).click()

  // THEN: the press names itself with a mutation id the page chose
  await expect.poll(() => presses.all().length).toBe(1)
  expect(presses.all()[0]!.headers()[MUTATION_ID_HEADER]).toMatch(/^[A-Za-z0-9_-]{1,64}$/)

  // AND: it is answered 202, the run still going
  expect((await answered).status()).toBe(202)

  // AND: the count's start, written before the answer, shows in the list
  const list = page.getByTestId('counts-list')
  await expect(list.getByText('Count started: aisle 4')).toBeVisible({ timeout: 15_000 })

  // AND: its end, written after the answer, shows too (positive control: the run wrote it)
  await expect
    .poll(
      async () =>
        (await executeQuery("SELECT id FROM shelf_counts WHERE note LIKE 'Count finished%'")).rows
          .length,
      { timeout: 20_000 }
    )
    .toBe(1)
  await expect(list.getByText('Count finished: aisle 4, 212 boxes')).toBeVisible({
    timeout: 10_000,
  })

  // AND: it arrived as the run wrote it, long before the thirty-second window
  // that would read the list once more anyway, and no document was loaded
  expect(Date.now() - pressedAt).toBeLessThan(25_000)
  expect(documents.loads()).toBe(0)
}

/** The controls of `/stock`, each pressed once in turn. */
const PRESS_KINDS: ReadonlyArray<{
  readonly kind: string
  readonly press: (page: Page) => Promise<void>
}> = [
  {
    kind: 'button',
    press: (page) => page.getByRole('button', { name: 'Log a delivery' }).click(),
  },
  {
    kind: 'row action',
    press: (page) =>
      page
        .getByTestId('items-grid')
        .getByRole('row')
        .filter({ hasText: 'Oak dowels, 8 mm' })
        .getByRole('button', { name: 'Recount', exact: true })
        .click(),
  },
  {
    kind: 'menu item',
    press: async (page) => {
      await page.getByRole('button', { name: 'More' }).click()
      await page.getByRole('menuitem', { name: 'Log a stock check' }).click()
    },
  },
  {
    kind: 'dialog confirm',
    press: async (page) => {
      await page.locator('#open-reset').click()
      await page
        .getByRole('alertdialog')
        .getByRole('button', { name: 'Yes, reset the shelf' })
        .click()
    },
  },
  {
    kind: 'record sheet',
    press: async (page) => {
      await page.goto('/stock?record=1')
      const sheet = page.getByRole('region', { name: 'Item' })
      await expect(sheet.getByRole('textbox', { name: 'Item' })).toHaveValue('Oak dowels, 8 mm')
      await sheet.getByRole('button', { name: 'Send to audit' }).click()
    },
  },
  {
    kind: 'automation form',
    press: async (page) => {
      const form = page.locator('#press-form')
      await form.getByRole('textbox', { name: /kind/i }).fill('automation form')
      await form.getByRole('button', { name: /submit|save|send/i }).click()
    },
  },
]

/** APP-PAGES-WRITE-REFRESH-PRESSES-002 */
async function expectEveryPressKindSendsAMutationId({
  page,
  executeQuery,
}: StockRoom): Promise<void> {
  // GIVEN: the stock room, one control of each kind that starts an automation
  await resetStockRoom(executeQuery)
  await page.goto('/stock')
  await waitForIslandReady(page)
  const presses = recordRequests(page, isPressOf(LOG_PRESS))

  for (const [index, { kind, press }] of PRESS_KINDS.entries()) {
    // WHEN: the person presses it
    await press(page)

    // THEN: the run it started logged its kind (positive control: the press reached the server)
    await expect
      .poll(() => loggedKinds(executeQuery), { message: `the ${kind} started no run` })
      .toEqual(PRESS_KINDS.slice(0, index + 1).map((entry) => entry.kind))

    // AND: the press carried a mutation id the page chose
    expect(presses.all()[index]?.headers()[MUTATION_ID_HEADER], `the ${kind}`).toMatch(
      /^[A-Za-z0-9_-]{1,64}$/
    )
  }

  // AND: each press chose its own
  const ids = presses.all().map((request) => request.headers()[MUTATION_ID_HEADER])
  expect(new Set(ids).size).toBe(PRESS_KINDS.length)
}

/** APP-PAGES-WRITE-REFRESH-PRESSES-004 (Nadia signed in, the tally seeded) */
async function expectRedrawShowsTheFollowUpWrite({ page, executeQuery }: StockRoom): Promise<void> {
  // GIVEN: the aisle tally, aisle 4 not counted yet
  await page.goto('/tally')
  await waitForIslandReady(page, '[data-island="list"]')
  const tally = page.getByTestId('tally-list')
  await expect(tally.getByText('Aisle 4: not counted yet')).toBeVisible()
  const documents = countDocumentLoads(page)

  // WHEN: she presses Recount aisle 4 and redraw, whose button redraws the page on success
  await page.getByRole('button', { name: 'Recount aisle 4 and redraw', exact: true }).click()

  // THEN: the follow-up automation copied the recount onto the aisle (positive control)
  await expect
    .poll(() => storedTotal(executeQuery), { timeout: 15_000 })
    .toBe('Aisle 4 recounted: 208 boxes')
  expect(await storedTotal(executeQuery)).toBe('Aisle 4 recounted: 208 boxes')

  // AND: the redrawn page shows it, whether the redraw came before or after
  // that write, and the redraw loaded no document
  await expect(tally.getByText('Aisle 4: Aisle 4 recounted: 208 boxes')).toBeVisible({
    timeout: 10_000,
  })
  expect(documents.loads()).toBe(0)
}

// ─── Specs ──────────────────────────────────────────────────────────────────

test.describe('US-PAGES-DATA-LOADING-WRITE-REFRESH-AUTOMATION-PRESSES: Every automation press is followed from the moment it is sent', () => {
  test(
    'APP-PAGES-WRITE-REFRESH-PRESSES-001: an awaited automation press answered 202 shows what its run writes after the answer in the list on the page, with no refresh configured and no document loaded',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      test.setTimeout(90_000)
      // GIVEN: the shelf counts beside an awaited button whose run outlasts the request
      await startServerWithSchema(STOCK_ROOM_APP)
      // WHEN: the person presses Count aisle 4, answered 202
      // THEN: both counts the run logs show in the list as they are written, no document loaded
      await expectRunAnsweredLaterReachesTheList({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-PRESSES-002: a button, a row action, a menu item, a dialog confirm, a record sheet action and an automation form each send a mutation id of their own with their press',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      test.setTimeout(90_000)
      // GIVEN: the stock room, one control of each kind that starts an automation
      await startServerWithSchema(STOCK_ROOM_APP)
      // WHEN: each control is pressed in turn
      // THEN: each press starts its run and carries a mutation id no other press carried
      await expectEveryPressKindSendsAMutationId({ page, executeQuery })
    }
  )

  // A run started from the page writes a record, and the record-triggered automation that write
  // sets off updates the table the page lists. That change must reach the open page as another
  // account's does.
  test(
    'APP-PAGES-WRITE-REFRESH-PRESSES-003: a change written by a record-triggered automation that a press’s run set off reaches the signed-in reader’s list without a reload, as another writer’s change does',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Nadia, signed in, on the aisle tally, aisle 4 not counted yet
      await startServerWithSchema(AISLE_TALLY_APP)
      await seedAisleTally(executeQuery)
      await createAuthenticatedUser(NADIA)
      await page.goto('/tally')
      await waitForIslandReady(page, '[data-island="list"]')
      const tally = page.getByTestId('tally-list')
      await expect(tally.getByText('Aisle 4: not counted yet')).toBeVisible()
      const documents = countDocumentLoads(page)

      // AND (positive control: the page follows the table): a change made
      // outside the page reaches the list on its own
      const patched = await page.request.patch('/api/tables/aisle_totals/records/1', {
        data: { fields: { last_count: 'estimated: 200 boxes' } },
      })
      expect(patched.status()).toBe(200)
      await expect(tally.getByText('Aisle 4: estimated: 200 boxes')).toBeVisible({
        timeout: 10_000,
      })

      // WHEN: she presses Count aisle 4, whose run only logs the count
      await page.getByRole('button', { name: 'Count aisle 4', exact: true }).click()

      // THEN: the count the run wrote shows in the log (the press's own write)
      await expect(
        page.getByTestId('counts-log').getByText('Aisle 4 counted: 212 boxes')
      ).toBeVisible({ timeout: 10_000 })

      // AND: the follow-up automation copied it onto the aisle (positive control)
      await expect
        .poll(() => storedTotal(executeQuery), { timeout: 15_000 })
        .toBe('Aisle 4 counted: 212 boxes')
      expect(await storedTotal(executeQuery)).toBe('Aisle 4 counted: 212 boxes')

      // AND: that change reaches the tally on the open page, with no document loaded
      await expect(tally.getByText('Aisle 4: Aisle 4 counted: 212 boxes')).toBeVisible({
        timeout: 10_000,
      })
      expect(documents.loads()).toBe(0)
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-PRESSES-004: a press redrawing its page on success shows the signed-in reader what the record-triggered automation its run set off wrote, even when that write lands after the redraw',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Nadia, signed in, on the aisle tally, aisle 4 not counted yet
      await startServerWithSchema(AISLE_TALLY_APP)
      await seedAisleTally(executeQuery)
      await createAuthenticatedUser(NADIA)
      // WHEN: she presses Recount aisle 4 and redraw, whose button redraws the page on success
      // THEN: the redrawn page shows the recount the follow-up automation wrote, no document loaded
      await expectRedrawShowsTheFollowUpWrite({ page, executeQuery })
    }
  )

  test(
    'APP-PAGES-WRITE-REFRESH-PRESSES-REGRESSION: a stock count day, every control that starts an automation names its press, and a run that outlasts its answer still fills the list',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      test.setTimeout(120_000)
      await startServerWithSchema(STOCK_ROOM_APP)
      const stockRoom = { page, executeQuery }

      await test.step('APP-PAGES-WRITE-REFRESH-PRESSES-001: a run answered 202 still fills the list', async () => {
        await expectRunAnsweredLaterReachesTheList(stockRoom)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-PRESSES-002: every press kind sends a mutation id', async () => {
        await expectEveryPressKindSendsAMutationId(stockRoom)
      })

      // Reboot: the aisle tally, read by a signed-in stock keeper, on a fresh database
      await startServerWithSchema(AISLE_TALLY_APP, { freshDatabase: true })
      await seedAisleTally(executeQuery)
      await createAuthenticatedUser(NADIA)

      await test.step('APP-PAGES-WRITE-REFRESH-PRESSES-004: a redraw shows a follow-up run’s write', async () => {
        await expectRedrawShowsTheFollowUpWrite(stockRoom)
      })

      await test.step('APP-PAGES-WRITE-REFRESH-PRESSES-003: a follow-up run’s write reaches the open list without a reload', async () => {
        // Reset through the records API, as any writer would: a raw SQL write
        // bypasses the write generations, so the page's cached read would never see it
        const reset = await page.request.patch('/api/tables/aisle_totals/records/1', {
          data: { fields: { last_count: 'not counted yet' } },
        })
        expect(reset.status()).toBe(200)
        await page.goto('/tally')
        await waitForIslandReady(page, '[data-island="list"]')
        const tally = page.getByTestId('tally-list')
        await expect(tally.getByText('Aisle 4: not counted yet')).toBeVisible()
        const documents = countDocumentLoads(page)
        await page.getByRole('button', { name: 'Count aisle 4', exact: true }).click()
        await expect(
          page.getByTestId('counts-log').getByText('Aisle 4 counted: 212 boxes')
        ).toBeVisible({ timeout: 10_000 })
        await expect
          .poll(() => storedTotal(executeQuery), { timeout: 15_000 })
          .toBe('Aisle 4 counted: 212 boxes')
        await expect(tally.getByText('Aisle 4: Aisle 4 counted: 212 boxes')).toBeVisible({
          timeout: 10_000,
        })
        expect(documents.loads()).toBe(0)
      })
    }
  )
})
