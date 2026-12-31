/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { waitForIslandReady } from '@/specs/fixtures/island'
import type { Locator, Page, Request } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for interaction reads: what a data element shows while the read a
 * filter, a search or a page turn started is on its way, and the next page
 * read before it is asked for.
 *
 * Source story: docs/user-stories/as-developer/pages/data-loading/interaction-reads.md
 *   → US-PAGES-DATA-LOADING-INTERACTION-READS
 * Decision: DEC-1669
 *
 * HOW A READ IS HELD. Every read of the element's table that carries the value
 * the interaction asked for (the region pressed, the term typed) is held
 * unanswered by a route until the test releases it, whether it travels as its
 * own `GET` or inside a batch (`POST /api/reads`). While it is held, what the
 * element shows can only be what it had before: the criterion reads it then,
 * and reads the new rows once released. No wall clock is read.
 *
 * HOW A READ AHEAD IS COUNTED. Every read of the ledger's second page is
 * counted, `GET` or batch alike. The read ahead is asserted as exactly one
 * such read once the pager is in view, none before and none on the turn.
 *
 * NO SNAPSHOT ASSERTIONS. Roles, attributes, text and request counts only.
 */

// ─── Shapes ─────────────────────────────────────────────────────────────────

const FULL_ACCESS = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

/** `YYYY-MM-DD` of day `day` of the current month, in UTC (a `date` field has no time zone). */
const dayOfThisMonth = (day: number): string => {
  const now = new Date()
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), day)).toISOString().slice(0, 10)
}

/** The four deals of the harbour office, two in each region, on four days of this month. */
const HARBOR_DEALS = [
  { title: 'Harbor renewal', region: 'north', stage: 'lead', day: 10 },
  { title: 'Lighthouse refit', region: 'north', stage: 'won', day: 11 },
  { title: 'Pier lighting', region: 'south', stage: 'lead', day: 12 },
  { title: 'Dock crane', region: 'south', stage: 'won', day: 13 },
] as const

/** The deals a reader keeps after pressing « North ». */
const NORTH_DEALS = ['Harbor renewal', 'Lighthouse refit'] as const

/** The deals « North » takes off the element. */
const SOUTH_DEALS = ['Pier lighting', 'Dock crane'] as const

/** The accounts a deal can belong to; two of them start with « Har ». */
const ACCOUNTS = ['Harbor Studio', 'Hartwell Ltd', 'Northwind'] as const

/** How many invoices the ledger holds, and how many its grid shows per page. */
const INVOICE_COUNT = 60
const INVOICE_PAGE_SIZE = 50

/** A control publishing « North » / « South » as a condition on the `deals` channel. */
const REGION_TOGGLE = {
  type: 'toggle-group' as const,
  props: { 'data-testid': 'regions', 'aria-label': 'Region' },
  options: [
    { value: 'north', label: 'North' },
    { value: 'south', label: 'South' },
  ],
  publishes: { bindTo: 'deals', field: 'region', operator: 'eq' as const },
}

/** A data element of the deals table, narrowed by the region toggle. */
const boundDeals = { table: 'deals', bindTo: 'deals', sharedFilter: {} }

const dealCard = {
  children: [{ type: 'text' as const, element: 'h3' as const, content: '$record.title' }],
}

const viewPage = (name: string, title: string, element: Record<string, unknown>) => ({
  name,
  path: `/${name}`,
  meta: { lang: 'en-US', title, description: `${title} of the harbour office` },
  components: [REGION_TOGGLE, element],
})

/**
 * The harbour office: the same four deals as a grid, a board, a gallery and a
 * calendar, each on its own page under a region toggle; a deal's edit page,
 * whose account is picked by searching; and a ledger of sixty invoices paged
 * by fifty, so its pager starts below the fold.
 */
const HARBOR_APP = {
  name: 'harbor-interaction-reads',
  tables: [
    {
      id: 1,
      name: 'accounts',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
      permissions: FULL_ACCESS,
    },
    {
      id: 2,
      name: 'deals',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'region',
          type: 'single-select' as const,
          options: [{ value: 'north' }, { value: 'south' }],
        },
        {
          id: 3,
          name: 'stage',
          type: 'single-select' as const,
          options: [{ value: 'lead' }, { value: 'won' }],
        },
        { id: 4, name: 'closes_on', type: 'date' as const },
        {
          id: 5,
          name: 'account',
          type: 'relationship' as const,
          relatedTable: 'accounts',
          relationType: 'many-to-one' as const,
          displayField: 'name',
        },
      ],
      permissions: FULL_ACCESS,
    },
    {
      id: 3,
      name: 'invoices',
      fields: [{ id: 1, name: 'reference', type: 'single-line-text' as const, required: true }],
      permissions: FULL_ACCESS,
    },
  ],
  pages: [
    viewPage('grid', 'Deals grid', {
      type: 'table',
      props: { 'aria-label': 'Deals' },
      dataSource: boundDeals,
      columns: [{ field: 'title', label: 'Deal' }],
    }),
    viewPage('board', 'Deals board', {
      type: 'kanban',
      dataSource: boundDeals,
      kanbanGroupBy: { field: 'stage' },
      card: dealCard,
    }),
    viewPage('gallery', 'Deals gallery', {
      type: 'gallery',
      dataSource: boundDeals,
      galleryCard: dealCard,
    }),
    viewPage('calendar', 'Deals calendar', {
      type: 'event-calendar',
      dataSource: boundDeals,
      dateField: 'closes_on',
      labelField: 'title',
      defaultView: 'month',
    }),
    {
      name: 'deal',
      path: '/deals/:id',
      meta: { lang: 'en-US', title: 'Deal', description: 'One deal of the harbour office' },
      components: [
        {
          type: 'form',
          props: { id: 'deal-form' },
          dataSource: { table: 'deals', mode: 'single', param: 'id' },
          action: {
            type: 'crud',
            operation: 'update',
            table: 'deals',
            onSuccess: { toast: { message: 'Deal saved' } },
          },
        },
      ],
    },
    {
      name: 'ledger',
      path: '/ledger',
      meta: { lang: 'en-US', title: 'Ledger', description: 'Invoices of the harbour office' },
      components: [
        {
          type: 'table',
          props: { 'aria-label': 'Invoices' },
          dataSource: { table: 'invoices', sort: [{ field: 'reference', direction: 'asc' }] },
          columns: [{ field: 'reference', label: 'Invoice' }],
          pagination: { pageSize: INVOICE_PAGE_SIZE },
        },
      ],
    },
  ],
} as const

/**
 * The harbour office with two more views of the same deals under the region
 * toggle: a list drawn through an item template, and a timeline of the days
 * the deals close on. Its own app, so the boot of the views already held
 * above stays as it is.
 */
const HARBOR_APP_WITH_LIST_AND_TIMELINE = {
  ...HARBOR_APP,
  pages: [
    ...HARBOR_APP.pages,
    viewPage('list', 'Deals list', {
      type: 'list',
      dataSource: boundDeals,
      listDisplay: { itemTemplate: { title: '$record.title' } },
    }),
    viewPage('timeline', 'Deals timeline', {
      type: 'timeline',
      dataSource: boundDeals,
      props: { startField: 'closes_on', endField: 'closes_on', labelField: 'title' },
    }),
  ],
} as const

/**
 * The harbour office with its figures under the region toggle: how many deals
 * are shown, and a chart counting them by stage. Its own app, so the boots of
 * the views above stay as they are.
 */
const HARBOR_APP_WITH_FIGURES = {
  ...HARBOR_APP_WITH_LIST_AND_TIMELINE,
  pages: [
    ...HARBOR_APP_WITH_LIST_AND_TIMELINE.pages,
    {
      name: 'figures',
      path: '/figures',
      meta: {
        lang: 'en-US',
        title: 'Deal figures',
        description: 'Deal figures of the harbour office',
      },
      components: [
        REGION_TOGGLE,
        {
          type: 'kpi' as const,
          label: 'Deals shown',
          props: { 'data-testid': 'deals-shown' },
          dataSource: boundDeals,
          kpiAggregate: { function: 'count' as const },
        },
        {
          type: 'chart' as const,
          props: { 'aria-label': 'Deals by stage' },
          dataSource: boundDeals,
          chartType: 'bar' as const,
          chartAggregate: { function: 'count' as const, groupBy: 'stage' },
        },
      ],
    },
  ],
} as const

type SeedQuery = (sql: string) => Promise<unknown>

const seedHarbor = async (executeQuery: SeedQuery): Promise<void> => {
  for (const name of ACCOUNTS) await executeQuery(`INSERT INTO accounts (name) VALUES ('${name}')`)
  for (const deal of HARBOR_DEALS) {
    await executeQuery(
      `INSERT INTO deals (title, region, stage, closes_on) VALUES ('${deal.title}', '${deal.region}', '${deal.stage}', '${dayOfThisMonth(deal.day)}')`
    )
  }
  const references = Array.from(
    { length: INVOICE_COUNT },
    (_, index) => `('Invoice ${String(index + 1).padStart(3, '0')}')`
  )
  await executeQuery(`INSERT INTO invoices (reference) VALUES ${references.join(', ')}`)
}

// ─── Holding and counting reads ─────────────────────────────────────────────

/** What a request carries: its address and, for a batch, its body, both decoded. */
const requestText = (request: Request): string => {
  const raw = `${request.url()} ${request.postData() ?? ''}`
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

/** Whether `request` reads `table`, alone or inside a batch. */
const readsTable = (request: Request, table: string): boolean => {
  const { pathname } = new URL(request.url())
  if (request.method() === 'GET') return pathname.startsWith(`/api/tables/${table}/`)
  return (
    request.method() === 'POST' &&
    pathname === '/api/reads' &&
    requestText(request).includes(`/api/tables/${table}/`)
  )
}

/**
 * Hold unanswered every read of `table` that carries `value`, until released.
 * Reads without it (the element's first read, its plain refreshes) pass.
 */
const holdReadsCarrying = async (page: Page, table: string, value: string) => {
  const state = { held: 0 }
  const gate = Promise.withResolvers<void>()
  const handler = async (route: Parameters<Parameters<Page['route']>[1]>[0]) => {
    const request = route.request()
    if (!readsTable(request, table) || !requestText(request).includes(value)) {
      return route.fallback()
    }
    state.held += 1
    await gate.promise
    return route.fallback()
  }
  await page.route('**/api/tables/**', handler)
  await page.route('**/api/reads', handler)
  return {
    held: () => state.held,
    release: async () => {
      gate.resolve()
      await page.unroute('**/api/tables/**', handler)
      await page.unroute('**/api/reads', handler)
    },
  }
}

/** Whether `request` reads the ledger's second page (or a later one), alone or in a batch. */
const readsInvoicePage = (request: Request, pageNumber: number): boolean =>
  readsTable(request, 'invoices') &&
  new RegExp(`page"?[=:]"?${pageNumber}\\b`).test(requestText(request))

/** Count, from now on, every read of the ledger's page `pageNumber`. */
const countInvoicePageReads = (page: Page, pageNumber: number): (() => number) => {
  const seen = { count: 0 }
  page.on('request', (request) => {
    if (readsInvoicePage(request, pageNumber)) seen.count += 1
  })
  return () => seen.count
}

/** Two animation frames: every intersection report due for what is on screen has run. */
const settleFrames = (page: Page): Promise<void> =>
  page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
      )
  )

/** Make the browser say it was asked to save data, before any script of the page runs. */
const askToSaveData = async (page: Page): Promise<void> => {
  await page.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, 'connection', {
      configurable: true,
      get: () => ({ saveData: true, effectiveType: '4g', addEventListener: () => undefined }),
    })
  })
}

// ─── What an element shows while it reads ───────────────────────────────────

/**
 * Every read of `table` carrying `value`, held unanswered until released, and
 * every one the browser gave up on before its answer. A read given up while
 * held is never answered: the browser has already dropped it.
 */
const holdAndWatchReadsCarrying = async (page: Page, table: string, value: string) => {
  const sent: Request[] = []
  const givenUp: Request[] = []
  const carries = (request: Request): boolean =>
    readsTable(request, table) && requestText(request).includes(value)
  page.on('request', (request) => {
    if (carries(request)) sent.push(request)
  })
  page.on('requestfailed', (request) => {
    if (carries(request)) givenUp.push(request)
  })
  const gate = Promise.withResolvers<void>()
  const handler = async (route: Parameters<Parameters<Page['route']>[1]>[0]) => {
    if (!carries(route.request())) return route.fallback()
    await gate.promise
    return route.fallback().catch(() => undefined)
  }
  await page.route('**/api/tables/**', handler)
  await page.route('**/api/reads', handler)
  return {
    sent: () => sent.length,
    givenUp: () => givenUp.length,
    release: async () => {
      gate.resolve()
      await page.unroute('**/api/tables/**', handler)
      await page.unroute('**/api/reads', handler)
    },
  }
}

/** Count, from now on, every read of `table` carrying `value`, alone or in a batch. */
const countReadsCarrying = (page: Page, table: string, value: string): (() => number) => {
  const seen = { count: 0 }
  page.on('request', (request) => {
    if (readsTable(request, table) && requestText(request).includes(value)) seen.count += 1
  })
  return () => seen.count
}

/** Press « South » on the region toggle. */
const pressSouth = (page: Page): Promise<void> =>
  page.getByTestId('regions').getByText('South', { exact: true }).click()

/**
 * The shared check of a second interaction: with every « North » read held,
 * the reader presses « South ». Every « North » read the page sent is given
 * up by the browser, « South » is read, and the element ends on the southern
 * deals.
 */
const expectSecondPressReplacesTheFirst = async (
  page: Page,
  host: Locator,
  what: string
): Promise<void> => {
  const north = await holdAndWatchReadsCarrying(page, 'deals', 'north')
  const southReads = countReadsCarrying(page, 'deals', 'south')
  try {
    await pressNorth(page)
    await expect
      .poll(north.sent, { message: `${what}: the « North » read was not sent` })
      .toBeGreaterThan(0)
    await pressSouth(page)
    await expect
      .poll(southReads, { message: `${what}: the « South » read was not sent` })
      .toBeGreaterThan(0)
    await expect
      .poll(north.givenUp, {
        message: `${what}: the « North » read kept going after « South » replaced it`,
      })
      .toBe(north.sent())
  } finally {
    await north.release()
  }
  for (const title of SOUTH_DEALS) {
    await expect(host.getByText(title, { exact: true }), `${what}: ${title}`).toBeVisible()
  }
  for (const title of NORTH_DEALS) {
    await expect(host.getByText(title, { exact: true }), `${what}: ${title}`).toHaveCount(0)
  }
}

/** Press « North » on the region toggle. */
const pressNorth = (page: Page): Promise<void> =>
  page.getByTestId('regions').getByText('North', { exact: true }).click()

/**
 * The shared check of every view: while the « North » read is held, the
 * element still shows every deal it showed, draws no loading state, and says
 * it is reading (busy, with a named progress bar); once answered, it shows the
 * northern deals only and says nothing more.
 */
const expectPreviousRowsKeptWhileReading = async (
  page: Page,
  host: Locator,
  read: { readonly held: () => number; readonly release: () => Promise<void> }
): Promise<void> => {
  await expect.poll(read.held, { message: 'the « North » read was not sent' }).toBeGreaterThan(0)
  for (const title of [...NORTH_DEALS, ...SOUTH_DEALS]) {
    await expect(host.getByText(title, { exact: true }), `${title} left the screen`).toBeVisible()
  }
  await expect(host.locator('tr[data-skeleton-row="true"]')).toHaveCount(0)
  await expect(host.locator('[role="status"][aria-label^="Loading"]')).toHaveCount(0)
  await expect(host).toHaveAttribute('aria-busy', 'true')
  await expect(host.getByRole('progressbar', { name: 'Updating' })).toBeVisible()

  await read.release()

  for (const title of SOUTH_DEALS) {
    await expect(host.getByText(title, { exact: true })).toHaveCount(0)
  }
  for (const title of NORTH_DEALS) {
    await expect(host.getByText(title, { exact: true })).toBeVisible()
  }
  await expect(host).not.toHaveAttribute('aria-busy', 'true')
  await expect(host.getByRole('progressbar')).toHaveCount(0)
}

/** Open a view page and wait until its element shows every deal. */
const openView = async (page: Page, path: string, island: string): Promise<Locator> => {
  await page.goto(path)
  await waitForIslandReady(page, `[data-island="${island}"]`)
  const host = page.locator(`[data-island="${island}"]`)
  for (const { title } of HARBOR_DEALS) {
    await expect(host.getByText(title, { exact: true })).toBeVisible()
  }
  return host
}

/** The deal form's account picker and the suggestions it opens. */
const accountPicker = (page: Page) =>
  page.locator('#deal-form').getByRole('combobox', { name: 'Account' })
const suggestions = (page: Page) => page.getByRole('listbox', { name: 'Suggestions' })

/** Open the ledger and wait for its first page. */
const openLedger = async (page: Page): Promise<Locator> => {
  await page.goto('/ledger')
  await waitForIslandReady(page, '[data-island="table"]')
  const grid = page.locator('[data-island="table"]')
  await expect(grid.getByText('Invoice 001', { exact: true })).toBeVisible()
  return grid
}

const nextPageButton = (page: Page) => page.getByRole('button', { name: 'Next page' })

test.describe('US-PAGES-DATA-LOADING-INTERACTION-READS: what stays on screen while an element reads again', () => {
  test(
    'APP-PAGES-INTERACTION-READS-001: while a grid reads again for a filter, its rows stay on screen, no skeleton is drawn, and it is marked busy with a progress bar named Updating',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the four deals in a grid under the region toggle
      await startServerWithSchema(HARBOR_APP)
      await seedHarbor(executeQuery)
      const grid = await openView(page, '/grid', 'table')

      // WHEN: the reader presses « North » while the narrowed read is held
      const read = await holdReadsCarrying(page, 'deals', 'north')
      await pressNorth(page)

      // THEN: the four rows stay, no skeleton, the grid is busy with a named bar;
      // once answered, only the northern deals remain and the busy mark is gone
      await expectPreviousRowsKeptWhileReading(page, grid, read)
    }
  )

  test(
    'APP-PAGES-INTERACTION-READS-002: while a board reads again for a filter, its cards stay in their columns, no loading state is drawn, and it is marked busy with a progress bar named Updating',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the four deals on a board grouped by stage, under the region toggle
      await startServerWithSchema(HARBOR_APP)
      await seedHarbor(executeQuery)
      const board = await openView(page, '/board', 'kanban')

      // WHEN: the reader presses « North » while the narrowed read is held
      const read = await holdReadsCarrying(page, 'deals', 'north')
      await pressNorth(page)

      // THEN: the four cards stay, the board is busy with a named bar, then narrows
      await expectPreviousRowsKeptWhileReading(page, board, read)
    }
  )

  test(
    'APP-PAGES-INTERACTION-READS-003: while a gallery reads again for a filter, its cards stay on screen, no loading state is drawn, and it is marked busy with a progress bar named Updating',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the four deals as gallery cards, under the region toggle
      await startServerWithSchema(HARBOR_APP)
      await seedHarbor(executeQuery)
      const gallery = await openView(page, '/gallery', 'gallery')

      // WHEN: the reader presses « North » while the narrowed read is held
      const read = await holdReadsCarrying(page, 'deals', 'north')
      await pressNorth(page)

      // THEN: the four cards stay, the gallery is busy with a named bar, then narrows
      await expectPreviousRowsKeptWhileReading(page, gallery, read)
    }
  )

  test(
    'APP-PAGES-INTERACTION-READS-004: while a calendar reads again for a filter, its events stay on their days, no loading state is drawn, and it is marked busy with a progress bar named Updating',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the four deals on this month's calendar, under the region toggle
      await startServerWithSchema(HARBOR_APP)
      await seedHarbor(executeQuery)
      const calendar = await openView(page, '/calendar', 'event-calendar')

      // WHEN: the reader presses « North » while the narrowed read is held
      const read = await holdReadsCarrying(page, 'deals', 'north')
      await pressNorth(page)

      // THEN: the four events stay, the calendar is busy with a named bar, then narrows
      await expectPreviousRowsKeptWhileReading(page, calendar, read)
    }
  )

  test(
    'APP-PAGES-INTERACTION-READS-005: while a record picker searches for a new term, the suggestions it shows stay listed under the word Searching…, and the list is marked busy',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the edit page of « Harbor renewal », whose account is picked by
      // searching, with the picker open on every account
      await startServerWithSchema(HARBOR_APP)
      await seedHarbor(executeQuery)
      await page.goto('/deals/1')
      await waitForIslandReady(page)
      await accountPicker(page).click()
      for (const name of ACCOUNTS) {
        await expect(suggestions(page).getByRole('option', { name })).toBeVisible()
      }

      // WHEN: the reader types « Har » while the search for it is held
      const read = await holdReadsCarrying(page, 'accounts', 'Har')
      await accountPicker(page).pressSequentially('Har')
      await expect
        .poll(read.held, { message: 'the « Har » search was not sent' })
        .toBeGreaterThan(0)

      // THEN: every suggestion stays listed, the list is busy, and says it is searching
      for (const name of ACCOUNTS) {
        await expect(suggestions(page).getByRole('option', { name })).toBeVisible()
      }
      await expect(suggestions(page)).toHaveAttribute('aria-busy', 'true')
      await expect(page.getByText('Searching…', { exact: true })).toBeVisible()

      // WHEN: the search answers
      await read.release()

      // THEN: only the two accounts starting with « Har » are suggested, and the
      // list is no longer busy
      await expect(suggestions(page).getByRole('option', { name: 'Northwind' })).toHaveCount(0)
      await expect(suggestions(page).getByRole('option', { name: 'Harbor Studio' })).toBeVisible()
      await expect(suggestions(page).getByRole('option', { name: 'Hartwell Ltd' })).toBeVisible()
      await expect(suggestions(page)).not.toHaveAttribute('aria-busy', 'true')
      await expect(page.getByText('Searching…', { exact: true })).toHaveCount(0)
    }
  )

  test(
    'APP-PAGES-INTERACTION-READS-008: while a list reads again for a filter, its items stay on screen, no loading state is drawn, and it is marked busy with a progress bar named Updating',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the four deals as a list, under the region toggle
      await startServerWithSchema(HARBOR_APP_WITH_LIST_AND_TIMELINE)
      await seedHarbor(executeQuery)
      const list = await openView(page, '/list', 'list')

      // WHEN: the reader presses « North » while the narrowed read is held
      const read = await holdReadsCarrying(page, 'deals', 'north')
      await pressNorth(page)

      // THEN: the four items stay, the list is busy with a named bar, then narrows
      await expectPreviousRowsKeptWhileReading(page, list, read)
    }
  )

  test(
    'APP-PAGES-INTERACTION-READS-009: while a timeline reads again for a filter, its bars stay on their days, no loading state is drawn, and it is marked busy with a progress bar named Updating',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the four deals on a timeline of their closing days, under the
      // region toggle
      await startServerWithSchema(HARBOR_APP_WITH_LIST_AND_TIMELINE)
      await seedHarbor(executeQuery)
      const timeline = await openView(page, '/timeline', 'timeline')

      // WHEN: the reader presses « North » while the narrowed read is held
      const read = await holdReadsCarrying(page, 'deals', 'north')
      await pressNorth(page)

      // THEN: the four bars stay, the timeline is busy with a named bar, then narrows
      await expectPreviousRowsKeptWhileReading(page, timeline, read)
    }
  )
})

// DEC-1778 D: a read the reader has replaced is given up, whatever element sent it.
test.describe('US-PAGES-DATA-LOADING-INTERACTION-READS: a second interaction replaces the first read', () => {
  test(
    'APP-PAGES-INTERACTION-READS-010: on a grid, a board, a gallery, a calendar, a list and a timeline, pressing a second region while the first one is read gives up the first read in the browser and ends on the deals of the second',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the four deals as six views, each under the region toggle
      await startServerWithSchema(HARBOR_APP_WITH_LIST_AND_TIMELINE)
      await seedHarbor(executeQuery)
      for (const [path, island] of [
        ['/grid', 'table'],
        ['/board', 'kanban'],
        ['/gallery', 'gallery'],
        ['/calendar', 'event-calendar'],
        ['/list', 'list'],
        ['/timeline', 'timeline'],
      ] as const) {
        const host = await openView(page, path, island)

        // WHEN: the reader presses « North », then « South » before « North » is answered
        // THEN: the « North » read is given up, and the view shows the southern deals
        await expectSecondPressReplacesTheFirst(page, host, path)
      }
    }
  )

  test(
    'APP-PAGES-INTERACTION-READS-011: on a page of figures, pressing a second region while the first one is read gives up the first read of the count and of the chart in the browser, and the count ends on the deals of the second',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a count of the deals shown and a chart of them by stage, under the region toggle
      await startServerWithSchema(HARBOR_APP_WITH_FIGURES)
      await seedHarbor(executeQuery)
      await page.goto('/figures')
      await waitForIslandReady(page)
      const shown = page.getByTestId('deals-shown')
      await expect(shown).toContainText('4')
      const north = await holdAndWatchReadsCarrying(page, 'deals', 'north')
      const southReads = countReadsCarrying(page, 'deals', 'south')
      try {
        // WHEN: the reader presses « North », then « South » before « North » is answered
        await pressNorth(page)
        await expect
          .poll(north.sent, { message: 'the « North » figures were not read' })
          .toBeGreaterThan(0)
        await pressSouth(page)
        await expect
          .poll(southReads, { message: 'the « South » figures were not read' })
          .toBeGreaterThan(0)

        // THEN: every « North » read of the figures is given up by the browser
        await expect
          .poll(north.givenUp, {
            message: 'a « North » figure kept being read after « South » replaced it',
          })
          .toBe(north.sent())
      } finally {
        await north.release()
      }
      // AND: the count shows the two southern deals
      await expect(shown).toContainText('2')
    }
  )
})

test.describe('US-PAGES-DATA-LOADING-INTERACTION-READS: the next page, read before it is asked for', () => {
  test(
    'APP-PAGES-INTERACTION-READS-006: once a grid’s pager comes into view, its next page is read exactly once, and turning to it sends no request',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the ledger, sixty invoices paged by fifty, its pager below the fold
      await startServerWithSchema(HARBOR_APP)
      await seedHarbor(executeQuery)
      const secondPage = countInvoicePageReads(page, 2)
      const thirdPage = countInvoicePageReads(page, 3)
      const grid = await openLedger(page)
      await settleFrames(page)

      // THEN: nothing is read ahead while the pager is out of view
      expect(secondPage(), 'the next page was read before the pager was in view').toBe(0)

      // WHEN: the reader scrolls the pager into view
      await nextPageButton(page).scrollIntoViewIfNeeded()

      // THEN: the second page is read exactly once
      await expect.poll(secondPage, { message: 'the next page was not read ahead' }).toBe(1)

      // WHEN: she turns to it
      await nextPageButton(page).click()

      // THEN: its invoices are drawn, with no further request for it
      await expect(grid.getByText('Invoice 051', { exact: true })).toBeVisible()
      await settleFrames(page)
      expect(secondPage(), 'the turn read the page again').toBe(1)

      // AND: on the last page, nothing further is read ahead
      expect(thirdPage(), 'a page past the last one was read').toBe(0)
    }
  )

  test(
    'APP-PAGES-INTERACTION-READS-007: when the browser asks to save data, nothing is read ahead, and turning the page reads it then',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, context, startServerWithSchema, executeQuery }) => {
      // GIVEN: the ledger; and (the control) a reader whose pager in view gets
      // the next page read ahead
      await startServerWithSchema(HARBOR_APP)
      await seedHarbor(executeQuery)
      const controlReads = countInvoicePageReads(page, 2)
      await openLedger(page)
      await nextPageButton(page).scrollIntoViewIfNeeded()
      await expect.poll(controlReads, { message: 'the control read nothing ahead' }).toBe(1)

      // WHEN: a reader whose browser asks to save data opens the ledger and
      // scrolls its pager into view
      const saver = await context.newPage()
      await askToSaveData(saver)
      const savedReads = countInvoicePageReads(saver, 2)
      await openLedger(saver)
      await nextPageButton(saver).scrollIntoViewIfNeeded()
      await settleFrames(saver)

      // THEN: nothing is read ahead
      expect(savedReads(), 'the next page was read ahead under Save-Data').toBe(0)

      // WHEN: she turns the page
      await nextPageButton(saver).click()

      // THEN: the page is read then, once, and drawn
      await expect(
        saver.locator('[data-island="table"]').getByText('Invoice 051', { exact: true })
      ).toBeVisible()
      expect(savedReads()).toBe(1)
    }
  )

  test(
    'APP-PAGES-INTERACTION-READS-REGRESSION: a reader filters every view of the harbour office, searches a picker and pages the ledger without a blank screen or a wasted read',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, context, startServerWithSchema, executeQuery }) => {
      // One boot serves every step: the harbour office, seeded once.
      await startServerWithSchema(HARBOR_APP)
      await seedHarbor(executeQuery)

      await test.step('APP-PAGES-INTERACTION-READS-001: the grid keeps its rows and says it is reading while a filter is held', async () => {
        const host = await openView(page, '/grid', 'table')
        const read = await holdReadsCarrying(page, 'deals', 'north')
        await pressNorth(page)
        await expectPreviousRowsKeptWhileReading(page, host, read)
      })

      await test.step('APP-PAGES-INTERACTION-READS-002: the board keeps its rows and says it is reading while a filter is held', async () => {
        const host = await openView(page, '/board', 'kanban')
        const read = await holdReadsCarrying(page, 'deals', 'north')
        await pressNorth(page)
        await expectPreviousRowsKeptWhileReading(page, host, read)
      })

      await test.step('APP-PAGES-INTERACTION-READS-003: the gallery keeps its rows and says it is reading while a filter is held', async () => {
        const host = await openView(page, '/gallery', 'gallery')
        const read = await holdReadsCarrying(page, 'deals', 'north')
        await pressNorth(page)
        await expectPreviousRowsKeptWhileReading(page, host, read)
      })

      await test.step('APP-PAGES-INTERACTION-READS-004: the calendar keeps its rows and says it is reading while a filter is held', async () => {
        const host = await openView(page, '/calendar', 'event-calendar')
        const read = await holdReadsCarrying(page, 'deals', 'north')
        await pressNorth(page)
        await expectPreviousRowsKeptWhileReading(page, host, read)
      })

      await test.step('APP-PAGES-INTERACTION-READS-005: the record picker keeps its suggestions under « Searching… » while a term is held', async () => {
        await page.goto('/deals/1')
        await waitForIslandReady(page)
        await accountPicker(page).click()
        await expect(suggestions(page).getByRole('option', { name: 'Northwind' })).toBeVisible()
        const read = await holdReadsCarrying(page, 'accounts', 'Har')
        await accountPicker(page).pressSequentially('Har')
        await expect.poll(read.held).toBeGreaterThan(0)
        await expect(suggestions(page).getByRole('option', { name: 'Northwind' })).toBeVisible()
        await expect(suggestions(page)).toHaveAttribute('aria-busy', 'true')
        await expect(page.getByText('Searching…', { exact: true })).toBeVisible()
        await read.release()
        await expect(suggestions(page).getByRole('option', { name: 'Northwind' })).toHaveCount(0)
      })

      await test.step('APP-PAGES-INTERACTION-READS-006: the ledger reads its next page once when the pager is in view, and the turn sends none', async () => {
        const secondPage = countInvoicePageReads(page, 2)
        const grid = await openLedger(page)
        await settleFrames(page)
        expect(secondPage()).toBe(0)
        await nextPageButton(page).scrollIntoViewIfNeeded()
        await expect.poll(secondPage).toBe(1)
        await nextPageButton(page).click()
        await expect(grid.getByText('Invoice 051', { exact: true })).toBeVisible()
        await settleFrames(page)
        expect(secondPage()).toBe(1)
      })

      await test.step('APP-PAGES-INTERACTION-READS-007: under Save-Data nothing is read ahead, and the turn reads the page then', async () => {
        const saver = await context.newPage()
        await askToSaveData(saver)
        const savedReads = countInvoicePageReads(saver, 2)
        await openLedger(saver)
        await nextPageButton(saver).scrollIntoViewIfNeeded()
        await settleFrames(saver)
        expect(savedReads()).toBe(0)
        await nextPageButton(saver).click()
        await expect(
          saver.locator('[data-island="table"]').getByText('Invoice 051', { exact: true })
        ).toBeVisible()
        expect(savedReads()).toBe(1)
      })

      // The list and the timeline are views of their own app: one more boot.
      await test.step('APP-PAGES-INTERACTION-READS-008: the list keeps its items and says it is reading while a filter is held', async () => {
        await startServerWithSchema(HARBOR_APP_WITH_LIST_AND_TIMELINE, { freshDatabase: true })
        await seedHarbor(executeQuery)
        const host = await openView(page, '/list', 'list')
        const read = await holdReadsCarrying(page, 'deals', 'north')
        await pressNorth(page)
        await expectPreviousRowsKeptWhileReading(page, host, read)
      })

      await test.step('APP-PAGES-INTERACTION-READS-009: the timeline keeps its bars and says it is reading while a filter is held', async () => {
        const host = await openView(page, '/timeline', 'timeline')
        const read = await holdReadsCarrying(page, 'deals', 'north')
        await pressNorth(page)
        await expectPreviousRowsKeptWhileReading(page, host, read)
      })

      await test.step('APP-PAGES-INTERACTION-READS-010: on every view, a second region pressed while the first is read gives up the first read and ends on the second', async () => {
        for (const [path, island] of [
          ['/grid', 'table'],
          ['/board', 'kanban'],
          ['/gallery', 'gallery'],
          ['/calendar', 'event-calendar'],
          ['/list', 'list'],
          ['/timeline', 'timeline'],
        ] as const) {
          const host = await openView(page, path, island)
          await expectSecondPressReplacesTheFirst(page, host, path)
        }
      })

      // The figures are a page of their own app: one more boot.
      await test.step('APP-PAGES-INTERACTION-READS-011: on a page of figures, a second region pressed gives up the first read of the count and the chart, and the count ends on the second', async () => {
        await startServerWithSchema(HARBOR_APP_WITH_FIGURES, { freshDatabase: true })
        await seedHarbor(executeQuery)
        await page.goto('/figures')
        await waitForIslandReady(page)
        const shown = page.getByTestId('deals-shown')
        await expect(shown).toContainText('4')
        const north = await holdAndWatchReadsCarrying(page, 'deals', 'north')
        const southReads = countReadsCarrying(page, 'deals', 'south')
        try {
          await pressNorth(page)
          await expect.poll(north.sent).toBeGreaterThan(0)
          await pressSouth(page)
          await expect.poll(southReads).toBeGreaterThan(0)
          await expect.poll(north.givenUp).toBe(north.sent())
        } finally {
          await north.release()
        }
        await expect(shown).toContainText('2')
      })
    }
  )
})
