/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request as playwrightRequest } from '@playwright/test'
import { test, expect } from '@/specs/fixtures'
import { spendWriteBudget, WRITE_BUDGET_ENV } from '@/specs/fixtures/write-budget'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for Rate Limiting - Table API Endpoints
 *
 * Test Organization:
 * 1. @spec tests - One per acceptance criterion - Exhaustive coverage
 * 2. @regression tests - the workflow on one server, and what needs servers of its own
 *
 * Tests rate limiting behavior on table-related API endpoints to prevent
 * API abuse, resource exhaustion, and denial-of-service attacks.
 *
 * Who a request is counted against, and its budget per window:
 * - a visitor who is not signed in, by IP address: 100 reads of the tables
 *   list and 100 reads of records (API-TABLES-RATE-001, -002, -007);
 * - a signed-in person, by their user: `RATE_LIMIT_READS` reads (600 by
 *   default), a ceiling no person reaches through a page — it slows a stolen
 *   session scraping a base (-006, -013, -014);
 * - an API key, by the key: 300 requests, reads and writes together (-015);
 * - every caller: `RATE_LIMIT_WRITES` writes (120 by default), shared by
 *   POST, PATCH, PUT and DELETE, a batch request counting as one (-003, -010,
 *   -012).
 *
 * The window is `RATE_LIMIT_WINDOW_SECONDS` (60 s in production). Playwright's
 * clock does not control server-side time, so specs boot with a short window
 * (`rateLimitWindowSeconds`) and lower a budget through the server's
 * environment (`env: { RATE_LIMIT_READS | RATE_LIMIT_WRITES }`) rather than
 * spending hundreds of requests.
 *
 * Each test runs in an isolated environment with its own server process and
 * database, so rate limiting in one test does not affect other tests.
 */

/**
 * The anonymous read budget per address and window — a fixed size, unlike the
 * signed-in ceiling.
 */
const ANONYMOUS_READS = 100

/**
 * The signed-in read ceiling the specs that spend it boot with: low enough to
 * spend quickly, and set explicitly because the default (600) is no figure a
 * spec should spend.
 */
const SIGNED_IN_READS = 100
const SIGNED_IN_READS_ENV = { RATE_LIMIT_READS: String(SIGNED_IN_READS) } as const

/**
 * The window of a spec that spends a whole budget and then needs it still spent:
 * the production 60 s. Such a spec's timeout is the window itself, so a slow
 * machine fails it by timing out, never by the budget renewing mid-spend.
 */
const SPENDING_WINDOW_SECONDS = 60

/**
 * The public catalog of API-TABLES-RATE-001, -002, -004, -005, -007 and -008:
 * a table anyone may read, so a visitor who is not signed in reaches its
 * endpoints at all.
 */
const PUBLIC_CATALOG_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'products',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
      permissions: { read: 'all' as const },
    },
  ],
} as const

/**
 * The stock room of API-TABLES-RATE-003, -010, -012 to -015: members create,
 * update and delete items, and may hold API keys.
 */
const STOCK_ROOM_APP = {
  name: 'stock-room',
  auth: { strategies: [{ type: 'emailAndPassword' as const }], apiKeys: true },
  tables: [
    {
      id: 1,
      name: 'items',
      fields: [{ id: 1, name: 'label', type: 'single-line-text' as const, required: true }],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin', 'member'],
      },
    },
  ],
} as const

/** Origin of the server this test booted, for cookie-free request contexts. */
const serverOrigin = (): string => {
  const serverUrl = (test.info() as unknown as { _serverUrl?: string })._serverUrl
  if (!serverUrl) throw new Error('no server URL — call startServerWithSchema first')
  return new URL(serverUrl).origin
}

/** A visitor who is not signed in: a request context with its own empty cookie jar. */
const anonymousVisitor = (): Promise<APIRequestContext> =>
  playwrightRequest.newContext({ baseURL: serverOrigin() })

/**
 * A script holding an API key: a request context with no cookie at all, so the
 * key is its only credential.
 */
const apiKeyClient = (key: string): Promise<APIRequestContext> =>
  playwrightRequest.newContext({ baseURL: serverOrigin(), extraHTTPHeaders: { 'x-api-key': key } })

/** Spend a caller's whole record-read budget: `budget` reads of the first table. */
const spendReadBudget = async (caller: APIRequestContext, budget: number): Promise<void> => {
  for (let i = 0; i < budget; i++) {
    await caller.get('/api/tables/1/records')
  }
}

/**
 * The sales dashboard of API-TABLES-RATE-009, -017 and -018: a KPI, a list and
 * a table over the `deals` table. The server answers the KPI's and the table's
 * first reads in the page's data block; when that block is empty (its reader's
 * budget could not hold the page's reads), the KPI and the table read after
 * load through one batch (`POST /api/reads`) and the list sends its own `GET`.
 */
const SALES_DASHBOARD_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'deals',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'amount', type: 'decimal' as const },
      ],
      permissions: { read: ['admin', 'member'] },
    },
  ],
  pages: [
    {
      name: 'home',
      path: '/',
      components: [
        {
          type: 'kpi' as const,
          label: 'Pipeline',
          dataSource: { table: 'deals' },
          kpiAggregate: { function: 'sum' as const, field: 'amount' },
        },
        {
          type: 'list' as const,
          props: { id: 'deal-list' },
          dataSource: { table: 'deals' },
          listDisplay: { itemTemplate: { title: '$record.name' } },
        },
        {
          type: 'table' as const,
          dataSource: { table: 'deals' },
          columns: [
            { field: 'name', label: 'Deal' },
            { field: 'amount', label: 'Amount' },
          ],
        },
      ],
    },
  ],
} as const

/**
 * Answer every record read the page makes with the records API's own 429 — the
 * response a widget gets once its caller's budget is spent — by either door: a
 * direct `GET` under `/api/tables/`, and a batch of reads (`POST /api/reads`),
 * which the read budget refuses whole. `retryAfterSeconds` is the wait the
 * refusal names (60 by default, longer than any of these specs, so nothing
 * re-asks on its own unless a spec says so). Returns the switch that lets
 * reads through again.
 */
/** The two doors a record read takes: a direct read of a table, and a batch of reads. */
const isRecordReadDoor = (url: URL): boolean =>
  url.pathname.startsWith('/api/tables/') || url.pathname === '/api/reads'

const rateLimitRecordReads = async (
  page: Page,
  { retryAfterSeconds = 60 }: { readonly retryAfterSeconds?: number } = {}
): Promise<() => Promise<void>> => {
  await page.route(isRecordReadDoor, async (route) => {
    const { pathname } = new URL(route.request().url())
    const method = route.request().method()
    if (pathname === '/api/reads' ? method !== 'POST' : method !== 'GET') return route.continue()
    return route.fulfill({
      status: 429,
      contentType: 'application/json',
      headers: { 'Retry-After': String(retryAfterSeconds) },
      body: JSON.stringify({
        success: false,
        message: 'Too many requests, please try again later',
        code: 'RATE_LIMITED',
      }),
    })
  })
  return () => page.unroute(isRecordReadDoor)
}

const PAGE_DATA_BLOCK = /(<script\b[^>]*\bid="sovrium-page-data"[^>]*>)[\s\S]*?(<\/script>)/

/**
 * Serve the document at `path` with an empty data block (`{"answers":{}}`),
 * exactly what the server sends when its reader's budget cannot hold the
 * page's planned reads: the page answers 200, and every island whose read was
 * planned reads after load, the KPI and the table together in one batch.
 */
const serveWithRefusedPageReads = async (page: Page, path: string): Promise<void> => {
  await page.route(
    (url) => url.pathname === path,
    async (route) => {
      if (route.request().resourceType() !== 'document') return route.continue()
      const response = await route.fetch()
      const html = await response.text()
      if (!PAGE_DATA_BLOCK.test(html)) {
        throw new Error(`the page at ${path} carries no data block to empty`)
      }
      return route.fulfill({
        response,
        body: html.replace(PAGE_DATA_BLOCK, '$1{"answers":{}}$2'),
      })
    }
  )
}

/** The batches of reads (`POST /api/reads`) a page sends, each as the paths of the reads it carries. */
const recordBatches = (page: Page): { readonly batches: string[][] } => {
  const batches: string[][] = []
  page.on('request', (request) => {
    if (request.method() !== 'POST' || new URL(request.url()).pathname !== '/api/reads') return
    const body = request.postDataJSON() as { readonly reads?: readonly { path: string }[] } | null
    batches.push((body?.reads ?? []).map((read) => read.path))
  })
  return { batches }
}

/** The direct `GET`s of a table's figures (`/api/tables/<t>/aggregate`) a page sends. */
const recordAggregateGets = (page: Page): { readonly gets: string[] } => {
  const gets: string[] = []
  page.on('request', (request) => {
    const { pathname } = new URL(request.url())
    if (request.method() === 'GET' && /^\/api\/tables\/[^/]+\/aggregate$/.test(pathname)) {
      gets.push(pathname)
    }
  })
  return { gets }
}

/** The shape every refusal of the records API takes. */
const expectTooManyRequests = async (
  response: Awaited<ReturnType<APIRequestContext['get']>>
): Promise<void> => {
  expect(response.status()).toBe(429)
  expect(Number(response.headers()['retry-after'])).toBeGreaterThan(0)
  const data = (await response.json()) as { message?: string }
  expect(data.message).toContain('Too many requests')
}

test.describe('US-TABLES-RATE-LIMITING: Rate Limiting - Table API Endpoints', () => {
  // ============================================================================
  // @spec tests - EXHAUSTIVE coverage (one test per acceptance criterion)
  // ============================================================================

  test(
    'API-TABLES-RATE-001: should return 429 to a visitor who is not signed in after 100 reads of the tables list',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A public products catalog and a visitor who is not signed in
      await startServerWithSchema(PUBLIC_CATALOG_APP)
      const visitor = await anonymousVisitor()

      try {
        // WHEN: The visitor asks for the tables list as many times as the
        // anonymous read budget allows. The list is never public, so each is
        // answered 401 — and counted all the same, since the limit runs before
        // any authorisation: a scanner without an account is slowed too
        for (let i = 0; i < ANONYMOUS_READS; i++) {
          await visitor.get('/api/tables')
        }

        // THEN: The next list is refused with 429 Too Many Requests
        const response = await visitor.get('/api/tables')

        expect(response.status()).toBe(429)

        const data = await response.json()
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
        expect(data.message).toContain('Too many requests')
      } finally {
        await visitor.dispose()
      }
    }
  )

  test(
    'API-TABLES-RATE-002: should return 429 to a visitor who is not signed in after 100 record reads',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A public products catalog and a visitor who is not signed in
      await startServerWithSchema(PUBLIC_CATALOG_APP)
      const visitor = await anonymousVisitor()

      try {
        // WHEN: The visitor reads the products as many times as the anonymous
        // read budget allows
        await spendReadBudget(visitor, ANONYMOUS_READS)

        // THEN: The next read is refused with 429 Too Many Requests
        const response = await visitor.get('/api/tables/1/records')

        expect(response.status()).toBe(429)

        const data = await response.json()
        expect(data).toHaveProperty('success')
        expect(data).toHaveProperty('message')
        expect(data).toHaveProperty('code')
        expect(data.message).toContain('Too many requests')
      } finally {
        await visitor.dispose()
      }
    }
  )

  test(
    'API-TABLES-RATE-003: should return 429 once a caller has spent the write budget set by RATE_LIMIT_WRITES',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: The stock room, booted with a write budget of 20 a window, and
      // Léa signed in
      await startServerWithSchema(STOCK_ROOM_APP, {
        rateLimitWindowSeconds: 60,
        env: { RATE_LIMIT_WRITES: '20' },
      })
      await createAuthenticatedMember({ email: 'lea.martin@stock.example', name: 'Léa Martin' })

      // WHEN: She creates twenty items, the whole budget
      const created: number[] = []
      for (let i = 0; i < 20; i++) {
        const response = await request.post('/api/tables/items/records', {
          data: { fields: { label: `Pine board ${i + 1}` } },
        })
        created.push(response.status())
      }

      // THEN: Every one of the twenty was stored
      expect(created.every((status) => status === 201)).toBe(true)

      // AND: The twenty-first write is refused, with the seconds to wait
      await expectTooManyRequests(
        await request.post('/api/tables/items/records', {
          data: { fields: { label: 'One more pine board' } },
        })
      )
    }
  )

  test(
    'API-TABLES-RATE-004: should reset a visitor read budget after the window expires',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // PERFORMANCE NOTE: This test waits for rate limit window to expire.
      // Production: 60 seconds (RATE_LIMIT_WINDOW_SECONDS not set)
      // Test environment: 10 seconds (set RATE_LIMIT_WINDOW_SECONDS=10)
      // Window must be longer than time to send 100 sequential requests (~5-15s on CI)
      test.slow()

      // GIVEN: A public products catalog with a 10-second window, and a
      // visitor who is not signed in
      // Use 10s window — 5s was too tight for CI where sequential requests can take >5s
      await startServerWithSchema(PUBLIC_CATALOG_APP, { rateLimitWindowSeconds: 10 })
      const visitor = await anonymousVisitor()

      try {
        // WHEN: The visitor spends the anonymous read budget of the products
        await spendReadBudget(visitor, ANONYMOUS_READS)

        // Verify rate limit is hit
        const blockedResponse = await visitor.get('/api/tables/1/records')
        expect(blockedResponse.status()).toBe(429)

        // THEN: Wait for window to expire (10 seconds configured + 1 second buffer)
        await new Promise((resolve) => setTimeout(resolve, 11_000))

        const response = await visitor.get('/api/tables/1/records')

        // Should succeed after rate limit window expires
        expect(response.status()).toBe(200)
      } finally {
        await visitor.dispose()
      }
    }
  )

  test(
    'API-TABLES-RATE-005: should include Retry-After header in 429 response',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A public products catalog and a visitor who is not signed in
      await startServerWithSchema(PUBLIC_CATALOG_APP)
      const visitor = await anonymousVisitor()

      try {
        // WHEN: The visitor exceeds the anonymous read budget of the tables list
        for (let i = 0; i < ANONYMOUS_READS; i++) {
          await visitor.get('/api/tables')
        }

        const response = await visitor.get('/api/tables')

        // THEN: Response includes Retry-After header with positive integer
        expect(response.status()).toBe(429)

        const retryAfter = response.headers()['retry-after']
        expect(retryAfter).toBeDefined()
        expect(parseInt(retryAfter!)).toBeGreaterThan(0)
      } finally {
        await visitor.dispose()
      }
    }
  )

  test(
    'API-TABLES-RATE-006: two signed-in users from the same IP address each get their own read budget',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, signUp, signIn }) => {
      test.setTimeout(SPENDING_WINDOW_SECONDS * 1000)

      // GIVEN: Two colleagues behind the same office proxy — one IP address —
      // a products table both may read, and a signed-in read ceiling of 100
      // set through RATE_LIMIT_READS so the spec can spend it
      await startServerWithSchema(
        {
          name: 'test-app',
          auth: { strategies: [{ type: 'emailAndPassword' }] },
          tables: [
            {
              id: 1,
              name: 'products',
              fields: [{ id: 1, name: 'name', type: 'single-line-text' }],
              permissions: { read: ['admin', 'member'] },
            },
          ],
        },
        { rateLimitWindowSeconds: SPENDING_WINDOW_SECONDS, env: SIGNED_IN_READS_ENV }
      )
      await signUp({ email: 'claire@example.com', password: 'TestPassword123!', name: 'Claire' })
      await signUp({ email: 'hugo@example.com', password: 'TestPassword123!', name: 'Hugo' })

      // WHEN: Claire spends her whole read budget
      await signIn({ email: 'claire@example.com', password: 'TestPassword123!' })
      await spendReadBudget(request, SIGNED_IN_READS)

      // THEN: Claire's next read is refused — the control that proves the
      // budget really is spent
      expect((await request.get('/api/tables/1/records')).status()).toBe(429)

      // WHEN: Hugo signs in from the same address and reads the same table
      await signIn({ email: 'hugo@example.com', password: 'TestPassword123!' })
      const response = await request.get('/api/tables/1/records')

      // THEN: Hugo is served — his budget is his own, not the address's
      expect(response.status()).toBe(200)
    }
  )

  test(
    'API-TABLES-RATE-007: visitors who are not signed in share one read budget per IP address',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: A public products catalog, and two visitors from the same
      // address, neither signed in
      await startServerWithSchema(PUBLIC_CATALOG_APP)
      const firstVisitor = await anonymousVisitor()
      const secondVisitor = await anonymousVisitor()

      try {
        // WHEN: The first visitor spends the address's whole read budget
        await spendReadBudget(firstVisitor, ANONYMOUS_READS)

        // THEN: The second visitor, from the same address, is refused too —
        // there is no account to tell them apart, so the address is the budget
        const response = await secondVisitor.get('/api/tables/1/records')
        expect(response.status()).toBe(429)
        expect(response.headers()['retry-after']).toBeDefined()
      } finally {
        await firstVisitor.dispose()
        await secondVisitor.dispose()
      }
    }
  )

  test(
    'API-TABLES-RATE-008: anonymous traffic that spends an IP address budget does not refuse a signed-in user from that address',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A public products catalog, a signed-in member, and a visitor who
      // is not signed in, all from the same address
      await startServerWithSchema(PUBLIC_CATALOG_APP)
      await createAuthenticatedUser({ email: 'claire@example.com', name: 'Claire' })
      const visitor = await anonymousVisitor()

      try {
        // WHEN: The visitor spends the address's whole read budget
        await spendReadBudget(visitor, ANONYMOUS_READS)

        // THEN: The visitor is refused — the control that proves the address's
        // budget really is spent
        expect((await visitor.get('/api/tables/1/records')).status()).toBe(429)

        // AND: The signed-in member reading from the same address is served
        const response = await request.get('/api/tables/1/records')
        expect(response.status()).toBe(200)
      } finally {
        await visitor.dispose()
      }
    }
  )

  test(
    'API-TABLES-RATE-009: a KPI, a list and a table whose record read is rate limited each show a visible rate-limited state with a retry, and retrying loads their data',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: A sales dashboard with a KPI, a list and a table over two deals,
      // served with an empty data block, as it is once the reader's budget cannot
      // hold the page's planned reads, so every widget reads after load; and every
      // record read answered 429 by either door (the list's GET, the batch the
      // KPI and the table share), with a Retry-After longer than this spec
      await startServerWithSchema(SALES_DASHBOARD_APP)
      await createAuthenticatedAdmin()
      await executeQuery(
        `INSERT INTO deals (name, amount) VALUES ('Dupont renewal', 1200), ('Martin audit', 800)`
      )
      await serveWithRefusedPageReads(page, '/')
      const letReadsThrough = await rateLimitRecordReads(page)

      // WHEN: The dashboard loads
      await page.goto('/')

      // THEN: Each widget says, in words and at once, that it was rate limited,
      // and offers a retry. A refused batch hands each of its reads the refusal,
      // so the KPI and the table do not sit on their loading state while the
      // batch silently waits, and no widget prints the raw response body or
      // sends the reader to refresh the page
      const widgets = [
        page.locator('[data-component-type="kpi"]'),
        page.locator('[data-component-type="list"]'),
        page.locator('[data-component-type="data-table"]'),
      ]
      for (const widget of widgets) {
        await expect(widget.getByText(/too many requests|rate limit/i)).toBeVisible({
          timeout: 4000,
        })
        await expect(widget).not.toContainText('RATE_LIMITED')
        await expect(widget.getByRole('button', { name: /retry/i })).toBeVisible()
      }
      await expect(page.locator('[data-kpi-state="loading"]')).toHaveCount(0)
      await expect(widgets[2]!.getByText('Loading records')).toHaveCount(0)

      // AND: The refusal is announced once for the page, not once per widget
      await expect(
        page.getByRole('alert').filter({ hasText: /too many requests|rate limit/i })
      ).toHaveCount(1)

      // WHEN: The budget is back and each widget's retry is pressed
      await letReadsThrough()
      for (const widget of widgets) {
        await widget.getByRole('button', { name: /retry/i }).click()
      }

      // THEN: Each widget shows the deals it could not read before
      await expect(widgets[0]!).toContainText(/2[\s,.\u00a0\u202f]?000/)
      await expect(widgets[1]!.getByText('Dupont renewal')).toBeVisible()
      await expect(widgets[2]!.getByText('Dupont renewal')).toBeVisible()
    }
  )

  test(
    'API-TABLES-RATE-010: an update and a delete of a record draw on the same write budget as a create, and are refused with Retry-After once it is spent',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: the stock room, booted with a write budget of 12 a window, two
      // items on its shelf, and Léa signed in
      await startServerWithSchema(STOCK_ROOM_APP, {
        rateLimitWindowSeconds: 60,
        env: { RATE_LIMIT_WRITES: '12' },
      })
      await executeQuery([
        "INSERT INTO items (id, label) VALUES (1, 'Oak shelf bracket')",
        "INSERT INTO items (id, label) VALUES (2, 'Brass hinge')",
      ])
      await createAuthenticatedMember({ email: 'lea.martin@stock.example', name: 'Léa Martin' })

      // WHEN: she spends the twelve writes on creates, updates and deletes alike:
      // four pine boards, six recounts of the hinge, and two of the boards
      // deleted again
      const statuses: number[] = []
      const boardIds: string[] = []
      for (let i = 0; i < 4; i++) {
        const created = await page.request.post('/api/tables/items/records', {
          data: { fields: { label: `Pine board ${i + 1}` } },
        })
        statuses.push(created.status())
        boardIds.push(String(((await created.json()) as { id: string | number }).id))
      }
      for (let i = 0; i < 6; i++) {
        const updated = await page.request.patch('/api/tables/items/records/2', {
          data: { fields: { label: `Brass hinge, recount ${i + 1}` } },
        })
        statuses.push(updated.status())
      }
      for (const id of boardIds.slice(0, 2)) {
        statuses.push((await page.request.delete(`/api/tables/items/records/${id}`)).status())
      }
      expect(statuses).toHaveLength(12)
      expect(statuses.every((status) => status !== 429)).toBe(true)

      // THEN: an update of the first item is refused, with the seconds to wait
      const update = await page.request.patch('/api/tables/items/records/1', {
        data: { fields: { label: 'Oak shelf bracket, large' } },
      })
      expect(update.status()).toBe(429)
      expect(Number(update.headers()['retry-after'])).toBeGreaterThan(0)

      // AND: a delete of it is refused the same way
      const removal = await page.request.delete('/api/tables/items/records/1')
      expect(removal.status()).toBe(429)
      expect(Number(removal.headers()['retry-after'])).toBeGreaterThan(0)

      // AND: the item is untouched, and reading is a budget of its own
      const read = await page.request.get('/api/tables/items/records/1')
      expect(read.status()).toBe(200)
      const item = (await read.json()) as { fields: { label: string } }
      expect(item.fields.label).toBe('Oak shelf bracket')
    }
  )

  test(
    'API-TABLES-RATE-011: a page form whose delete is refused for rate limit sends the browser back to a page of the site that says so, never to a raw API answer',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: a guest book whose entries carry a delete button that returns to
      // the list, and an entry to delete
      await startServerWithSchema(
        {
          name: 'guest-book',
          tables: [
            {
              id: 1,
              name: 'entries',
              fields: [{ id: 1, name: 'message', type: 'single-line-text', required: true }],
              permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
            },
          ],
          pages: [
            {
              name: 'entry',
              path: '/entries/:id',
              meta: { lang: 'en-GB', title: 'Entry', description: 'One entry' },
              components: [
                {
                  type: 'button',
                  props: { id: 'delete-entry-btn' },
                  action: {
                    type: 'crud',
                    operation: 'delete',
                    table: 'entries',
                    onSuccess: { navigate: '/entries' },
                  },
                  content: 'Delete entry',
                },
              ],
            },
            {
              name: 'entries',
              path: '/entries',
              meta: { lang: 'en-GB', title: 'Entries', description: 'All entries' },
              components: [{ type: 'text', element: 'h1', content: 'Guest book' }],
            },
          ],
        },
        { rateLimitWindowSeconds: 60, env: WRITE_BUDGET_ENV }
      )
      await executeQuery("INSERT INTO entries (id, message) VALUES (7, 'Lovely stay, thank you')")

      // AND: a visitor whose write budget is spent
      await spendWriteBudget(page.request, 'entries')

      // WHEN: her browser posts the entry's delete form natively, as a page
      // form does, asking to land on the list afterwards
      const posted = await page.request.post('/api/tables/entries/records/7/delete', {
        form: { _redirect: '/entries' },
        maxRedirects: 0,
      })

      // THEN: the answer sends her back to a page of the site — the entry or
      // the list — rather than answering with the refusal itself
      expect([302, 303]).toContain(posted.status())
      const location = posted.headers()['location'] ?? ''
      expect(new URL(location, serverOrigin()).pathname).toMatch(/^\/entries(\/7)?$/)

      // AND: that page says the requests were too many, never as raw JSON
      await page.goto(location)
      await expect(page.getByText(/too many requests/i)).toBeVisible()
      const body = (await page.locator('body').textContent()) ?? ''
      expect(body).not.toMatch(/"success"\s*:\s*false/)

      // AND: the entry is still there
      const kept = await executeQuery('SELECT deleted_at FROM entries WHERE id = 7')
      expect(kept.rows[0]?.deleted_at ?? null).toBeNull()
    }
  )

  test(
    'API-TABLES-RATE-012: a batch request counts as one write, whatever the number of records it carries',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, executeQuery }) => {
      // GIVEN: the stock room, booted with a write budget of 3 a window, and
      // Léa signed in
      await startServerWithSchema(STOCK_ROOM_APP, {
        rateLimitWindowSeconds: 60,
        env: { RATE_LIMIT_WRITES: '3' },
      })
      await createAuthenticatedMember({ email: 'lea.martin@stock.example', name: 'Léa Martin' })

      // WHEN: she stocks twenty-five items in one batch request
      const delivery = Array.from({ length: 25 }, (_, i) => ({ label: `Delivery crate ${i + 1}` }))
      const batch = await request.post('/api/tables/items/records/batch', {
        data: { records: delivery },
      })

      // THEN: the batch is stored whole
      expect(batch.status()).toBe(201)

      // AND: it cost one write of three — two more single creates are accepted
      for (const label of ['Oak shelf bracket', 'Brass hinge']) {
        const created = await request.post('/api/tables/items/records', {
          data: { fields: { label } },
        })
        expect(created.status()).toBe(201)
      }

      // AND: the fourth write is the one refused
      await expectTooManyRequests(
        await request.post('/api/tables/items/records', {
          data: { fields: { label: 'Copper rivet' } },
        })
      )
      const stocked = await executeQuery('SELECT count(*) AS n FROM items WHERE deleted_at IS NULL')
      expect(Number(stocked.rows[0]?.n)).toBe(27)
    }
  )

  test(
    'API-TABLES-RATE-013: a signed-in person reads well past the anonymous budget of 100 without being refused',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: the stock room with its default limits, and Léa signed in —
      // a person clicking around a data-dense console reads far more than 100
      // records a minute
      await startServerWithSchema(STOCK_ROOM_APP, { rateLimitWindowSeconds: 60 })
      await createAuthenticatedMember({ email: 'lea.martin@stock.example', name: 'Léa Martin' })

      // WHEN: she reads the items 150 times within one window
      const statuses: number[] = []
      for (let i = 0; i < 150; i++) {
        statuses.push((await request.get('/api/tables/items/records')).status())
      }

      // THEN: every read is served — the signed-in ceiling is far above what a
      // page spends
      expect(statuses.filter((status) => status === 429)).toEqual([])
      expect(statuses.every((status) => status === 200)).toBe(true)
    }
  )

  test(
    'API-TABLES-RATE-014: a signed-in person is refused once they reach the read ceiling set by RATE_LIMIT_READS, and may still write',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember }) => {
      // GIVEN: the stock room, booted with a signed-in read ceiling of 40 a
      // window, and Léa signed in
      await startServerWithSchema(STOCK_ROOM_APP, {
        rateLimitWindowSeconds: 60,
        env: { RATE_LIMIT_READS: '40' },
      })
      await createAuthenticatedMember({ email: 'lea.martin@stock.example', name: 'Léa Martin' })

      // WHEN: she reads the items forty times, the whole ceiling
      const statuses: number[] = []
      for (let i = 0; i < 40; i++) {
        statuses.push((await request.get('/api/tables/items/records')).status())
      }
      expect(statuses.every((status) => status === 200)).toBe(true)

      // THEN: her forty-first read is refused, with the seconds to wait
      await expectTooManyRequests(await request.get('/api/tables/items/records'))

      // AND: writing is a budget of its own — a create is still stored
      const created = await request.post('/api/tables/items/records', {
        data: { fields: { label: 'Walnut drawer pull' } },
      })
      expect(created.status()).toBe(201)
    }
  )

  test(
    'API-TABLES-RATE-015: each API key has its own budget of 300 requests a window, reads and writes together, apart from its owner and her other keys',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, createApiKey }) => {
      // GIVEN: the stock room, Léa signed in, and two API keys she holds — one
      // for the inventory sync, one for the reporting script
      await startServerWithSchema(STOCK_ROOM_APP, { rateLimitWindowSeconds: 60 })
      await createAuthenticatedMember({ email: 'lea.martin@stock.example', name: 'Léa Martin' })
      const syncKey = await createApiKey({ name: 'inventory-sync' })
      const reportKey = await createApiKey({ name: 'weekly-report' })
      const sync = await apiKeyClient(syncKey.key)
      const report = await apiKeyClient(reportKey.key)

      try {
        // WHEN: the inventory sync makes 300 requests in the window — 290 reads
        // and 10 creates, sent 25 at a time (about the pace of a busy script)
        const statuses: number[] = []
        for (let sent = 0; sent < 290; sent += 25) {
          const burst = Math.min(25, 290 - sent)
          const responses = await Promise.all(
            Array.from({ length: burst }, () => sync.get('/api/tables/items/records'))
          )
          statuses.push(...responses.map((r) => r.status()))
        }
        for (let i = 0; i < 10; i++) {
          const created = await sync.post('/api/tables/items/records', {
            data: { fields: { label: `Synced item ${i + 1}` } },
          })
          statuses.push(created.status())
        }
        expect(statuses).toHaveLength(300)
        expect(statuses.filter((status) => status === 429)).toEqual([])

        // THEN: its next request is refused — a write and a read alike, with
        // the seconds to wait
        await expectTooManyRequests(
          await sync.post('/api/tables/items/records', {
            data: { fields: { label: 'Synced item 11' } },
          })
        )
        await expectTooManyRequests(await sync.get('/api/tables/items/records'))

        // AND: her other key keeps its own budget
        expect((await report.get('/api/tables/items/records')).status()).toBe(200)

        // AND: so does Léa herself, reading from her browser session
        expect((await request.get('/api/tables/items/records')).status()).toBe(200)
      } finally {
        await sync.dispose()
        await report.dispose()
      }
    }
  )

  test(
    'API-TABLES-RATE-016: an API key sent beside a session cookie draws on the key budget of 300, not on the session budget',
    { tag: ['@spec', '@domain:tables'] },
    async ({ request, startServerWithSchema, createAuthenticatedMember, createApiKey }) => {
      test.setTimeout(SPENDING_WINDOW_SECONDS * 1000)

      // GIVEN: the stock room, Léa signed in with a read ceiling of 100 on her
      // session, and the key of her inventory sync, which a tool sends beside
      // her browser cookie
      await startServerWithSchema(STOCK_ROOM_APP, {
        rateLimitWindowSeconds: SPENDING_WINDOW_SECONDS,
        env: SIGNED_IN_READS_ENV,
      })
      await createAuthenticatedMember({ email: 'lea.martin@stock.example', name: 'Léa Martin' })
      const syncKey = await createApiKey({ name: 'inventory-sync' })
      const withKey = { headers: { 'x-api-key': syncKey.key } }

      // WHEN: the tool makes 300 reads carrying both, sent 25 at a time — three
      // times the session's budget
      const statuses: number[] = []
      for (let sent = 0; sent < 300; sent += 25) {
        const responses = await Promise.all(
          Array.from({ length: 25 }, () => request.get('/api/tables/items/records', withKey))
        )
        statuses.push(...responses.map((r) => r.status()))
      }

      // THEN: every one is served: they counted against the key's 300, not the session's 100
      expect(statuses).toHaveLength(300)
      expect(statuses.filter((status) => status !== 200)).toEqual([])

      // AND: the next one is refused, the key's budget now spent
      await expectTooManyRequests(await request.get('/api/tables/items/records', withKey))

      // AND: Léa's session, which none of them drew on, still reads
      expect((await request.get('/api/tables/items/records')).status()).toBe(200)
    }
  )

  test(
    "API-TABLES-RATE-017: a rate-limited KPI's Retry asks again through one batch of reads, never as its own GET, and reloads only that KPI",
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: The sales dashboard over two deals, served with an empty data
      // block (its reader's budget could not hold the page's reads), every
      // record read refused 429 by either door, and the KPI and the table
      // showing that they were rate limited
      await startServerWithSchema(SALES_DASHBOARD_APP)
      await createAuthenticatedAdmin()
      await executeQuery(
        `INSERT INTO deals (name, amount) VALUES ('Dupont renewal', 1200), ('Martin audit', 800)`
      )
      await serveWithRefusedPageReads(page, '/')
      const letReadsThrough = await rateLimitRecordReads(page)
      await page.goto('/')
      const kpi = page.locator('[data-component-type="kpi"]')
      const table = page.locator('[data-component-type="data-table"]')
      await expect(kpi.getByRole('button', { name: /retry/i })).toBeVisible({ timeout: 4000 })
      await expect(table.getByRole('button', { name: /retry/i })).toBeVisible()

      // WHEN: The budget is back and the reader presses the KPI's Retry
      await letReadsThrough()
      const { batches } = recordBatches(page)
      const { gets } = recordAggregateGets(page)
      await kpi.getByRole('button', { name: /retry/i }).click()

      // THEN: The KPI shows the pipeline it could not read before
      await expect(kpi).toContainText(/2[\s,.\u00a0\u202f]?000/)

      // AND: It asked again in one batch carrying its figure's read, and never
      // as a GET of the figure, which would spend the budget by another door
      expect(batches).toEqual([['/api/tables/deals/aggregate']])
      expect(gets).toEqual([])

      // AND: The table, whose Retry was not pressed, still says it was rate limited
      await expect(table.getByRole('button', { name: /retry/i })).toBeVisible()
      await expect(table.getByText('Dupont renewal')).toHaveCount(0)
    }
  )

  test(
    'API-TABLES-RATE-018: once the wait a refused batch names has passed, the page asks again on its own, once, through one batch, and the widgets show their data without a click',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, createAuthenticatedAdmin, executeQuery }) => {
      // GIVEN: The sales dashboard over two deals, served with an empty data
      // block, and every record read refused 429 with a wait of one second
      await startServerWithSchema(SALES_DASHBOARD_APP)
      await createAuthenticatedAdmin()
      await executeQuery(
        `INSERT INTO deals (name, amount) VALUES ('Dupont renewal', 1200), ('Martin audit', 800)`
      )
      await serveWithRefusedPageReads(page, '/')
      const letReadsThrough = await rateLimitRecordReads(page, { retryAfterSeconds: 1 })
      const { batches } = recordBatches(page)

      // WHEN: The dashboard loads, and its budget is back before the wait ends
      await page.goto('/')
      const kpi = page.locator('[data-component-type="kpi"]')
      const list = page.locator('[data-component-type="list"]')
      const table = page.locator('[data-component-type="data-table"]')

      // THEN: While it waits, each widget shows that it was rate limited, not
      // its loading state
      for (const widget of [kpi, list, table]) {
        await expect(widget.getByText(/too many requests|rate limit/i)).toBeVisible({
          timeout: 900,
        })
      }
      await letReadsThrough()

      // THEN: Without any click, each widget shows the deals once the wait has passed
      await expect(kpi).toContainText(/2[\s,.\u00a0\u202f]?000/, { timeout: 5000 })
      await expect(list.getByText('Dupont renewal')).toBeVisible()
      await expect(table.getByText('Dupont renewal')).toBeVisible()

      // AND: The page asked again once, in one batch carrying the KPI's and the
      // table's reads together, after the batch that was refused
      expect(batches).toHaveLength(2)
      expect([...batches[1]!].sort()).toEqual([
        '/api/tables/deals/aggregate',
        '/api/tables/deals/records',
      ])
    }
  )

  // ============================================================================
  // @regression test - OPTIMIZED integration (exactly ONE test)
  // ============================================================================

  test(
    'API-TABLES-RATE-REGRESSION: rate limiting protects table API endpoints from abuse',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      page,
      signUp,
      signIn,
      executeQuery,
      createAuthenticatedMember,
      createApiKey,
    }) => {
      test.setTimeout(180_000)

      // PERFORMANCE NOTE: This test waits for rate limit window to expire.
      // Production: 60 seconds (RATE_LIMIT_WINDOW_SECONDS not set)
      // Test environment: 10 seconds (set RATE_LIMIT_WINDOW_SECONDS=10)
      // Window must be longer than time to send 100 sequential requests (~5-15s on CI)
      // Runs in ~40 seconds with test config vs ~65 seconds with production config
      test.slow()

      // Setup: a public catalog with a 10s window — 5s was too tight for CI
      // where 100 sequential requests can take >5s — and a signed-in read
      // ceiling of 100 so the signed-in step can spend it
      await startServerWithSchema(PUBLIC_CATALOG_APP, {
        rateLimitWindowSeconds: 10,
        env: SIGNED_IN_READS_ENV,
      })
      const visitor = await anonymousVisitor()

      try {
        await test.step('API-TABLES-RATE-001: a visitor is refused after 100 reads of the tables list', async () => {
          for (let i = 0; i < ANONYMOUS_READS; i++) {
            await visitor.get('/api/tables')
          }
          const response = await visitor.get('/api/tables')
          expect(response.status()).toBe(429)
          const data = await response.json()
          expect(data.message).toContain('Too many requests')
        })

        await test.step('API-TABLES-RATE-005: Includes Retry-After header in 429 response', async () => {
          const response = await visitor.get('/api/tables')
          expect(response.status()).toBe(429)
          expect(parseInt(response.headers()['retry-after']!)).toBeGreaterThan(0)
        })

        await test.step('API-TABLES-RATE-002: a visitor is refused after 100 record reads', async () => {
          await spendReadBudget(visitor, ANONYMOUS_READS)
          const response = await visitor.get('/api/tables/1/records')
          expect(response.status()).toBe(429)
          const data = await response.json()
          expect(data.message).toContain('Too many requests')
        })

        await test.step('API-TABLES-RATE-004: the visitor budget resets after the window expires', async () => {
          // Wait for window to expire (10 seconds configured + 1 second buffer)
          await new Promise((resolve) => setTimeout(resolve, 11_000))
          expect((await visitor.get('/api/tables/1/records')).status()).toBe(200)
        })
      } finally {
        await visitor.dispose()
      }

      await test.step('API-TABLES-RATE-006: a signed-in user who spends their own budget is limited', async () => {
        // Note: In regression flow, we use a single user, which proves that user's
        // own budget is enforced. The @spec test signs a second user in from the
        // same address to prove the budgets are separate (REGRESSION-2).
        await createAuthenticatedUser()
        await spendReadBudget(request, SIGNED_IN_READS)
        expect((await request.get('/api/tables/1/records')).status()).toBe(429)
      })

      // ── Story: API-TABLES-RATE-REGRESSION-2 ──
      {
        const { firstVisitor, secondVisitor } =
          await test.step('API-TABLES-RATE-REGRESSION-2: colleagues behind one address keep their own budgets, and a rate-limited dashboard says so', async () => {
            await startServerWithSchema(
              {
                ...SALES_DASHBOARD_APP,
                tables: [
                  ...SALES_DASHBOARD_APP.tables,
                  ...PUBLIC_CATALOG_APP.tables.map((t) => ({ ...t, id: 2 })),
                ],
              },
              { freshDatabase: true, rateLimitWindowSeconds: 30, env: SIGNED_IN_READS_ENV }
            )
            await signUp({
              email: 'claire@example.com',
              password: 'TestPassword123!',
              name: 'Claire',
            })
            await signUp({ email: 'hugo@example.com', password: 'TestPassword123!', name: 'Hugo' })
            await executeQuery(
              `INSERT INTO deals (name, amount) VALUES ('Dupont renewal', 1200), ('Martin audit', 800)`
            )
            const firstVisitor = await anonymousVisitor()
            const secondVisitor = await anonymousVisitor()
            return { firstVisitor, secondVisitor }
          })

        try {
          await test.step('API-TABLES-RATE-007: visitors from one address share its budget', async () => {
            for (let i = 0; i < ANONYMOUS_READS; i++) {
              await firstVisitor.get('/api/tables/2/records')
            }
            expect((await secondVisitor.get('/api/tables/2/records')).status()).toBe(429)
          })

          await test.step('API-TABLES-RATE-008: a signed-in user from that address is still served', async () => {
            await signIn({ email: 'claire@example.com', password: 'TestPassword123!' })
            expect((await request.get('/api/tables/2/records')).status()).toBe(200)
          })

          await test.step('API-TABLES-RATE-006: a second signed-in user keeps a budget of their own', async () => {
            for (let i = 0; i < SIGNED_IN_READS; i++) {
              await request.get('/api/tables/2/records')
            }
            expect((await request.get('/api/tables/2/records')).status()).toBe(429)
            await signIn({ email: 'hugo@example.com', password: 'TestPassword123!' })
            expect((await request.get('/api/tables/2/records')).status()).toBe(200)
          })

          await test.step('API-TABLES-RATE-009: each widget of a refused dashboard says so at once, announced once, and its Retry loads its data', async () => {
            await serveWithRefusedPageReads(page, '/')
            const letReadsThrough = await rateLimitRecordReads(page)
            await page.goto('/')
            const widgets = [
              page.locator('[data-component-type="kpi"]'),
              page.locator('[data-component-type="list"]'),
              page.locator('[data-component-type="data-table"]'),
            ]
            for (const widget of widgets) {
              await expect(widget.getByText(/too many requests|rate limit/i)).toBeVisible({
                timeout: 4000,
              })
              await expect(widget).not.toContainText('RATE_LIMITED')
              await expect(widget.getByRole('button', { name: /retry/i })).toBeVisible()
            }
            await expect(page.locator('[data-kpi-state="loading"]')).toHaveCount(0)
            await expect(widgets[2]!.getByText('Loading records')).toHaveCount(0)
            await expect(
              page.getByRole('alert').filter({ hasText: /too many requests|rate limit/i })
            ).toHaveCount(1)
            await letReadsThrough()
            for (const widget of widgets) {
              await widget.getByRole('button', { name: /retry/i }).click()
            }
            await expect(widgets[0]!).toContainText(/2[\s,.\u00a0\u202f]?000/)
            await expect(widgets[1]!.getByText('Dupont renewal')).toBeVisible()
            await expect(widgets[2]!.getByText('Dupont renewal')).toBeVisible()
            await page.unrouteAll({ behavior: 'ignoreErrors' })
          })

          await test.step("API-TABLES-RATE-017: a rate-limited KPI's Retry asks again through one batch, never a GET", async () => {
            await serveWithRefusedPageReads(page, '/')
            const letReadsThrough = await rateLimitRecordReads(page)
            await page.goto('/')
            const kpi = page.locator('[data-component-type="kpi"]')
            const table = page.locator('[data-component-type="data-table"]')
            await expect(kpi.getByRole('button', { name: /retry/i })).toBeVisible({ timeout: 4000 })
            await expect(table.getByRole('button', { name: /retry/i })).toBeVisible()
            await letReadsThrough()
            const { batches } = recordBatches(page)
            const { gets } = recordAggregateGets(page)
            await kpi.getByRole('button', { name: /retry/i }).click()
            await expect(kpi).toContainText(/2[\s,.\u00a0\u202f]?000/)
            expect(batches).toEqual([['/api/tables/deals/aggregate']])
            expect(gets).toEqual([])
            await expect(table.getByRole('button', { name: /retry/i })).toBeVisible()
            await expect(table.getByText('Dupont renewal')).toHaveCount(0)
            await page.unrouteAll({ behavior: 'ignoreErrors' })
          })

          await test.step('API-TABLES-RATE-018: the page asks again on its own, once, through one batch, after the wait', async () => {
            await serveWithRefusedPageReads(page, '/')
            const letReadsThrough = await rateLimitRecordReads(page, { retryAfterSeconds: 1 })
            const { batches } = recordBatches(page)
            await page.goto('/')
            const kpi = page.locator('[data-component-type="kpi"]')
            const list = page.locator('[data-component-type="list"]')
            const table = page.locator('[data-component-type="data-table"]')
            for (const widget of [kpi, list, table]) {
              await expect(widget.getByText(/too many requests|rate limit/i)).toBeVisible({
                timeout: 900,
              })
            }
            await letReadsThrough()
            await expect(kpi).toContainText(/2[\s,.\u00a0\u202f]?000/, { timeout: 5000 })
            await expect(list.getByText('Dupont renewal')).toBeVisible()
            await expect(table.getByText('Dupont renewal')).toBeVisible()
            expect(batches).toHaveLength(2)
            expect([...batches[1]!].sort()).toEqual([
              '/api/tables/deals/aggregate',
              '/api/tables/deals/records',
            ])
            await page.unrouteAll({ behavior: 'ignoreErrors' })
          })
        } finally {
          await firstVisitor.dispose()
          await secondVisitor.dispose()
        }
      }

      // ── Story: every record write shares one configurable budget, a person reads freely up to a
      // configurable ceiling, each API key has its own budget, and a refused page form lands on a
      // page
      {
        await startServerWithSchema(STOCK_ROOM_APP, {
          rateLimitWindowSeconds: 60,
          env: { RATE_LIMIT_WRITES: '5', RATE_LIMIT_READS: '150' },
          freshDatabase: true,
        })
        // Seeded without an explicit id, so the table's id sequence moves past it
        // and the batch below does not collide with it
        await executeQuery("INSERT INTO items (label) VALUES ('Oak shelf bracket')")
        await createAuthenticatedMember({ email: 'lea.martin@stock.example', name: 'Léa Martin' })

        await test.step('API-TABLES-RATE-013: a person reads past 100 without a refusal', async () => {
          for (let i = 0; i < 120; i++) {
            expect((await request.get('/api/tables/items/records')).status()).toBe(200)
          }
        })

        await test.step('API-TABLES-RATE-014: the RATE_LIMIT_READS ceiling refuses the next read', async () => {
          for (let i = 0; i < 30; i++) {
            await request.get('/api/tables/items/records')
          }
          await expectTooManyRequests(await request.get('/api/tables/items/records'))
        })

        await test.step('API-TABLES-RATE-012: a batch of ten items is one write', async () => {
          const batch = await request.post('/api/tables/items/records/batch', {
            data: {
              records: Array.from({ length: 10 }, (_, i) => ({ label: `Delivery crate ${i + 1}` })),
            },
          })
          expect(batch.status()).toBe(201)
        })

        await test.step('API-TABLES-RATE-003: creates spend the RATE_LIMIT_WRITES budget', async () => {
          for (let i = 0; i < 3; i++) {
            const created = await request.post('/api/tables/items/records', {
              data: { fields: { label: `Pine board ${i + 1}` } },
            })
            expect(created.status()).toBe(201)
          }
        })

        await test.step('API-TABLES-RATE-010: updates and deletes draw on the same budget', async () => {
          const update = await request.patch('/api/tables/items/records/1', {
            data: { fields: { label: 'Oak shelf bracket, recounted' } },
          })
          expect(update.status()).toBe(200)
          const refusedUpdate = await request.patch('/api/tables/items/records/1', {
            data: { fields: { label: 'Oak shelf bracket, large' } },
          })
          expect(refusedUpdate.status()).toBe(429)
          expect((await request.delete('/api/tables/items/records/1')).status()).toBe(429)
        })

        await test.step('API-TABLES-RATE-015: an API key keeps a budget apart from its owner', async () => {
          const syncKey = await createApiKey({ name: 'inventory-sync' })
          const sync = await apiKeyClient(syncKey.key)
          try {
            const created = await sync.post('/api/tables/items/records', {
              data: { fields: { label: 'Synced item 1' } },
            })
            expect(created.status()).toBe(201)
            expect((await sync.get('/api/tables/items/records')).status()).toBe(200)
          } finally {
            await sync.dispose()
          }
        })

        await test.step('API-TABLES-RATE-016: a key beside the spent session cookie writes on its own budget', async () => {
          const toolKey = await createApiKey({ name: 'cookie-and-key' })
          const created = await request.post('/api/tables/items/records', {
            headers: { 'x-api-key': toolKey.key },
            data: { fields: { label: 'Tool item 1' } },
          })
          expect(created.status()).toBe(201)
          expect((await request.delete('/api/tables/items/records/1')).status()).toBe(429)
        })

        await test.step('API-TABLES-RATE-011: a refused form lands on a page saying so', async () => {
          await startServerWithSchema(
            {
              name: 'guest-book',
              tables: [
                {
                  id: 1,
                  name: 'entries',
                  fields: [{ id: 1, name: 'message', type: 'single-line-text', required: true }],
                  permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
                },
              ],
              pages: [
                {
                  name: 'entry',
                  path: '/entries/:id',
                  meta: { lang: 'en-GB', title: 'Entry', description: 'One entry' },
                  components: [
                    {
                      type: 'button',
                      props: { id: 'delete-entry-btn' },
                      action: {
                        type: 'crud',
                        operation: 'delete',
                        table: 'entries',
                        onSuccess: { navigate: '/entries' },
                      },
                      content: 'Delete entry',
                    },
                  ],
                },
                {
                  name: 'entries',
                  path: '/entries',
                  meta: { lang: 'en-GB', title: 'Entries', description: 'All entries' },
                  components: [{ type: 'text', element: 'h1', content: 'Guest book' }],
                },
              ],
            },
            { rateLimitWindowSeconds: 60, env: WRITE_BUDGET_ENV, freshDatabase: true }
          )
          await executeQuery(
            "INSERT INTO entries (id, message) VALUES (7, 'Lovely stay, thank you')"
          )
          await spendWriteBudget(page.request, 'entries')
          const posted = await page.request.post('/api/tables/entries/records/7/delete', {
            form: { _redirect: '/entries' },
            maxRedirects: 0,
          })
          expect([302, 303]).toContain(posted.status())
          await page.goto(posted.headers()['location'] ?? '/')
          await expect(page.getByText(/too many requests/i)).toBeVisible()
          const kept = await executeQuery('SELECT deleted_at FROM entries WHERE id = 7')
          expect(kept.rows[0]?.deleted_at ?? null).toBeNull()
        })
      }
    }
  )
})
