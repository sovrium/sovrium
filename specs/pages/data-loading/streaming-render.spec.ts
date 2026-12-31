/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import {
  heldFigureAutomation,
  heldSourceAutomation,
  startHeldSource,
  type HeldSource,
  type SourceAnswer,
} from './_held-source'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { Browser, Page, Request, Response } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for streaming render: a signed-in page arrives frame first, then
 * each section as soon as its data is read, always in the page's order.
 *
 * Source story: docs/user-stories/as-developer/pages/data-loading/streaming-render.md
 *   → US-PAGES-DATA-LOADING-STREAMING-RENDER
 * Decision: DEC-1672 (ADR-067 D4 and D5)
 *
 * How a section is held without a clock. The "Forecast" section of the review
 * page is bound to an automation whose `http` step reads a source served by
 * the spec itself (`_held-source.ts`), which answers nothing until the test
 * releases it. "While the section's read is still running" lasts exactly as
 * long as the test looks, and every criterion first checks that the read
 * really is in flight (the source has been reached). Nothing waits on a timer.
 *
 * A page sent whole would leave the server only when every read has answered, so nothing of the
 * review page would reach the browser while the forecast is held. 006, 007, 008 and 009 are guards:
 * they fail an implementation that reads a section of a page it will not draw, adds an inline
 * script, streams a visitor's page, or places late sections with a script.
 *
 * 013 (DEC-1672 amendment 1): a record bound by a component decides the status for GET and HEAD
 * alike, before any late section's source is called. A section arrives late when it is a top-level
 * component of the main region whose rows the server draws from a system source; 014 and 015 are
 * not implemented (`test.fixme`):
 *   - 014: a figure reading a slow source no longer holds the first part;
 *   - 015: other people's changes arrive from the first part on.
 *
 * 017 (DEC-1775 point 2): the regional board's eight sections each read their own held source, so
 * "six reads at once" is a count of the reads that reached the sources, read before and after one
 * of them answers.
 *
 * 018 (DEC-1775 amendment A1) widens 017 to the whole page: a planned read, a
 * section holding four lists, and seven sections, eleven slow reads in all.
 * The width is counted at the reads, so the four nested lists count with the sections beside them.
 *
 * 002 and 004 (DEC-1857): the open figure is a planned read the server gives
 * a brief allowance past the frame's draw. On a loaded machine it can miss it:
 * the first part's data block then leaves it out and the island joins the
 * server's read once with `POST /api/reads`. That is the engine's fallback, not
 * a fetch of drawn data, so these criteria allow exactly that read and fail any
 * read of an answer the first part carried, any table GET, and any repeat.
 *
 * Boots: the review desk alone, in process, for every criterion and for the
 * regression; 017 boots the regional board, and the regression boots it again
 * for its last step.
 */

const FORECAST_ROWS = [
  { label: 'Q1 forecast: 182,400' },
  { label: 'Q2 forecast: 205,750' },
] as const

// ─── The review desk ────────────────────────────────────────────────────────

const MEMBER = { email: 'lea.garnier@atelier-nord.example', password: 'Member123!', name: 'Léa' }

const DEALS = [
  { name: 'Brasserie Vidal fit-out', value: 48_200 },
  { name: 'Clinique du Hérisson Poli signage', value: 12_900 },
] as const

const PRODUCTS = ['Oak desk', 'Linen lamp'] as const

const meta = (title: string) => ({ lang: 'en-GB', title, description: `${title} of the atelier` })

const NAV = [
  {
    label: 'Desk',
    items: [
      { label: 'Review', href: '/review' },
      { label: 'Deals', href: '/deals' },
    ],
  },
] as const

/** The section held by the test: the forecast, and the figure drawn beside it. */
const forecastSection = {
  type: 'container' as const,
  element: 'section' as const,
  props: { 'data-testid': 'forecast-section' },
  children: [
    { type: 'text' as const, element: 'h2' as const, content: 'Forecast' },
    {
      type: 'list' as const,
      props: { 'data-testid': 'forecast-list' },
      dataSource: {
        system: { endpoint: '/api/automations/forecast-read/webhook', rowsKey: 'rows' },
      },
      children: [{ type: 'text' as const, content: '$record.label' }],
    },
    {
      type: 'kpi' as const,
      label: 'Won value',
      dataSource: { table: 'deals' },
      kpiAggregate: { function: 'sum' as const, field: 'value' },
    },
  ],
}

const dealsSection = {
  type: 'list' as const,
  props: { 'data-testid': 'deals-section' },
  dataSource: { table: 'deals', sort: [{ field: 'name', direction: 'asc' as const }] },
  children: [{ type: 'text' as const, content: '$record.name' }],
}

const footer = {
  type: 'container' as const,
  element: 'footer' as const,
  props: { 'data-testid': 'desk-footer' },
  children: [{ type: 'text' as const, element: 'p' as const, content: 'Atelier Nord, Lille' }],
}

/** A read model answering `status`, for the pages named by their own record. */
const recordRead = (name: string, status: number, body: unknown) => ({
  name,
  trigger: { type: 'webhook' as const, method: 'GET' as const },
  actions: [
    {
      name: 'answer',
      type: 'webhook' as const,
      operator: 'response' as const,
      props: { status, body },
    },
  ],
})

/**
 * A furniture atelier's sales desk. `/review` draws, in order: its heading, the
 * open figures (an island), a tall introduction, the forecast (held by the
 * test), the deals list and a footer. `/ledger-down` and `/ledger-gone` are
 * named by a record whose read fails or finds nothing, and draw the same
 * forecast. `/showroom` is open to visitors.
 */
const reviewApp = (sourceUrl: string) =>
  ({
    name: 'atelier-sales-desk',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 1,
        name: 'deals',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' as const },
          { id: 2, name: 'value', type: 'decimal' as const },
        ],
        permissions: { read: 'authenticated' as const, create: 'authenticated' as const },
      },
      {
        id: 2,
        name: 'products',
        fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
        permissions: { read: 'all' as const },
      },
    ],
    automations: [
      heldSourceAutomation('forecast-read', sourceUrl),
      heldFigureAutomation('forecast-count', sourceUrl),
      recordRead('ledger-down-read', 500, { message: 'The ledger is offline' }),
      recordRead('ledger-gone-read', 404, { message: 'No such ledger' }),
    ],
    pages: [
      {
        name: 'review',
        path: '/review',
        meta: meta('Pipeline review'),
        components: [
          { type: 'sidebar' as const, props: { id: 'desk-sidebar' }, groups: NAV },
          { type: 'text' as const, element: 'h1' as const, content: 'Pipeline review' },
          {
            type: 'container' as const,
            props: { 'data-testid': 'open-figures' },
            children: [
              {
                type: 'kpi' as const,
                label: 'Open value',
                dataSource: { table: 'deals' },
                kpiAggregate: { function: 'sum' as const, field: 'value' },
              },
            ],
          },
          {
            type: 'text' as const,
            element: 'p' as const,
            props: { 'data-testid': 'review-intro', style: 'min-height: 1600px' },
            content: 'Every deal is reviewed on Monday, figures first, forecast second.',
          },
          forecastSection,
          dealsSection,
          footer,
        ],
      },
      {
        name: 'deals',
        path: '/deals',
        meta: meta('Deals'),
        components: [
          { type: 'sidebar' as const, props: { id: 'desk-sidebar' }, groups: NAV },
          { type: 'text' as const, element: 'h1' as const, content: 'Deals' },
          dealsSection,
        ],
      },
      ...(['ledger-down', 'ledger-gone'] as const).map((name) => ({
        name,
        path: `/${name}`,
        meta: meta(name === 'ledger-down' ? 'Ledger down' : 'Ledger gone'),
        dataSource: {
          system: { endpoint: `/api/automations/${name}-read/webhook`, recordKey: 'result' },
        },
        components: [
          { type: 'sidebar' as const, props: { id: 'desk-sidebar' }, groups: NAV },
          { type: 'text' as const, element: 'h1' as const, content: '$record.title' },
          forecastSection,
        ],
      })),
      {
        // A deal's sheet: the deal is bound by a component, so a missing deal is the page's 404
        name: 'deal-sheet',
        path: '/deal-sheets/:deal',
        meta: meta('Deal sheet'),
        components: [
          { type: 'sidebar' as const, props: { id: 'desk-sidebar' }, groups: NAV },
          {
            type: 'container' as const,
            props: { 'data-testid': 'deal-sheet' },
            dataSource: { table: 'deals', mode: 'single' as const, param: 'deal' },
            children: [{ type: 'text' as const, element: 'h1' as const, content: '$record.name' }],
          },
          forecastSection,
        ],
      },
      {
        // The forecast as a figure: an island whose read is the held source
        name: 'forecast-figures',
        path: '/forecast-figures',
        meta: meta('Forecast figures'),
        components: [
          { type: 'sidebar' as const, props: { id: 'desk-sidebar' }, groups: NAV },
          { type: 'text' as const, element: 'h1' as const, content: 'Forecast figures' },
          {
            type: 'container' as const,
            props: { 'data-testid': 'forecast-figure' },
            children: [
              {
                type: 'kpi' as const,
                label: 'Forecast lines',
                dataSource: {
                  system: {
                    endpoint: '/api/automations/forecast-count/webhook',
                    valuePath: 'total',
                  },
                },
                kpiFormat: { type: 'number' as const },
              },
            ],
          },
          dealsSection,
        ],
      },
      {
        name: 'showroom',
        path: '/showroom',
        meta: meta('Showroom'),
        components: [
          { type: 'text' as const, element: 'h1' as const, content: 'Showroom' },
          forecastSection,
          {
            type: 'list' as const,
            props: { 'data-testid': 'products-section' },
            dataSource: { table: 'products', sort: [{ field: 'name', direction: 'asc' as const }] },
            children: [{ type: 'text' as const, content: '$record.name' }],
          },
        ],
      },
    ],
  }) as const

const sqlText = (value: string): string => `'${value.replaceAll("'", "''")}'`

const SEED = [
  `INSERT INTO deals (name, value) VALUES ${DEALS.map((deal) => `(${sqlText(deal.name)}, ${String(deal.value)})`).join(', ')}`,
  `INSERT INTO products (name) VALUES ${PRODUCTS.map((name) => `(${sqlText(name)})`).join(', ')}`,
]

interface DeskFixtures {
  readonly startServerWithSchema: (app: ReturnType<typeof reviewApp>) => Promise<unknown>
  readonly executeQuery: ExecuteQueryFn
  readonly createAuthenticatedMember: (data: typeof MEMBER) => Promise<unknown>
}

/** Boot the desk on `source`, seed it, and leave Léa (a member) signed in on the test's page. */
const bootDesk = async (fixtures: DeskFixtures, source: HeldSource): Promise<void> => {
  await fixtures.startServerWithSchema(reviewApp(source.url))
  await fixtures.executeQuery(SEED)
  await fixtures.createAuthenticatedMember(MEMBER)
}

// ─── Helpers ────────────────────────────────────────────────────────────────

const LOADING_REST = 'Loading the rest of this page…'

/** Every data request the page sends from now on: table GETs and batches. */
const recordDataRequests = (page: Page): Request[] => {
  const seen: Request[] = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    const tableRead = request.method() === 'GET' && pathname.startsWith('/api/tables/')
    const batch = request.method() === 'POST' && pathname === '/api/reads'
    if (tableRead || batch) seen.push(request)
  })
  return seen
}

/** Every request the page sends from now on to the forecast figure's own endpoint. */
const recordFigureRequests = (page: Page): Request[] => {
  const seen: Request[] = []
  page.on('request', (request) => {
    if (new URL(request.url()).pathname === '/api/automations/forecast-count/webhook')
      seen.push(request)
  })
  return seen
}

const describeRequests = (requests: readonly Request[]): readonly string[] =>
  requests.map((request) => `${request.method()} ${new URL(request.url()).pathname}`)

/** A read's address, its query sorted, so a block's key and a batch's entry compare. */
const addressOf = (path: string, params: URLSearchParams): string => {
  const sorted = [...params.entries()].sort(([a, x], [b, y]) =>
    a === b ? x.localeCompare(y) : a.localeCompare(b)
  )
  return sorted.length === 0 ? path : `${path}?${new URLSearchParams(sorted).toString()}`
}

/** The addresses one data request asks: a table GET's own, or each entry of a batch. */
const addressesAsked = (request: Request): readonly string[] => {
  const url = new URL(request.url())
  if (request.method() === 'GET') return [addressOf(url.pathname, url.searchParams)]
  const body = request.postDataJSON() as {
    readonly reads?: ReadonlyArray<{ readonly path: string; readonly query?: unknown }>
  } | null
  return (body?.reads ?? []).map(({ path, query }) => {
    const params = new URLSearchParams()
    for (const [name, value] of Object.entries((query ?? {}) as Record<string, unknown>))
      for (const each of Array.isArray(value) ? value : [value]) params.append(name, String(each))
    return addressOf(path, params)
  })
}

/**
 * The addresses of the answers the page's first part carried in its data
 * block. Read while a later part is still held: once a later part arrives, the
 * island runtime joins its answers into the same block.
 */
const frameBlockAddresses = async (page: Page): Promise<ReadonlySet<string>> => {
  await expect(
    page.locator('script#sovrium-page-data'),
    'the first part ended with its data block'
  ).toBeAttached()
  const keys = await page.evaluate(() => {
    const text = document.querySelector('script#sovrium-page-data')?.textContent ?? '{}'
    return Object.keys((JSON.parse(text) as { answers?: Record<string, unknown> }).answers ?? {})
  })
  return new Set(
    keys.map((key) => {
      const url = new URL(key, 'http://page.invalid')
      return addressOf(url.pathname, url.searchParams)
    })
  )
}

/**
 * The only read an island of a page may send for data the server draws it
 * (DEC-1857): one the first part's data block (`carried`) left out, because
 * the server's read of it was still running when that part left. The island
 * then joins that read through `POST /api/reads`, once. A read of anything the
 * block carried, a direct table GET, or the same address asked twice fails, so
 * an island that fetches what it was given still fails here. On a quiet
 * machine the block carries every answer and the list is empty.
 */
function expectOnlyReadsTheBlockLeftOut(
  carried: ReadonlySet<string>,
  requests: readonly Request[],
  what: string
): void {
  const described = describeRequests(requests)
  expect(
    described.filter((request) => request !== 'POST /api/reads'),
    `${what}: only a batch may join a read the block left out`
  ).toEqual([])
  const asked = requests.flatMap(addressesAsked)
  expect(
    asked.filter((address) => carried.has(address)),
    `${what}: reads of answers the data block carried`
  ).toEqual([])
  expect(new Set(asked).size, `${what}: an address read twice (${asked.join(', ')})`).toBe(
    asked.length
  )
}

/**
 * How long a spec waits for the first part of a page while a section is held.
 * Not a performance budget: a section's read gives up at 8 s (DEC-1672 point
 * 9), after which a page that is not streamed arrives whole with that section
 * in error, so anything seen later proves nothing about streaming. 5 s leaves
 * a loaded machine room to deliver a first part that leaves the server within
 * 50 ms of its head phase.
 */
const WHILE_HELD = { timeout: 5000 } as const

/**
 * Open `path` with the source held, run `look` while the forecast's read is in
 * flight, then release the source (with `answer`) and wait for the page to
 * finish. The navigation resolves on the first bytes (`commit`), so `look`
 * sees whatever has arrived; before it runs, the main region must have
 * started arriving while the forecast is still held. Without `look`, the
 * source is released as soon as the read reaches it. Returns the document's
 * response.
 */
async function whileForecastHeld(
  page: Page,
  source: HeldSource,
  path: string,
  held: {
    readonly look?: () => Promise<void>
    readonly answer?: SourceAnswer
    /** How long the first part may take to arrive (default {@link WHILE_HELD}). */
    readonly within?: number
  }
): Promise<Response | null> {
  const { look, answer } = held
  source.hold()
  const before = source.arrivals()
  const navigation = page.goto(path, { waitUntil: 'commit' })
  try {
    // The forecast's read is in flight: the source has been reached and holds it
    await expect.poll(source.arrivals, { message: 'the forecast was never read' }).toBe(before + 1)
    if (look !== undefined) {
      await expect(
        page.locator('main#main-content'),
        'the page started arriving while the forecast was held'
      ).toBeAttached({ timeout: held.within ?? WHILE_HELD.timeout })
      await look()
    }
  } finally {
    source.release(answer)
  }
  const response = await navigation
  await page.waitForLoadState('load')
  return response
}

const frameOf = (page: Page) => ({
  heading: page.getByRole('heading', { level: 1, name: 'Pipeline review' }),
  sidebarLink: page.getByRole('link', { name: 'Deals' }),
  intro: page.getByTestId('review-intro'),
  forecast: page.getByTestId('forecast-section'),
  deals: page.getByTestId('deals-section'),
  footer: page.getByTestId('desk-footer'),
})

/** The base address of the running server, once the page has loaded something. */
const originOf = (page: Page): string => new URL(page.url()).origin

/**
 * The `<script>` elements of `html` the browser would run: no `src`, and a type
 * that is JavaScript. Data blocks (`application/json`, `application/ld+json`)
 * are data and never counted (ADR-067, D5).
 */
const executableInlineScripts = (html: string): number =>
  [...html.matchAll(/<script\b([^>]*)>/gi)].filter((match) => {
    const attributes = match[1] ?? ''
    if (/\bsrc\s*=/i.test(attributes)) return false
    const type = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attributes)?.[1]?.toLowerCase()
    return type === undefined || type === 'module' || type === 'text/javascript'
  }).length

// ─── Criteria, shared by each @spec and the regression ──────────────────────

/** APP-PAGES-STREAMING-001 */
async function expectFrameBeforeHeldSection(page: Page, source: HeldSource): Promise<void> {
  const frame = frameOf(page)
  await whileForecastHeld(page, source, '/review', {
    look: async () => {
      // THEN: the frame, the heading and the sections above the forecast are drawn
      await expect(frame.heading, 'the heading arrived while the forecast was held').toBeVisible()
      await expect(frame.sidebarLink).toBeVisible()
      await expect(frame.intro).toBeVisible()
      await expect(page.getByTestId('open-figures').getByText('Open value')).toBeVisible()
      // ... and nothing of the forecast or after it yet
      await expect(frame.forecast).toHaveCount(0)
      await expect(frame.footer).toHaveCount(0)
    },
  })
  // AND: once released, the whole page is there
  await expect(frame.forecast.getByText(FORECAST_ROWS[0].label)).toBeVisible()
  await expect(frame.footer).toBeVisible()
}

/** APP-PAGES-STREAMING-002 */
async function expectIslandAboveMountsBeforeHeldSection(
  page: Page,
  source: HeldSource
): Promise<void> {
  const reads = recordDataRequests(page)
  await whileForecastHeld(page, source, '/review', {
    look: async () => {
      // THEN: the open figures' island is mounted while the forecast is held
      await expect(
        page.getByTestId('open-figures').locator('[data-island="kpi"][data-island-ready]'),
        'the island above the held section mounted before it arrived'
      ).toHaveCount(1)
      await expect(page.getByTestId('open-figures')).toContainText('61,100')
      // ... from the page's own data: it read nothing the page carried, and
      // at most joined, once, a read the server had not finished in time
      expectOnlyReadsTheBlockLeftOut(
        await frameBlockAddresses(page),
        reads,
        'data requests while the forecast was held'
      )
    },
  })
}

/** APP-PAGES-STREAMING-003 */
async function expectLateSectionInPlaceKeepingFocusAndScroll(
  page: Page,
  source: HeldSource
): Promise<void> {
  const frame = frameOf(page)
  let scrolled = 0
  await whileForecastHeld(page, source, '/review', {
    look: async () => {
      await expect(frame.intro).toBeVisible()
      // GIVEN: the reader has moved focus to the sidebar and scrolled into the introduction
      await frame.sidebarLink.focus()
      await page.evaluate(() => window.scrollTo(0, 600))
      scrolled = await page.evaluate(() => window.scrollY)
      expect(scrolled, 'the page could be scrolled while the forecast was held').toBeGreaterThan(0)
    },
  })
  // THEN: the forecast is drawn below the introduction and above the deals and the footer
  await expect(frame.forecast.getByText(FORECAST_ROWS[1].label)).toBeAttached()
  const order = await page.evaluate(() =>
    ['review-intro', 'forecast-section', 'deals-section', 'desk-footer'].map((id) => {
      const all = Array.from(document.querySelectorAll('[data-testid]'))
      return all.findIndex((element) => element.getAttribute('data-testid') === id)
    })
  )
  expect(
    order.every((index) => index >= 0),
    'every part is in the document'
  ).toBe(true)
  expect(
    [...order].sort((a, b) => a - b),
    'the parts are in the page order'
  ).toEqual(order)
  // ... and neither the focus nor the scroll moved
  await expect(frame.sidebarLink).toBeFocused()
  expect(await page.evaluate(() => window.scrollY)).toBe(scrolled)
}

/** APP-PAGES-STREAMING-004 */
async function expectIslandInLateSectionMountsOnArrival(
  page: Page,
  source: HeldSource
): Promise<void> {
  const frame = frameOf(page)
  const reads = recordDataRequests(page)
  const first: { carried: ReadonlySet<string> } = { carried: new Set() }
  await whileForecastHeld(page, source, '/review', {
    look: async () => {
      await expect(frame.heading).toBeVisible()
      // THEN: the late section's island is not in the page yet
      await expect(frame.forecast.locator('[data-island="kpi"]')).toHaveCount(0)
      first.carried = await frameBlockAddresses(page)
    },
  })
  // AND: once its section arrives, the island mounts from the data it carried
  await expect(frame.forecast.locator('[data-island="kpi"][data-island-ready]')).toHaveCount(1)
  await expect(frame.forecast).toContainText('61,100')
  // ... and the visit read nothing a part carried: at most one batch joined a
  // read the first part left out
  expectOnlyReadsTheBlockLeftOut(first.carried, reads, 'data requests of the whole visit')
}

/** APP-PAGES-STREAMING-005 */
async function expectSectionFailureAfterFirstByte(page: Page, source: HeldSource): Promise<void> {
  const frame = frameOf(page)
  const response = await whileForecastHeld(page, source, '/review', {
    look: async () => {
      await expect(frame.heading, 'the page had started arriving').toBeVisible()
    },
    answer: 'drop',
  })
  // THEN: the page answered 200, and the forecast alone says it could not load
  expect(response?.status()).toBe(200)
  const alert = frame.forecast.getByRole('alert')
  await expect(alert).toBeVisible()
  await expect(
    alert.getByRole('link', { name: 'Retry' }).or(alert.getByRole('button', { name: 'Retry' }))
  ).toBeVisible()
  // ... while everything else is drawn
  await expect(frame.deals.getByText(DEALS[0].name)).toBeVisible()
  await expect(frame.footer).toBeVisible()
}

/** APP-PAGES-STREAMING-006 (a guard) */
async function expectStatusDecidedBeforeAnySection(page: Page, source: HeldSource): Promise<void> {
  // GIVEN: the forecast answers at once, so nothing here waits on it
  source.release()
  const before = source.arrivals()
  // WHEN: Léa opens a page whose own record read fails, then one whose record is missing
  const down = await page.goto('/ledger-down')
  expect(down?.status()).toBe(503)
  await expect(page.getByRole('alert').getByRole('link', { name: 'Retry' })).toBeVisible()
  const gone = await page.goto('/ledger-gone')
  expect(gone?.status()).toBe(404)
  // THEN: neither called the forecast's source: no section of a page that is not drawn is read
  expect(source.arrivals() - before, 'forecast reads for pages that were not drawn').toBe(0)
}

/** APP-PAGES-STREAMING-007 (a guard) */
async function expectNoInlineScriptAdded(page: Page, source: HeldSource): Promise<void> {
  // The page streamed in parts: the forecast held, then released
  source.hold()
  const before = source.arrivals()
  const streamed = page.request.get('/review')
  await expect.poll(source.arrivals).toBe(before + 1)
  source.release()
  const streamedHtml = await (await streamed).text()
  // The same page sent whole: the forecast answers at once
  const wholeHtml = await (await page.request.get('/review')).text()
  expect(streamedHtml).toContain(FORECAST_ROWS[0].label)
  expect(wholeHtml).toContain(FORECAST_ROWS[0].label)
  expect(executableInlineScripts(streamedHtml)).toBe(executableInlineScripts(wholeHtml))
}

/** APP-PAGES-STREAMING-008 (a guard) */
async function expectVisitorPageWhole(
  page: Page,
  browser: Browser,
  source: HeldSource
): Promise<void> {
  const visitor = await browser.newContext({ baseURL: originOf(page) })
  try {
    // WHEN: a visitor opens the showroom while its forecast is held, then released
    source.hold()
    const before = source.arrivals()
    const pending = visitor.request.get('/showroom')
    await expect.poll(source.arrivals).toBe(before + 1)
    source.release()
    const first = await pending
    // THEN: her first answer holds the forecast and the products
    expect(first.status()).toBe(200)
    const html = await first.text()
    expect(html).toContain(FORECAST_ROWS[0].label)
    expect(html).toContain(PRODUCTS[0])
    // ... and its entity tag, taken over the whole page, revalidates it
    const etag = first.headers()['etag']
    expect(etag, 'the visitor page carries an entity tag').toBeDefined()
    const again = await visitor.request.get('/showroom', { headers: { 'If-None-Match': etag! } })
    expect(again.status()).toBe(304)
  } finally {
    await visitor.close()
  }
}

/** APP-PAGES-STREAMING-009 (a guard) */
async function expectEverySectionWithoutJavaScript(
  page: Page,
  browser: Browser,
  source: HeldSource
): Promise<void> {
  const reader = await browser.newContext({
    baseURL: originOf(page),
    javaScriptEnabled: false,
    storageState: await page.context().storageState(),
  })
  try {
    const noScript = await reader.newPage()
    await whileForecastHeld(noScript, source, '/review', {})
    // THEN: every section is drawn, by the browser alone
    await expect(noScript.getByTestId('forecast-section')).toContainText(FORECAST_ROWS[0].label)
    await expect(noScript.getByTestId('deals-section')).toContainText(DEALS[1].name)
    await expect(noScript.getByTestId('desk-footer')).toBeVisible()
    await expect(noScript.getByText(LOADING_REST)).toBeHidden()
  } finally {
    await reader.close()
  }
}

/** APP-PAGES-STREAMING-010 */
async function expectFirstPartNamesReaderAndMark(page: Page, source: HeldSource): Promise<void> {
  let stamps: { readonly reader: string | null; readonly mark: string | null } | undefined
  const response = await whileForecastHeld(page, source, '/review', {
    look: async () => {
      await expect(frameOf(page).heading).toBeVisible()
      // THEN: the region that has arrived already names its reader and session mark
      stamps = await page.evaluate(() => {
        const region = document.getElementById('main-content')
        return {
          reader: region?.getAttribute('data-sovrium-reader') ?? null,
          mark: region?.getAttribute('data-sovrium-mark') ?? null,
        }
      })
    },
  })
  expect(stamps?.reader, 'the reader is named in the first part').toMatch(/^[\w-]{8,}$/)
  expect(stamps?.reader).not.toBe('anonymous')
  expect(stamps?.mark, 'the session mark is named in the first part').toMatch(/^[\w-]{8,}$/)
  // ... and the answer may be kept by no shared cache
  const cacheControl = response?.headers()['cache-control'] ?? ''
  expect(cacheControl).toContain('private')
  expect(cacheControl).not.toContain('public')
}

/** APP-PAGES-STREAMING-011 */
async function expectHeadReadsNoSection(page: Page, source: HeldSource): Promise<void> {
  await page.goto('/deals')
  source.release()
  const before = source.arrivals()
  // WHEN: the page is asked for with HEAD (an absolute address: the request
  // context resolves a relative one for get and post only)
  const head = await page.request.head(`${originOf(page)}/review`)
  // THEN: it answers the status and headers a GET would, with no body
  expect(head.status()).toBe(200)
  expect(head.headers()['content-type'] ?? '').toContain('text/html')
  expect(await head.body()).toHaveLength(0)
  // ... and no section was read
  expect(source.arrivals() - before, 'forecast reads for a HEAD request').toBe(0)
}

/** APP-PAGES-STREAMING-012 */
async function expectLoadingLineWhileSectionOnItsWay(
  page: Page,
  source: HeldSource
): Promise<void> {
  const line = page.getByText(LOADING_REST)
  await whileForecastHeld(page, source, '/review', {
    look: async () => {
      // THEN: one line says the rest is loading
      await expect(line, 'the loading line while the forecast is held').toBeVisible()
      await expect(line).toHaveCount(1)
      // ... in no live region, so nothing is announced
      const announced = await line.evaluate(
        (element) => element.closest('[aria-live],[role="status"],[role="alert"]') !== null
      )
      expect(announced, 'the loading line is inside a live region').toBe(false)
    },
  })
  // AND: once the page is complete, the line is gone
  await expect(frameOf(page).footer).toBeVisible()
  await expect(line).toBeHidden()
}

/** APP-PAGES-STREAMING-013 */
async function expectComponentRecordDecidesStatusForGetAndHead(
  page: Page,
  source: HeldSource
): Promise<void> {
  await page.goto('/deals')
  const origin = originOf(page)
  // GIVEN: the forecast answers at once, so nothing here waits on it
  source.release()

  // WHEN: Léa asks for the sheet of a deal that exists, with GET then HEAD
  const found = await page.request.get('/deal-sheets/1')
  const foundHead = await page.request.head(`${origin}/deal-sheets/1`)
  // THEN (control): both answer 200, and the GET drew the deal
  expect(found.status()).toBe(200)
  expect(await found.text()).toContain(DEALS[0].name)
  expect(foundHead.status()).toBe(200)

  // WHEN: she asks for the sheet of a deal that does not exist
  const before = source.arrivals()
  const missing = await page.request.get('/deal-sheets/999')
  const missingHead = await page.request.head(`${origin}/deal-sheets/999`)
  // THEN: GET and HEAD both answer 404
  expect(missing.status()).toBe(404)
  expect(missingHead.status(), 'HEAD of a page whose GET answers 404').toBe(404)
  expect(await missingHead.body()).toHaveLength(0)
  // ... and the forecast's source was never called for a page that is not drawn
  expect(source.arrivals() - before, 'forecast reads for a sheet that is not drawn').toBe(0)
}

/** APP-PAGES-STREAMING-014 */
async function expectFigureOnSlowSourceDoesNotHoldFirstPart(
  page: Page,
  source: HeldSource
): Promise<void> {
  const figure = page.getByTestId('forecast-figure')
  const heading = page.getByRole('heading', { level: 1, name: 'Forecast figures' })
  const reads = recordDataRequests(page)
  const figureReads = recordFigureRequests(page)
  const before = source.arrivals()
  await whileForecastHeld(page, source, '/forecast-figures', {
    // Below the 5 s at which the page's planned reads give up (DEC-1670 point 20):
    // a page seen later than that was held by the figure's read, not sent before it
    within: 3000,
    look: async () => {
      // THEN: the heading and the deals arrived while the figure's read is held
      await expect(heading, 'the heading arrived while the figure was held').toBeVisible()
      await expect(page.getByTestId('deals-section').getByText(DEALS[0].name)).toBeVisible()
      // ... the figure in its place, with no number yet
      await expect(figure.getByText('Forecast lines')).toBeVisible()
      await expect(figure).not.toContainText(String(FORECAST_ROWS.length))
    },
  })
  // AND: once the source answers, the figure shows its number
  await expect(figure).toContainText(String(FORECAST_ROWS.length))
  // ... from the one read the page made: the source was reached once
  expect(source.arrivals() - before, 'reads of the forecast source for one page view').toBe(1)
  // ... and the browser asked for nothing
  expect(describeRequests(reads), 'data requests of the whole visit').toEqual([])
  expect(describeRequests(figureReads), 'requests to the figure endpoint').toEqual([])
}

/** APP-PAGES-STREAMING-015 */
async function expectRemoteChangeShowsBeforeLateSection(
  page: Page,
  source: HeldSource
): Promise<void> {
  const figures = page.getByTestId('open-figures')
  await whileForecastHeld(page, source, '/review', {
    look: async () => {
      // GIVEN: the open figures are mounted while the forecast is held
      await expect(figures).toContainText('61,100')
      // WHEN: a deal is added from elsewhere (her session, no mutation id of this page)
      const created = await page.request.post('/api/tables/deals/records', {
        data: { fields: { name: 'Maison Petit shelving', value: 900 } },
      })
      expect(created.status()).toBe(201)
      // THEN: the figure follows it while the forecast is still on its way
      await expect(
        figures,
        'the open value followed the new deal while the forecast was held'
      ).toContainText('62,000', WHILE_HELD)
      await expect(frameOf(page).forecast).toHaveCount(0)
    },
  })
}

/** APP-PAGES-STREAMING-016 */
async function expectDrawsOfOneReaderAreBounded(page: Page, source: HeldSource): Promise<void> {
  source.hold()
  const before = source.arrivals()
  const complete = { count: 0 }
  /** One draw of the review page, read to its last byte. */
  const draw = async (): Promise<{ readonly status: number; readonly html: string }> => {
    const answer = await page.request.get('/review')
    const html = await answer.text()
    complete.count += 1
    return { status: answer.status(), html }
  }
  try {
    // WHEN: Léa asks for the review page ten times at once while its forecast is held
    const draws = Array.from({ length: 10 }, () => draw())

    // THEN: six of her draws are complete while the source is still held ...
    await expect
      .poll(() => complete.count, { message: 'draws complete while the source is held' })
      .toBe(6)
    // ... and the source was read four times, not ten
    expect(source.arrivals() - before).toBe(4)

    // WHEN: the source answers
    source.release()
    const pages = await Promise.all(draws)

    // THEN: every draw answered 200; four show the forecast, six say that section could not load
    expect(pages.map((each) => each.status)).toEqual(Array.from({ length: 10 }, () => 200))
    expect(pages.filter((each) => each.html.includes(FORECAST_ROWS[0].label))).toHaveLength(4)
    for (const each of pages.filter((one) => !one.html.includes(FORECAST_ROWS[0].label))) {
      expect(each.html).toContain('role="alert"')
      expect(each.html).toContain('Pipeline review')
    }
  } finally {
    source.release()
  }

  // AND: with none of her draws waiting any more, her next draw shows the forecast
  expect((await draw()).html).toContain(FORECAST_ROWS[0].label)
}

// ─── The regional board: more slow sections than a page starts at once (017) ─

/** The eight regions of the regional board, each read from its own slow source. */
const REGIONS = ['North', 'South', 'East', 'West', 'Coast', 'Valley', 'Islands', 'Capital'] as const

/**
 * The regional board: one page, eight sections, each a list drawn by the
 * server from its own automation, which reads its own source the test holds.
 */
const regionalBoardApp = (sources: readonly HeldSource[]) =>
  ({
    name: 'atelier-regional-board',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    automations: REGIONS.map((region, index) =>
      heldSourceAutomation(`${region.toLowerCase()}-read`, sources[index]?.url ?? '')
    ),
    pages: [
      {
        name: 'regions',
        path: '/regions',
        meta: meta('Regional board'),
        components: [
          { type: 'text' as const, element: 'h1' as const, content: 'Regional board' },
          ...REGIONS.map((region) => ({
            type: 'list' as const,
            props: { 'data-testid': `region-${region.toLowerCase()}` },
            dataSource: {
              system: {
                endpoint: `/api/automations/${region.toLowerCase()}-read/webhook`,
                rowsKey: 'rows',
              },
            },
            children: [{ type: 'text' as const, content: '$record.label' }],
          })),
        ],
      },
    ],
  }) as const

/** How many reads have reached the regional sources, all eight together. */
const arrivalsAt = (sources: readonly HeldSource[]): number =>
  sources.reduce((sum, source) => sum + source.arrivals(), 0)

/** APP-PAGES-STREAMING-017 */
const expectPageStartsAtMostSixReads = async (
  page: Page,
  sources: readonly HeldSource[]
): Promise<void> => {
  // GIVEN: every regional source holds its answer
  for (const source of sources) source.hold()

  // WHEN: Léa opens the regional board, and six of its reads are on their way
  const draw = page.request.get('/regions', { timeout: 60_000 })
  await expect
    .poll(() => arrivalsAt(sources), { message: 'the board never read its regions' })
    .toBeGreaterThanOrEqual(6)
  // One region answers
  const answered = sources.find((source) => source.arrivals() > 0)
  answered?.release()

  // THEN: one more read starts, never more: the board runs six at once
  await expect
    .poll(() => arrivalsAt(sources), {
      message: 'the board did not start exactly one read when one of six was answered',
    })
    .toBe(7)
  expect(arrivalsAt(sources), 'the board started every region at once').toBe(7)

  // AND: once every source answers, every region is drawn, in the page's order
  for (const source of sources) source.release()
  const html = await (await draw).text()
  const positions = REGIONS.map((region) =>
    html.indexOf(`data-testid="region-${region.toLowerCase()}"`)
  )
  expect(positions.every((position) => position > 0)).toBe(true)
  expect([...positions].sort((a, b) => a - b)).toEqual(positions)
}

// ─── The national board: planned reads, sections and nested lists (018) ─────

/** The overseas territories, drawn as four lists nested in one section. */
const TERRITORIES = ['Reunion', 'Guadeloupe', 'Martinique', 'Guyane'] as const

/** The mainland regions, each a section of its own. */
const MAINLAND = ['North', 'South', 'East', 'West', 'Coast', 'Valley', 'Capital'] as const

const heldList = (slug: string) => ({
  type: 'list' as const,
  props: { 'data-testid': `board-${slug}` },
  dataSource: {
    system: { endpoint: `/api/automations/${slug}-read/webhook`, rowsKey: 'rows' },
  },
  children: [{ type: 'text' as const, content: '$record.label' }],
})

/**
 * The national board: the deals list (a planned read of a table), then the
 * overseas section, one component holding four lists each read from its own
 * slow source, then seven mainland sections, each read from its own slow source.
 * Eleven slow reads in all, four of them nested inside one component.
 */
const nationalBoardApp = (overseas: readonly HeldSource[], mainland: readonly HeldSource[]) =>
  ({
    name: 'atelier-national-board',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      {
        id: 1,
        name: 'deals',
        fields: [
          { id: 1, name: 'name', type: 'single-line-text' as const },
          { id: 2, name: 'value', type: 'decimal' as const },
        ],
        permissions: { read: 'authenticated' as const },
      },
    ],
    automations: [
      ...TERRITORIES.map((name, index) =>
        heldSourceAutomation(`${name.toLowerCase()}-read`, overseas[index]?.url ?? '')
      ),
      ...MAINLAND.map((name, index) =>
        heldSourceAutomation(`${name.toLowerCase()}-read`, mainland[index]?.url ?? '')
      ),
    ],
    pages: [
      {
        name: 'national',
        path: '/national',
        meta: meta('National board'),
        components: [
          { type: 'text' as const, element: 'h1' as const, content: 'National board' },
          dealsSection,
          {
            type: 'container' as const,
            element: 'section' as const,
            props: { 'data-testid': 'board-overseas' },
            children: [
              { type: 'text' as const, element: 'h2' as const, content: 'Overseas' },
              ...TERRITORIES.map((name) => heldList(name.toLowerCase())),
            ],
          },
          ...MAINLAND.map((name) => heldList(name.toLowerCase())),
        ],
      },
    ],
  }) as const

/** APP-PAGES-STREAMING-018 */
const expectPageWidthBoundsNestedReads = async (
  page: Page,
  executeQuery: ExecuteQueryFn,
  sources: readonly HeldSource[]
): Promise<void> => {
  await executeQuery(
    `INSERT INTO deals (name, value) VALUES ${DEALS.map((deal) => `('${deal.name}', ${String(deal.value)})`).join(', ')}`
  )
  // GIVEN: every slow source of the board holds its answer
  for (const source of sources) source.hold()

  // WHEN: Léa opens the national board, and six of its slow reads are on their way
  const draw = page.request.get('/national', { timeout: 60_000 })
  await expect
    .poll(() => arrivalsAt(sources), { message: 'the board never read its slow sources' })
    .toBeGreaterThanOrEqual(6)
  // One of them answers
  sources.find((source) => source.arrivals() > 0)?.release()

  // THEN: one more read starts, never more: the page runs six reads at once in all,
  // the four nested in the overseas section counted with the sections beside it
  await expect
    .poll(() => arrivalsAt(sources), {
      message:
        'more than six reads were in flight at once: the lists nested in one section were not counted with the page',
    })
    .toBe(7)

  // AND: once every source answers, the deals, every territory and every region are drawn, in order
  for (const source of sources) source.release()
  const response = await draw
  expect(response.status()).toBe(200)
  const html = await response.text()
  expect(html).toContain(DEALS[0].name)
  const positions = [...TERRITORIES, ...MAINLAND].map((name) =>
    html.indexOf(`data-testid="board-${name.toLowerCase()}"`)
  )
  expect(positions.every((position) => position > 0)).toBe(true)
  expect([...positions].sort((a, b) => a - b)).toEqual(positions)
  for (const name of [...TERRITORIES, ...MAINLAND]) expect(html).toContain(`${name}: 9 open deals`)
}

// ─── Specs ──────────────────────────────────────────────────────────────────

test.describe('US-PAGES-DATA-LOADING-STREAMING-RENDER: A signed-in page arrives frame first, then each section as soon as its data is read', () => {
  let source: HeldSource

  test.beforeEach(async () => {
    source = await startHeldSource(FORECAST_ROWS)
  })

  test.afterEach(async () => {
    source.release()
    await source.close()
  })

  test(
    "APP-PAGES-STREAMING-001: while one section's read is still running, a signed-in reader already sees the page's frame, its heading and the sections above that section",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Léa, a member, on the sales desk whose review page holds a slow forecast
      await bootDesk({ startServerWithSchema, executeQuery, createAuthenticatedMember }, source)

      // WHEN: she opens the review page while the forecast's read is held
      // THEN: the frame, the heading and the sections above the forecast are already drawn
      await expectFrameBeforeHeldSection(page, source)
    }
  )

  test(
    'APP-PAGES-STREAMING-002: an island drawn above a section whose read is still running is mounted before that section arrives, and reads nothing the page carried, at most once joining a read the first part left out',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the review page, whose open figures are an island drawn above the forecast
      await bootDesk({ startServerWithSchema, executeQuery, createAuthenticatedMember }, source)

      // WHEN: Léa opens it while the forecast's read is held
      // THEN: the figures' island is mounted from the page's data, reading nothing it carried
      await expectIslandAboveMountsBeforeHeldSection(page, source)
    }
  )

  test(
    "APP-PAGES-STREAMING-003: a section that arrives late is drawn in its place, below the sections above it and above the footer, and neither moves the reader's scroll nor takes her focus",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the review page, its forecast below a tall introduction
      await bootDesk({ startServerWithSchema, executeQuery, createAuthenticatedMember }, source)

      // WHEN: Léa focuses a sidebar link and scrolls, then the forecast arrives
      // THEN: it lands between the introduction and the deals, and her focus and scroll stay
      await expectLateSectionInPlaceKeepingFocusAndScroll(page, source)
    }
  )

  test(
    'APP-PAGES-STREAMING-004: an island inside a section that arrives late mounts when its section arrives, from the data that section carries, and the visit reads nothing the page carried',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the review page, whose forecast section also draws the won value (an island)
      await bootDesk({ startServerWithSchema, executeQuery, createAuthenticatedMember }, source)

      // WHEN: Léa opens it, and the forecast arrives after the rest of the frame
      // THEN: the won value's island mounts once its section has arrived, with no read
      await expectIslandInLateSectionMountsOnArrival(page, source)
    }
  )

  test(
    'APP-PAGES-STREAMING-005: a section whose read fails after the page has started arriving shows its own error with Retry while the page answers 200 and keeps everything else',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the review page, its forecast source about to drop the connection
      await bootDesk({ startServerWithSchema, executeQuery, createAuthenticatedMember }, source)

      // WHEN: Léa opens it and, once the page has started arriving, the forecast's read fails
      // THEN: the page answered 200, the forecast shows its error with Retry, the rest is drawn
      await expectSectionFailureAfterFirstByte(page, source)
    }
  )

  test(
    "APP-PAGES-STREAMING-006: a page whose own record read fails answers 503 and a page whose record is missing answers 404, without calling any of their sections' sources",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: two ledger pages drawing the forecast, one whose record read fails, one whose record is missing
      await bootDesk({ startServerWithSchema, executeQuery, createAuthenticatedMember }, source)

      // WHEN: Léa opens each
      // THEN: 503 and 404, and the forecast's source was never called
      await expectStatusDecidedBeforeAnySection(page, source)
    }
  )

  test(
    'APP-PAGES-STREAMING-007: a page streamed in parts holds as many executable inline scripts as the same page sent whole: streaming adds none',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the review page
      await bootDesk({ startServerWithSchema, executeQuery, createAuthenticatedMember }, source)

      // WHEN: Léa gets it once with the forecast held then released, once with it answering at once
      // THEN: both hold the same number of executable inline scripts
      await expectNoInlineScriptAdded(page, source)
    }
  )

  test(
    "APP-PAGES-STREAMING-008: a visitor's page is sent whole: its slow section is in the first answer, and the page's entity tag revalidates it with 304",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, browser, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the showroom, open to visitors, drawing the forecast
      await bootDesk({ startServerWithSchema, executeQuery, createAuthenticatedMember }, source)
      await page.goto('/deals')

      // WHEN: a visitor opens it while the forecast is held, then released
      // THEN: her answer is the whole page, and its entity tag revalidates with 304
      await expectVisitorPageWhole(page, browser, source)
    }
  )

  test(
    'APP-PAGES-STREAMING-009: a signed-in reader without JavaScript gets every section of a page whose section arrives late',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, browser, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Léa, signed in, in a browser that runs no JavaScript
      await bootDesk({ startServerWithSchema, executeQuery, createAuthenticatedMember }, source)
      await page.goto('/deals')

      // WHEN: she opens the review page and its forecast arrives late
      // THEN: every section is drawn, and no loading line is left
      await expectEverySectionWithoutJavaScript(page, browser, source)
    }
  )

  test(
    "APP-PAGES-STREAMING-010: the first part of a signed-in reader's page already names its reader and session mark, and the page is never shareable",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Léa, signed in
      await bootDesk({ startServerWithSchema, executeQuery, createAuthenticatedMember }, source)

      // WHEN: she opens the review page while the forecast is held
      // THEN: the region already received names her reader and session mark, and the answer is private
      await expectFirstPartNamesReaderAndMark(page, source)
    }
  )

  test(
    "APP-PAGES-STREAMING-011: a HEAD request answers the page's status and headers without reading any of its sections",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the review page
      await bootDesk({ startServerWithSchema, executeQuery, createAuthenticatedMember }, source)

      // WHEN: it is asked for with HEAD
      // THEN: status and headers, no body, and the forecast's source was never called
      await expectHeadReadsNoSection(page, source)
    }
  )

  test(
    'APP-PAGES-STREAMING-012: while a section is on its way, a line says the rest of the page is loading, without announcing it, and it is gone once the page is complete',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the review page
      await bootDesk({ startServerWithSchema, executeQuery, createAuthenticatedMember }, source)

      // WHEN: Léa opens it while the forecast is held, then it arrives
      // THEN: a loading line shows meanwhile, in no live region, and is gone at the end
      await expectLoadingLineWhileSectionOnItsWay(page, source)
    }
  )

  test(
    "APP-PAGES-STREAMING-013: a page whose record is bound by one of its components answers a HEAD request with the status its GET answers, 404 for a missing record, without calling any late section's source",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a deal's sheet, whose deal is bound by a component beside the forecast section
      await bootDesk({ startServerWithSchema, executeQuery, createAuthenticatedMember }, source)

      // WHEN: Léa asks for an existing deal's sheet and a missing one, with GET and with HEAD
      // THEN: each HEAD answers what its GET answers, and a missing sheet reads no forecast
      await expectComponentRecordDecidesStatusForGetAndHead(page, source)
    }
  )

  test.fixme(
    'APP-PAGES-STREAMING-014: a figure reading a slow source does not hold the page: the frame and the other sections arrive first, the figure fills in when its read answers, and the source is read once',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: a page whose figure reads the forecast source, above the deals list
      await bootDesk({ startServerWithSchema, executeQuery, createAuthenticatedMember }, source)

      // WHEN: Léa opens it while the source is held, then it answers
      // THEN: the page arrived first, the figure filled in after, from one read and no request
      await expectFigureOnSlowSourceDoesNotHoldFirstPart(page, source)
    }
  )

  test.fixme(
    "APP-PAGES-STREAMING-015: while a late section is still on its way, another person's change already shows in the part of the page that has arrived",
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the review page, its open figures above the held forecast
      await bootDesk({ startServerWithSchema, executeQuery, createAuthenticatedMember }, source)

      // WHEN: a deal is added from elsewhere while the forecast is held
      // THEN: the open value follows it before the forecast arrives
      await expectRemoteChangeShowsBeforeLateSection(page, source)
    }
  )

  // Pending: a reader's draws of one page share a small number of reads of each
  // slow source; past it a draw is answered at once (DEC-1672 amendment 2).
  test.fixme(
    'APP-PAGES-STREAMING-016: a reader with four draws of a page already waiting on its slow source gets every further draw answered at once, 200 with that section saying it could not load, and the source is read four times, not once per draw',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the review page, its forecast read from a source the test holds
      await bootDesk({ startServerWithSchema, executeQuery, createAuthenticatedMember }, source)

      // WHEN: Léa asks for the page ten times at once
      // THEN: four draws read the source; the six others answer at once without reading it
      await expectDrawsOfOneReaderAreBounded(page, source)
    }
  )

  // DEC-1775 point 2: a page starts at most six reads at once, its sections' included.
  test(
    'APP-PAGES-STREAMING-017: a page of eight sections, each read from a slow source, starts six of their reads at once and the next one only when one is answered, and still draws every section in its place',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: Léa, a member, and the regional board, each region read from a source the test holds
      const sources = await Promise.all(
        REGIONS.map((region) => startHeldSource([{ label: `${region} region: 12 open deals` }]))
      )
      try {
        await startServerWithSchema(regionalBoardApp(sources))
        await createAuthenticatedMember(MEMBER)

        // WHEN: she opens the board, six reads are on their way, and one region answers
        // THEN: exactly one more read starts, and every region is drawn in order
        await expectPageStartsAtMostSixReads(page, sources)
      } finally {
        for (const source of sources) {
          source.release()
          await source.close()
        }
      }
    }
  )

  // DEC-1775 point 2, amendment A1: one width per page, counted at the reads themselves,
  // so lists nested in one component count with the sections and planned reads beside it.
  test(
    'APP-PAGES-STREAMING-018: a page with a planned read, a section holding four lists and seven more sections, each list read from a slow source, never has more than six of those reads in flight at once, and still draws every list in its place',
    { tag: ['@spec', '@domain:pages'] },
    async ({ page, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: Léa, a member, and the national board, each of its eleven lists read from a source the test holds
      const overseas = await Promise.all(
        TERRITORIES.map((name) => startHeldSource([{ label: `${name}: 9 open deals` }]))
      )
      const mainland = await Promise.all(
        MAINLAND.map((name) => startHeldSource([{ label: `${name}: 9 open deals` }]))
      )
      const sources = [...overseas, ...mainland]
      try {
        await startServerWithSchema(nationalBoardApp(overseas, mainland))
        await createAuthenticatedMember(MEMBER)

        // WHEN: she opens the board, six reads are on their way, and one answers
        // THEN: exactly one more read starts, and every list is drawn in order
        await expectPageWidthBoundsNestedReads(page, executeQuery, sources)
      } finally {
        for (const source of sources) {
          source.release()
          await source.close()
        }
      }
    }
  )

  // 014 to 016 are not implemented, so they are not steps of this regression.
  test(
    'APP-PAGES-STREAMING-REGRESSION: a sales review page arrives frame first and section by section, for its reader only, with every section in its place',
    { tag: ['@regression', '@domain:pages'] },
    async ({ page, browser, startServerWithSchema, executeQuery, createAuthenticatedMember }) => {
      // One boot serves every step
      await bootDesk({ startServerWithSchema, executeQuery, createAuthenticatedMember }, source)

      await test.step('APP-PAGES-STREAMING-001: the frame arrives before the held section', async () => {
        await expectFrameBeforeHeldSection(page, source)
      })

      await test.step('APP-PAGES-STREAMING-002: an island above mounts before the held section', async () => {
        await expectIslandAboveMountsBeforeHeldSection(page, source)
      })

      await test.step('APP-PAGES-STREAMING-003: a late section lands in place, focus and scroll kept', async () => {
        await expectLateSectionInPlaceKeepingFocusAndScroll(page, source)
      })

      await test.step('APP-PAGES-STREAMING-004: an island in a late section mounts on arrival', async () => {
        await expectIslandInLateSectionMountsOnArrival(page, source)
      })

      await test.step('APP-PAGES-STREAMING-005: a section failing late shows its own error', async () => {
        await expectSectionFailureAfterFirstByte(page, source)
      })

      await test.step('APP-PAGES-STREAMING-006: 503 and 404 are decided before any section', async () => {
        await expectStatusDecidedBeforeAnySection(page, source)
      })

      await test.step('APP-PAGES-STREAMING-007: streaming adds no inline script', async () => {
        await expectNoInlineScriptAdded(page, source)
      })

      await test.step('APP-PAGES-STREAMING-008: a visitor gets the whole page', async () => {
        await expectVisitorPageWhole(page, browser, source)
      })

      await test.step('APP-PAGES-STREAMING-009: without JavaScript, every section is drawn', async () => {
        await expectEverySectionWithoutJavaScript(page, browser, source)
      })

      await test.step('APP-PAGES-STREAMING-010: the first part names its reader and mark', async () => {
        await expectFirstPartNamesReaderAndMark(page, source)
      })

      await test.step('APP-PAGES-STREAMING-011: HEAD reads no section', async () => {
        await expectHeadReadsNoSection(page, source)
      })

      await test.step('APP-PAGES-STREAMING-012: a loading line while a section is on its way', async () => {
        await expectLoadingLineWhileSectionOnItsWay(page, source)
      })

      // Last: it lets the forecast answer at once for the rest of the boot
      await test.step('APP-PAGES-STREAMING-013: HEAD answers what GET answers for a record a component binds', async () => {
        await expectComponentRecordDecidesStatusForGetAndHead(page, source)
      })

      // Reboot: the regional board, each of its eight regions read from a source the test holds
      await test.step('APP-PAGES-STREAMING-017: a page starts six reads at once, the next when one is answered', async () => {
        const sources = await Promise.all(
          REGIONS.map((region) => startHeldSource([{ label: `${region} region: 12 open deals` }]))
        )
        try {
          await startServerWithSchema(regionalBoardApp(sources), { freshDatabase: true })
          await createAuthenticatedMember(MEMBER)
          await expectPageStartsAtMostSixReads(page, sources)
        } finally {
          for (const each of sources) {
            each.release()
            await each.close()
          }
        }
      })

      // Reboot: the national board, its four nested lists counted with its seven sections
      await test.step("APP-PAGES-STREAMING-018: lists nested in one section share the page's six reads", async () => {
        const overseas = await Promise.all(
          TERRITORIES.map((name) => startHeldSource([{ label: `${name}: 9 open deals` }]))
        )
        const mainland = await Promise.all(
          MAINLAND.map((name) => startHeldSource([{ label: `${name}: 9 open deals` }]))
        )
        const sources = [...overseas, ...mainland]
        try {
          await startServerWithSchema(nationalBoardApp(overseas, mainland), {
            freshDatabase: true,
          })
          await createAuthenticatedMember(MEMBER)
          await expectPageWidthBoundsNestedReads(page, executeQuery, sources)
        } finally {
          for (const each of sources) {
            each.release()
            await each.close()
          }
        }
      })
    }
  )
})
