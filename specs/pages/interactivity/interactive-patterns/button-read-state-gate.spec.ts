/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Page, Request } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for a button that follows what a data component on its page last
 * READ: `hiddenWhenRead` and `disabledWhenRead`.
 *
 * Source: docs/user-stories/as-developer/pages/interactivity/interactive-patterns.md
 *   → US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-READ-STATE-GATE
 * Schema: src/domain/models/app/pages/components/read-state-gate.ts
 *   → ReadStateGateSchema; button.ts → `hiddenWhenRead`, `disabledWhenRead`
 *
 * The grids read mocked endpoints (`page.route`), so each test controls
 * exactly what a read answers and when it changes; the channel page reads a
 * real table whose reads are made to fail in the browser.
 */

/** The pending access requests the `/access` grid lists. */
const PENDING_PATTERN = '**/api/mock/pending-requests**'

/** Every write the `/access` page sends. */
const WRITE_PATTERN = '**/api/mock/access/**'

/** The quotes reads of the `/quotes` page, search included. */
const QUOTES_READS = '**/api/tables/quotes/records**'

/** One pending request, as the access endpoint answers it. */
const NADIA_REQUEST = {
  id: 'req-41',
  email: 'nadia.benali@example.com',
  scope: 'Finance workspace',
}

/** The request the Request access button files when pressed. */
const NEW_REQUEST = {
  id: 'req-42',
  email: 'nadia.benali@example.com',
  scope: 'Finance workspace',
}

/**
 * Three pages, each isolating one use of the gate:
 *  - /access — Request access is HIDDEN while the pending grid is loading or
 *    lists a request, and comes back when a Withdraw empties it;
 *  - /failing — New request is DISABLED while the requests grid's read failed;
 *  - /quotes — New quote, on a toolbar sharing the `quotes` channel with the
 *    grid, is DISABLED while that channel's read failed; the search stays usable.
 */
const readStateApp = {
  name: 'button-read-state-gate-app',
  tables: [
    {
      name: 'quotes',
      fields: [
        { name: 'reference', type: 'single-line-text' },
        { name: 'client', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'access',
      name: 'access',
      path: '/access',
      meta: { lang: 'en-US', title: 'Access', description: 'Workspace access' },
      components: [
        {
          type: 'button',
          content: 'Request access',
          props: { id: 'request-access-btn' },
          hiddenWhenRead: { component: 'pending-requests', state: ['loading', 'nonEmpty'] },
          action: {
            type: 'fetch',
            url: '/api/mock/access/request',
            method: 'POST',
            body: { scope: 'Finance workspace' },
            onSuccess: { type: 'toast', message: 'Access requested' },
          },
        },
        {
          type: 'table',
          props: { id: 'pending-requests', 'aria-label': 'Pending requests' },
          dataSource: {
            system: { endpoint: '/api/mock/pending-requests', rowsKey: 'items', idKey: 'id' },
          },
          columns: [
            { field: 'email', label: 'Account' },
            { field: 'scope', label: 'Scope' },
            {
              type: 'actions',
              label: 'Actions',
              actions: [
                {
                  label: 'Withdraw',
                  action: {
                    type: 'fetch',
                    url: '/api/mock/access/withdraw',
                    method: 'POST',
                    body: { id: '$record.id' },
                    onSuccess: {
                      type: 'toast',
                      message: 'Request withdrawn',
                    },
                  },
                },
              ],
            },
          ],
        },
      ],
    },
    {
      id: 'failing',
      name: 'failing',
      path: '/failing',
      meta: { lang: 'en-US', title: 'Requests', description: 'Access requests' },
      components: [
        {
          type: 'button',
          content: 'New request',
          props: { id: 'new-request-btn' },
          disabledWhenRead: { component: 'requests-grid', state: 'failed' },
          action: {
            type: 'fetch',
            url: '/api/mock/access/request',
            method: 'POST',
            body: { scope: 'Finance workspace' },
            onSuccess: { type: 'toast', message: 'Access requested' },
          },
        },
        {
          type: 'table',
          props: { id: 'requests-grid', 'aria-label': 'Access requests' },
          dataSource: {
            system: { endpoint: '/api/mock/pending-requests', rowsKey: 'items', idKey: 'id' },
          },
          columns: [
            { field: 'email', label: 'Account' },
            { field: 'scope', label: 'Scope' },
          ],
        },
      ],
    },
    {
      id: 'quotes',
      name: 'quotes',
      path: '/quotes',
      meta: { lang: 'en-US', title: 'Quotes', description: 'Quotes' },
      components: [
        {
          type: 'container',
          props: { role: 'toolbar', 'aria-label': 'Quote controls' },
          children: [
            {
              type: 'search-input',
              placeholder: 'Search quotes',
              props: { 'aria-label': 'Search quotes' },
              publishes: { bindTo: 'quotes', param: 'q' },
            },
            {
              type: 'button',
              content: 'New quote',
              props: { id: 'new-quote-btn' },
              disabledWhenRead: { channel: 'quotes', state: 'failed' },
              action: {
                type: 'fetch',
                url: '/api/tables/quotes/records',
                method: 'POST',
                body: { reference: 'Q-2026-050', client: 'Maison Vert' },
                onSuccess: { type: 'toast', message: 'Quote created' },
              },
            },
          ],
        },
        {
          type: 'table',
          props: { id: 'quotes-grid', 'aria-label': 'Quotes' },
          dataSource: { table: 'quotes', bindTo: 'quotes', sharedFilter: {} },
          columns: [
            { field: 'reference', label: 'Reference' },
            { field: 'client', label: 'Client' },
          ],
        },
      ],
    },
  ],
} as const

/**
 * A page whose button is DISABLED while its grid has not read yet, beside an
 * ungated Ping button on the same runtime. Ping is the control: its write
 * proves the page's own action runtime is live, so a press on the gated button
 * that sends nothing is the gate's doing, not a runtime that never loaded.
 */
const loadingGateApp = {
  name: 'button-read-state-loading-gate-app',
  pages: [
    {
      id: 'loading',
      name: 'loading',
      path: '/loading',
      meta: { lang: 'en-US', title: 'Requests', description: 'Access requests' },
      components: [
        {
          type: 'button',
          content: 'Ping',
          props: { id: 'ping-btn' },
          action: { type: 'fetch', url: '/api/mock/access/ping', method: 'POST', body: {} },
        },
        {
          type: 'button',
          content: 'Approve all',
          props: { id: 'approve-all-btn' },
          disabledWhenRead: { component: 'loading-requests', state: 'loading' },
          action: {
            type: 'fetch',
            url: '/api/mock/access/approve-all',
            method: 'POST',
            body: { scope: 'Finance workspace' },
          },
        },
        {
          type: 'table',
          props: { id: 'loading-requests', 'aria-label': 'Pending requests' },
          dataSource: {
            system: { endpoint: '/api/mock/pending-requests', rowsKey: 'items', idKey: 'id' },
          },
          columns: [
            { field: 'email', label: 'Account' },
            { field: 'scope', label: 'Scope' },
          ],
        },
      ],
    },
  ],
} as const

/**
 * The other data components a gate can follow: a list, a KPI, a chart and a
 * message thread, each named by its `props.id`, and a channel that only a list
 * and a chart subscribe to. Every gate is chosen so the state the server draws
 * before any read differs from the one the source settles on: a button that
 * never hears its source stays as the server drew it, and fails.
 */
const otherSourcesApp = {
  name: 'button-read-state-sources-app',
  tables: [
    {
      name: 'requests',
      fields: [
        { name: 'email', type: 'single-line-text' },
        { name: 'scope', type: 'single-line-text' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
    {
      name: 'deals',
      fields: [
        { name: 'name', type: 'single-line-text' },
        { name: 'amount', type: 'integer' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
    {
      name: 'reach',
      fields: [
        { name: 'source', type: 'single-line-text' },
        { name: 'people', type: 'integer' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
    {
      name: 'messages',
      fields: [{ name: 'body', type: 'single-line-text' }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
    {
      name: 'leads',
      fields: [{ name: 'company', type: 'single-line-text' }],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
  pages: [
    {
      id: 'workspace',
      name: 'workspace',
      path: '/workspace',
      meta: { lang: 'en-US', title: 'Workspace', description: 'Requests, pipeline and team' },
      components: [
        // The requests list reads empty: Export leaves, the first-request prompt comes.
        {
          type: 'button',
          content: 'Export requests',
          props: { id: 'export-requests-btn' },
          hiddenWhenRead: { component: 'open-requests', state: 'empty' },
          action: { type: 'fetch', url: '/api/mock/export', method: 'POST', body: {} },
        },
        {
          type: 'button',
          content: 'File the first request',
          props: { id: 'first-request-btn' },
          hiddenWhenRead: { component: 'open-requests', state: ['loading', 'nonEmpty'] },
          action: { type: 'fetch', url: '/api/mock/first-request', method: 'POST', body: {} },
        },
        {
          type: 'list',
          props: { id: 'open-requests', 'aria-label': 'Open requests' },
          dataSource: { table: 'requests' },
          listDisplay: { itemTemplate: { title: '$record.email' } },
        },
        // The KPI reads the seeded deals: its report opens once it has.
        {
          type: 'button',
          content: 'Open pipeline report',
          props: { id: 'pipeline-report-btn' },
          disabledWhenRead: { component: 'pipeline-kpi', state: ['loading', 'empty', 'failed'] },
          action: { type: 'fetch', url: '/api/mock/report', method: 'POST', body: {} },
        },
        {
          type: 'kpi',
          label: 'Pipeline',
          props: { id: 'pipeline-kpi' },
          dataSource: { table: 'deals' },
          kpiAggregate: { function: 'sum', field: 'amount' },
        },
        // The chart's reads are made to fail: only then is the report link offered.
        {
          type: 'button',
          content: 'Report a chart problem',
          props: { id: 'chart-problem-btn' },
          hiddenWhenRead: { component: 'reach-chart', state: ['loading', 'empty', 'nonEmpty'] },
          action: { type: 'fetch', url: '/api/mock/chart-problem', method: 'POST', body: {} },
        },
        {
          type: 'chart',
          chartType: 'bar',
          props: { id: 'reach-chart', 'aria-label': 'Reach by source' },
          dataSource: { table: 'reach' },
          xAxis: { field: 'source' },
          series: [{ field: 'people', label: 'People' }],
        },
        // The team thread holds a message: marking it read is offered once it has read.
        {
          type: 'button',
          content: 'Mark thread read',
          props: { id: 'mark-read-btn' },
          disabledWhenRead: { component: 'team-thread', state: ['loading', 'empty'] },
          action: { type: 'fetch', url: '/api/mock/mark-read', method: 'POST', body: {} },
        },
        {
          type: 'message-scroller',
          height: '240px',
          props: { id: 'team-thread' },
          dataSource: { table: 'messages' },
          children: [{ type: 'message', children: [{ type: 'bubble', content: '$record.body' }] }],
        },
      ],
    },
    {
      id: 'leads',
      name: 'leads',
      path: '/leads',
      meta: { lang: 'en-US', title: 'Leads', description: 'Leads on one channel' },
      components: [
        // No table and no kanban on the page: only a list and a chart share the channel.
        {
          type: 'button',
          content: 'Add your first lead',
          props: { id: 'first-lead-btn' },
          hiddenWhenRead: { channel: 'leads', state: ['loading', 'nonEmpty', 'failed'] },
          action: { type: 'fetch', url: '/api/mock/first-lead', method: 'POST', body: {} },
        },
        {
          type: 'list',
          props: { id: 'leads-list', 'aria-label': 'Leads' },
          dataSource: { table: 'leads', bindTo: 'leads', sharedFilter: {} },
          listDisplay: { itemTemplate: { title: '$record.company' } },
        },
        {
          type: 'chart',
          chartType: 'bar',
          props: { id: 'leads-chart', 'aria-label': 'Leads by company' },
          dataSource: { table: 'leads', bindTo: 'leads', sharedFilter: {} },
          xAxis: { field: 'company' },
          chartAggregate: { function: 'count', groupBy: 'company' },
        },
      ],
    },
  ],
} as const

/**
 * Serve the pending requests from a mutable list, and apply the two writes:
 * a request adds `NEW_REQUEST`, a withdrawal removes the row it names. Every
 * write is recorded — the oracle that a disabled button sent nothing.
 */
async function installAccessMocks(
  page: Page,
  seed: readonly (typeof NADIA_REQUEST)[]
): Promise<Request[]> {
  const requests = seed.map((request) => ({ ...request }))
  const writes: Request[] = []
  await page.route(PENDING_PATTERN, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ items: requests }),
    })
  )
  await page.route(WRITE_PATTERN, async (route) => {
    writes.push(route.request())
    const path = new URL(route.request().url()).pathname
    if (path.endsWith('/request')) requests.push({ ...NEW_REQUEST })
    if (path.endsWith('/withdraw')) {
      const { id } = route.request().postDataJSON() as { id?: string }
      requests.splice(
        requests.findIndex((request) => request.id === id),
        1
      )
    }
    await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
  })
  return writes
}

/** Make every read of the pending-requests endpoint fail with `status`. */
async function failPendingReads(page: Page, status: number): Promise<void> {
  await page.route(PENDING_PATTERN, (route) =>
    route.fulfill({
      status,
      contentType: 'application/json',
      body: JSON.stringify({ success: false, message: 'Injected failure', code: 'INTERNAL' }),
    })
  )
}

/** Make every quotes read from the browser fail with `status`. */
async function failQuotesReads(page: Page, status: number): Promise<void> {
  await page.route(QUOTES_READS, (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({
          status,
          contentType: 'application/json',
          body: JSON.stringify({ success: false, message: 'Injected failure', code: 'INTERNAL' }),
        })
      : route.fallback()
  )
}

/**
 * Mark the current document, so a later check can tell the same page from a
 * reloaded one: a reload drops the mark.
 */
async function markDocument(page: Page): Promise<void> {
  await page.evaluate(() => {
    ;(window as unknown as { __readStateMark?: string }).__readStateMark = 'same-document'
  })
}

/** The mark `markDocument` set, or undefined once the page has been reloaded. */
const documentMark = (page: Page): Promise<string | undefined> =>
  page.evaluate(() => (window as unknown as { __readStateMark?: string }).__readStateMark)

/** A quotes page with a « More » menu of `menuItems` over the quotes grid. */
const quotesMenuPage = (menuItems: readonly Record<string, unknown>[]) => ({
  id: 'quotes-menu',
  name: 'quotes-menu',
  path: '/quotes-menu',
  meta: { lang: 'en-US', title: 'Quotes', description: 'Quotes and their exports' },
  components: [
    { type: 'dropdown-menu', triggerLabel: 'More', menuItems },
    {
      type: 'table',
      props: { id: 'quotes-grid', 'aria-label': 'Quotes' },
      dataSource: { table: 'quotes' },
      columns: [{ field: 'reference', label: 'Reference' }],
    },
  ],
})

/** The read-state app with that quotes page added. */
const withMenu = (menuItems: readonly Record<string, unknown>[]) => ({
  ...readStateApp,
  pages: [...readStateApp.pages, quotesMenuPage(menuItems)],
})

test.describe('US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-READ-STATE-GATE: a button follows a read', () => {
  test(
    'APP-PAGES-INTERACTIVE-READ-STATE-001: a button hidden while a named grid lists a row is not drawn over a pending request, and is drawn again without a reload once a row action empties the grid',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: Nadia's access request is pending, and the page hides Request
      // access while the pending grid is loading or lists a request
      await startServerWithSchema(readStateApp)
      await installAccessMocks(page, [NADIA_REQUEST])

      // WHEN: she opens the access page and the grid lists her request
      await page.goto('/access')
      await waitForIslandReady(page, '[data-island="table"]')
      const grid = page.getByRole('table', { name: 'Pending requests' })
      await expect(grid.getByRole('row', { name: /nadia\.benali@example\.com/ })).toBeVisible()

      // THEN: a second request is not on offer
      await expect(page.getByRole('button', { name: 'Request access' })).toHaveCount(0)

      // WHEN: she withdraws the pending request, and the grid re-reads empty
      await markDocument(page)
      await grid.getByRole('button', { name: 'Withdraw' }).click()
      await expect(grid.getByRole('row', { name: /nadia\.benali@example\.com/ })).toHaveCount(0)

      // THEN: Request access is drawn again, on the same document
      await expect(page.getByRole('button', { name: 'Request access' })).toBeVisible()
      expect(await documentMark(page)).toBe('same-document')
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-READ-STATE-002: the same button is drawn over an empty grid, and leaves once its own request is re-read as a row',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: no request is pending
      await startServerWithSchema(readStateApp)
      const writes = await installAccessMocks(page, [])

      // WHEN: Nadia opens the access page and the grid reads empty
      await page.goto('/access')
      await waitForIslandReady(page, '[data-island="table"]')
      const requestAccess = page.getByRole('button', { name: 'Request access' })

      // THEN: Request access is on offer
      await expect(requestAccess).toBeVisible()

      // WHEN: she requests access, and the write re-reads the grid
      await markDocument(page)
      await requestAccess.click()
      const grid = page.getByRole('table', { name: 'Pending requests' })
      await expect(grid.getByRole('row', { name: /nadia\.benali@example\.com/ })).toBeVisible()

      // THEN: the request was sent once, and the button has left the page it
      // is still on
      expect(writes.map((write) => new URL(write.url()).pathname)).toEqual([
        '/api/mock/access/request',
      ])
      await expect(page.getByRole('button', { name: 'Request access' })).toHaveCount(0)
      expect(await documentMark(page)).toBe('same-document')
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-READ-STATE-003: a button disabled while a named grid read failed stays drawn but inert, and a Retry that reads enables it without a reload',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the requests endpoint fails with a 500
      await startServerWithSchema(readStateApp)
      const writes: Request[] = []
      await page.route(WRITE_PATTERN, async (route) => {
        writes.push(route.request())
        await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
      })
      await failPendingReads(page, 500)

      // WHEN: the page is opened and the grid's read fails
      await page.goto('/failing')
      const notice = page.getByRole('alert')
      await expect(notice.getByRole('button', { name: 'Retry' })).toBeVisible()

      // THEN: New request is still drawn, but disabled, and a press sends nothing
      const newRequest = page.getByRole('button', { name: 'New request' })
      await expect(newRequest).toBeVisible()
      await expect(newRequest).toBeDisabled()
      await newRequest.dispatchEvent('click')
      await expect(page.locator('[data-toast]')).toHaveCount(0)
      expect(writes).toHaveLength(0)

      // WHEN: the endpoint recovers and Retry reads Nadia's request
      await page.unroute(PENDING_PATTERN)
      await installAccessMocks(page, [NADIA_REQUEST])
      await markDocument(page)
      await notice.getByRole('button', { name: 'Retry' }).click()
      await expect(page.getByText('nadia.benali@example.com')).toBeVisible()

      // THEN: New request can be pressed again, on the same document
      await expect(newRequest).toBeEnabled()
      expect(await documentMark(page)).toBe('same-document')
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-READ-STATE-004: a toolbar button disabled while the reads on its shared-filter channel failed stays disabled beside a usable search, and a successful re-read enables it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: one quote, and every quotes read from the browser failing with a 500
      await startServerWithSchema(readStateApp)
      await executeQuery([
        "INSERT INTO quotes (reference, client) VALUES ('Q-2026-041', 'Atelier Nord')",
      ])
      await failQuotesReads(page, 500)

      // WHEN: the quotes page is opened and the grid on the `quotes` channel fails to read
      await page.goto('/quotes')
      await expect(page.getByRole('alert').getByRole('button', { name: 'Retry' })).toBeVisible()

      // THEN: New quote, which only knows the channel, is disabled in place,
      // while the search on the same channel stays usable
      const toolbar = page.getByRole('toolbar', { name: 'Quote controls' })
      await expect(toolbar.getByRole('button', { name: 'New quote' })).toBeDisabled()
      await expect(toolbar.getByRole('searchbox', { name: 'Search quotes' })).toBeEnabled()

      // WHEN: the server recovers and a search asks the channel to read again
      await page.unroute(QUOTES_READS)
      await markDocument(page)
      await toolbar.getByRole('searchbox', { name: 'Search quotes' }).fill('Atelier')
      await expect(page.getByText('Q-2026-041')).toBeVisible()

      // THEN: New quote is enabled again, on the same document
      await expect(toolbar.getByRole('button', { name: 'New quote' })).toBeEnabled()
      expect(await documentMark(page)).toBe('same-document')
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-READ-STATE-005: a read answered 404 counts as failed, so the button stays disabled',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: the requests endpoint answers 404
      await startServerWithSchema(readStateApp)
      await failPendingReads(page, 404)

      // WHEN: the page is opened and the grid says the requests are not available
      await page.goto('/failing')
      await expect(page.getByRole('alert')).toBeVisible()

      // THEN: New request is drawn and disabled: a 404 is an answer, not a pass
      await expect(page.getByRole('button', { name: 'New request' })).toBeDisabled()
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-READ-STATE-006: a read gate naming no data component, or a channel no data component subscribes to, is refused at startup naming it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: the access page with its gate pointing at "pending-request", a
      // typo for the grid's id
      const [access, failing, quotes] = readStateApp.pages
      const misspelledComponent = {
        ...readStateApp,
        pages: [
          {
            ...access,
            components: [
              {
                ...access.components[0],
                hiddenWhenRead: { component: 'pending-request', state: 'nonEmpty' },
              },
              access.components[1],
            ],
          },
          failing,
          quotes,
        ],
      }

      // WHEN: the server starts with it
      // THEN: the config is refused, naming the id that matches nothing
      await expect(startServerWithSchema(misspelledComponent)).rejects.toThrow(
        /hiddenWhenRead[\s\S]*'pending-request'/
      )

      // GIVEN: the failing page with its gate on a channel nothing subscribes to
      const unsubscribedChannel = {
        ...readStateApp,
        pages: [
          access,
          {
            ...failing,
            components: [
              {
                ...failing.components[0],
                disabledWhenRead: { channel: 'requests', state: 'failed' },
              },
              failing.components[1],
            ],
          },
          quotes,
        ],
      }

      // THEN: it is refused too, naming the channel
      await expect(
        startServerWithSchema(unsubscribedChannel, { freshDatabase: true })
      ).rejects.toThrow(/disabledWhenRead[\s\S]*'requests'/)

      // AND (control): the app as written boots
      await startServerWithSchema(readStateApp, { freshDatabase: true })
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-READ-STATE-007: a button its source disables while loading is served disabled, and a press before any data script has loaded sends nothing, until a read enables it',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, request, startServerWithSchema }) => {
      // GIVEN: Approve all is disabled while the requests grid has not read,
      // beside an ungated Ping, and the grid lists Nadia's request once it reads
      await startServerWithSchema(loadingGateApp)
      const writes = await installAccessMocks(page, [NADIA_REQUEST])
      const sent = (): readonly string[] =>
        writes.map((write) => new URL(write.url()).pathname.replace('/api/mock/access/', ''))

      // WHEN: the page is fetched as served, before any script runs
      const html = await (await request.get('/loading')).text()
      const served = html.match(/<button[^>]*id="approve-all-btn"[^>]*>/)?.[0] ?? ''

      // THEN: the button already says it is disabled in the served markup
      expect(served).toContain('aria-disabled="true"')
      expect(served).toContain('data-read-disabled')

      // WHEN: the page opens on a connection where no data script ever arrives
      await page.route('**/assets/islands/**', (route) => route.abort())
      await page.goto('/loading')

      // THEN (control): the page's action runtime is live, Ping is sent
      await page.getByRole('button', { name: 'Ping' }).click()
      await expect.poll(sent).toEqual(['ping'])

      // WHEN: Approve all is pressed while it is still drawn disabled, then Ping again
      const approveAll = page.getByRole('button', { name: 'Approve all' })
      await expect(approveAll).toBeDisabled()
      await approveAll.dispatchEvent('click')
      await page.getByRole('button', { name: 'Ping' }).click()

      // THEN: the second Ping arrived and Approve all sent nothing in between
      await expect.poll(sent).toEqual(['ping', 'ping'])

      // WHEN: the data scripts load and the grid reads Nadia's request
      await page.unroute('**/assets/islands/**')
      await page.goto('/loading')
      await waitForIslandReady(page, '[data-island="table"]')
      await expect(page.getByText('nadia.benali@example.com')).toBeVisible()

      // THEN: Approve all is enabled and its press is sent
      await expect(approveAll).toBeEnabled()
      await approveAll.click()
      await expect.poll(sent).toEqual(['ping', 'ping', 'approve-all'])
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-READ-STATE-008: a list, a KPI, a chart and a message thread named by a gate each announce what they read, so the buttons that follow them change without a reload',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: no open request, two deals, a reach chart whose reads fail, and
      // one message in the team thread, on a page whose buttons each follow one of them
      await startServerWithSchema(otherSourcesApp)
      await executeQuery([
        "INSERT INTO deals (name, amount) VALUES ('Atelier Nord', 12000), ('Maison Vert', 8000)",
        "INSERT INTO reach (source, people) VALUES ('Newsletter', 420)",
        "INSERT INTO messages (body) VALUES ('Quarterly review moved to Friday')",
      ])
      await page.route('**/api/tables/reach/**', (route) =>
        route.request().method() === 'GET'
          ? route.fulfill({
              status: 500,
              contentType: 'application/json',
              body: JSON.stringify({
                success: false,
                message: 'Injected failure',
                code: 'INTERNAL',
              }),
            })
          : route.fallback()
      )

      // WHEN: the workspace opens and every source has read
      await page.goto('/workspace')
      await expect(page.getByText('Quarterly review moved to Friday')).toBeVisible()

      // THEN: the empty list removed Export and offered the first request instead
      await expect(page.getByRole('button', { name: 'Export requests' })).toHaveCount(0)
      await expect(page.getByRole('button', { name: 'File the first request' })).toBeVisible()
      // AND: the KPI that read the deals enabled its report
      await expect(page.getByRole('button', { name: 'Open pipeline report' })).toBeEnabled()
      // AND: the chart whose read failed brought its problem report
      await expect(page.getByRole('button', { name: 'Report a chart problem' })).toBeVisible()
      // AND: the thread that read a message enabled marking it read
      await expect(page.getByRole('button', { name: 'Mark thread read' })).toBeEnabled()
    }
  )

  test(
    'APP-PAGES-INTERACTIVE-READ-STATE-009: a channel that only a list and a chart subscribe to is accepted as a gate source, and its button follows their combined read',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the leads page, whose only data components are a list and a
      // chart on the `leads` channel, and no lead yet
      await startServerWithSchema(otherSourcesApp)

      // WHEN: the page opens and both read empty
      await page.goto('/leads')

      // THEN: the prompt hidden until the channel reads empty is offered
      await expect(page.getByRole('button', { name: 'Add your first lead' })).toBeVisible()

      // WHEN: a lead exists and the page is read again
      await executeQuery(["INSERT INTO leads (company) VALUES ('Atelier Nord')"])
      await page.goto('/leads')
      await expect(
        page.getByRole('list', { name: 'Leads' }).getByText('Atelier Nord')
      ).toBeVisible()

      // THEN: the channel reads a row, and the prompt is gone
      await expect(page.getByRole('button', { name: 'Add your first lead' })).toHaveCount(0)
    }
  )

  // The file's ONE @regression: one boot serves the five browser steps, and
  test(
    'APP-PAGES-INTERACTIVE-READ-STATE-010: a read gate, or an openImport action, on a row inside a dropdown-menu’s sub-menu is refused at startup naming the row, and the same gate on the sub-menu’s top-level row boots',
    { tag: ['@spec', '@domain:pages'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: a quotes page whose « Export » sub-menu holds an Export CSV row
      // that would leave the menu while the quotes grid reads empty
      const exportCsv = { label: 'Export CSV', action: { type: 'navigate', path: '/quotes.csv' } }
      const emptyGate = { component: 'quotes-grid', state: 'empty' }

      // WHEN: the server starts with the gate on the sub-menu row
      // THEN: it is refused, naming the row and the key, and pointing at the top level
      await expect(
        startServerWithSchema(
          withMenu([{ label: 'Export', children: [{ ...exportCsv, hiddenWhenRead: emptyGate }] }])
        )
      ).rejects.toThrow(/'Export CSV'[\s\S]*sub-menu[\s\S]*hiddenWhenRead/)

      // AND: a disabledWhenRead there is refused the same way
      await expect(
        startServerWithSchema(
          withMenu([
            {
              label: 'Export',
              children: [{ ...exportCsv, disabledWhenRead: { ...emptyGate, state: 'failed' } }],
            },
          ]),
          { freshDatabase: true }
        )
      ).rejects.toThrow(/'Export CSV'[\s\S]*sub-menu[\s\S]*disabledWhenRead/)

      // AND: an Import CSV row opening the import from inside the sub-menu is refused, naming it
      await expect(
        startServerWithSchema(
          withMenu([
            {
              label: 'Export',
              children: [
                exportCsv,
                { label: 'Import CSV', action: { action: 'openImport', table: 'quotes' } },
              ],
            },
          ]),
          { freshDatabase: true }
        )
      ).rejects.toThrow(/'Import CSV'[\s\S]*sub-menu[\s\S]*openImport/)

      // AND (control): the gate on the sub-menu's own top-level row boots
      await startServerWithSchema(
        withMenu([{ label: 'Export', hiddenWhenRead: emptyGate, children: [exportCsv] }]),
        { freshDatabase: true }
      )
    }
  )

  // the startup refusals come last, each on its own boot.
  test(
    'APP-PAGES-INTERACTIVE-READ-STATE-REGRESSION: a requester withdraws and re-files an access request, and a toolbar waits out a failed read',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, request, startServerWithSchema, executeQuery }) => {
      await startServerWithSchema(readStateApp)
      await executeQuery([
        "INSERT INTO quotes (reference, client) VALUES ('Q-2026-041', 'Atelier Nord')",
      ])

      await test.step('APP-PAGES-INTERACTIVE-READ-STATE-001: hidden over a pending request, drawn again once it is withdrawn', async () => {
        await installAccessMocks(page, [NADIA_REQUEST])
        await page.goto('/access')
        await waitForIslandReady(page, '[data-island="table"]')
        const grid = page.getByRole('table', { name: 'Pending requests' })
        await expect(grid.getByRole('row', { name: /nadia\.benali@example\.com/ })).toBeVisible()
        await expect(page.getByRole('button', { name: 'Request access' })).toHaveCount(0)
        await markDocument(page)
        await grid.getByRole('button', { name: 'Withdraw' }).click()
        await expect(grid.getByRole('row', { name: /nadia\.benali@example\.com/ })).toHaveCount(0)
        await expect(page.getByRole('button', { name: 'Request access' })).toBeVisible()
        expect(await documentMark(page)).toBe('same-document')
      })

      await test.step('APP-PAGES-INTERACTIVE-READ-STATE-002: re-filing the request lists it, and the button leaves', async () => {
        await page.getByRole('button', { name: 'Request access' }).click()
        const grid = page.getByRole('table', { name: 'Pending requests' })
        await expect(grid.getByRole('row', { name: /nadia\.benali@example\.com/ })).toBeVisible()
        await expect(page.getByRole('button', { name: 'Request access' })).toHaveCount(0)
        expect(await documentMark(page)).toBe('same-document')
        await page.unrouteAll({ behavior: 'ignoreErrors' })
      })

      await test.step('APP-PAGES-INTERACTIVE-READ-STATE-003: disabled while the grid read failed, enabled by a Retry that reads', async () => {
        const writes: Request[] = []
        await page.route(WRITE_PATTERN, async (route) => {
          writes.push(route.request())
          await route.fulfill({ status: 200, contentType: 'application/json', body: '{}' })
        })
        await failPendingReads(page, 500)
        await page.goto('/failing')
        const notice = page.getByRole('alert')
        await expect(notice.getByRole('button', { name: 'Retry' })).toBeVisible()
        const newRequest = page.getByRole('button', { name: 'New request' })
        await expect(newRequest).toBeDisabled()
        await newRequest.dispatchEvent('click')
        expect(writes).toHaveLength(0)
        await page.unroute(PENDING_PATTERN)
        await installAccessMocks(page, [NADIA_REQUEST])
        await markDocument(page)
        await notice.getByRole('button', { name: 'Retry' }).click()
        await expect(page.getByText('nadia.benali@example.com')).toBeVisible()
        await expect(newRequest).toBeEnabled()
        expect(await documentMark(page)).toBe('same-document')
        await page.unrouteAll({ behavior: 'ignoreErrors' })
      })

      await test.step('APP-PAGES-INTERACTIVE-READ-STATE-005: a 404 counts as failed', async () => {
        await failPendingReads(page, 404)
        await page.goto('/failing')
        await expect(page.getByRole('alert')).toBeVisible()
        await expect(page.getByRole('button', { name: 'New request' })).toBeDisabled()
        await page.unrouteAll({ behavior: 'ignoreErrors' })
      })

      await test.step('APP-PAGES-INTERACTIVE-READ-STATE-004: the channel gate disables New quote beside a usable search', async () => {
        await failQuotesReads(page, 500)
        await page.goto('/quotes')
        await expect(page.getByRole('alert').getByRole('button', { name: 'Retry' })).toBeVisible()
        const toolbar = page.getByRole('toolbar', { name: 'Quote controls' })
        await expect(toolbar.getByRole('button', { name: 'New quote' })).toBeDisabled()
        await expect(toolbar.getByRole('searchbox', { name: 'Search quotes' })).toBeEnabled()
        await page.unroute(QUOTES_READS)
        await markDocument(page)
        await toolbar.getByRole('searchbox', { name: 'Search quotes' }).fill('Atelier')
        await expect(page.getByText('Q-2026-041')).toBeVisible()
        await expect(toolbar.getByRole('button', { name: 'New quote' })).toBeEnabled()
        expect(await documentMark(page)).toBe('same-document')
      })

      await test.step('APP-PAGES-INTERACTIVE-READ-STATE-006: a gate naming nothing on its page is refused at startup', async () => {
        const [access, failing, quotes] = readStateApp.pages
        await expect(
          startServerWithSchema(
            {
              ...readStateApp,
              pages: [
                {
                  ...access,
                  components: [
                    {
                      ...access.components[0],
                      hiddenWhenRead: { component: 'pending-request', state: 'nonEmpty' },
                    },
                    access.components[1],
                  ],
                },
                failing,
                quotes,
              ],
            },
            { freshDatabase: true }
          )
        ).rejects.toThrow(/hiddenWhenRead[\s\S]*'pending-request'/)
        await expect(
          startServerWithSchema(
            {
              ...readStateApp,
              pages: [
                access,
                {
                  ...failing,
                  components: [
                    {
                      ...failing.components[0],
                      disabledWhenRead: { channel: 'requests', state: 'failed' },
                    },
                    failing.components[1],
                  ],
                },
                quotes,
              ],
            },
            { freshDatabase: true }
          )
        ).rejects.toThrow(/disabledWhenRead[\s\S]*'requests'/)
      })

      await test.step('APP-PAGES-INTERACTIVE-READ-STATE-010: a read gate or an openImport on a sub-menu row is refused at startup; on the top-level row it boots', async () => {
        const exportCsv = { label: 'Export CSV', action: { type: 'navigate', path: '/quotes.csv' } }
        const emptyGate = { component: 'quotes-grid', state: 'empty' }
        await expect(
          startServerWithSchema(
            withMenu([
              { label: 'Export', children: [{ ...exportCsv, hiddenWhenRead: emptyGate }] },
            ]),
            { freshDatabase: true }
          )
        ).rejects.toThrow(/'Export CSV'[\s\S]*sub-menu[\s\S]*hiddenWhenRead/)
        await expect(
          startServerWithSchema(
            withMenu([
              {
                label: 'Export',
                children: [
                  { label: 'Import CSV', action: { action: 'openImport', table: 'quotes' } },
                ],
              },
            ]),
            { freshDatabase: true }
          )
        ).rejects.toThrow(/'Import CSV'[\s\S]*sub-menu[\s\S]*openImport/)
        // The corrected config boots: the gate on the sub-menu's own row (and 006's page) is accepted.
        await startServerWithSchema(
          withMenu([{ label: 'Export', hiddenWhenRead: emptyGate, children: [exportCsv] }]),
          { freshDatabase: true }
        )
      })

      await test.step('APP-PAGES-INTERACTIVE-READ-STATE-007: served disabled while loading, inert before any data script, enabled by a read', async () => {
        await startServerWithSchema(loadingGateApp, { freshDatabase: true })
        const writes = await installAccessMocks(page, [NADIA_REQUEST])
        const sent = (): readonly string[] =>
          writes.map((write) => new URL(write.url()).pathname.replace('/api/mock/access/', ''))
        const html = await (await request.get('/loading')).text()
        const served = html.match(/<button[^>]*id="approve-all-btn"[^>]*>/)?.[0] ?? ''
        expect(served).toContain('aria-disabled="true"')
        expect(served).toContain('data-read-disabled')
        await page.route('**/assets/islands/**', (route) => route.abort())
        await page.goto('/loading')
        await page.getByRole('button', { name: 'Ping' }).click()
        await expect.poll(sent).toEqual(['ping'])
        const approveAll = page.getByRole('button', { name: 'Approve all' })
        await expect(approveAll).toBeDisabled()
        await approveAll.dispatchEvent('click')
        await page.getByRole('button', { name: 'Ping' }).click()
        await expect.poll(sent).toEqual(['ping', 'ping'])
        await page.unroute('**/assets/islands/**')
        await page.goto('/loading')
        await waitForIslandReady(page, '[data-island="table"]')
        await expect(page.getByText('nadia.benali@example.com')).toBeVisible()
        await expect(approveAll).toBeEnabled()
        await approveAll.click()
        await expect.poll(sent).toEqual(['ping', 'ping', 'approve-all'])
        await page.unrouteAll({ behavior: 'ignoreErrors' })
      })

      await test.step('APP-PAGES-INTERACTIVE-READ-STATE-008: a list, a KPI, a chart and a message thread each drive the buttons that follow them', async () => {
        await startServerWithSchema(otherSourcesApp, { freshDatabase: true })
        await executeQuery([
          "INSERT INTO deals (name, amount) VALUES ('Atelier Nord', 12000), ('Maison Vert', 8000)",
          "INSERT INTO reach (source, people) VALUES ('Newsletter', 420)",
          "INSERT INTO messages (body) VALUES ('Quarterly review moved to Friday')",
        ])
        await page.route('**/api/tables/reach/**', (route) =>
          route.request().method() === 'GET'
            ? route.fulfill({
                status: 500,
                contentType: 'application/json',
                body: JSON.stringify({
                  success: false,
                  message: 'Injected failure',
                  code: 'INTERNAL',
                }),
              })
            : route.fallback()
        )
        await page.goto('/workspace')
        await expect(page.getByText('Quarterly review moved to Friday')).toBeVisible()
        await expect(page.getByRole('button', { name: 'Export requests' })).toHaveCount(0)
        await expect(page.getByRole('button', { name: 'File the first request' })).toBeVisible()
        await expect(page.getByRole('button', { name: 'Open pipeline report' })).toBeEnabled()
        await expect(page.getByRole('button', { name: 'Report a chart problem' })).toBeVisible()
        await expect(page.getByRole('button', { name: 'Mark thread read' })).toBeEnabled()
        await page.unrouteAll({ behavior: 'ignoreErrors' })
      })

      await test.step('APP-PAGES-INTERACTIVE-READ-STATE-009: a channel only a list and a chart subscribe to drives its button', async () => {
        await page.goto('/leads')
        await expect(page.getByRole('button', { name: 'Add your first lead' })).toBeVisible()
        await executeQuery(["INSERT INTO leads (company) VALUES ('Atelier Nord')"])
        await page.goto('/leads')
        await expect(
          page.getByRole('list', { name: 'Leads' }).getByText('Atelier Nord')
        ).toBeVisible()
        await expect(page.getByRole('button', { name: 'Add your first lead' })).toHaveCount(0)
      })
    }
  )
})
