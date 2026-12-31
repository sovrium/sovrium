/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { holdTable } from '@/specs/helpers/held-database-reads'
import { heldSourceAutomation, startHeldSource } from '@/specs/pages/data-loading/_held-source'
import type { APIRequestContext, Frame, Page, Request, Response, Route } from '@playwright/test'

/**
 * E2E Tests for abandoned reads: a read whose reader left, or which outlived
 * its request's deadline, stops in the database; a write already started
 * always completes.
 *
 * Source story: docs/user-stories/as-developer/infrastructure/server-capacity.md
 *   → US-INFRASTRUCTURE-SERVER-CAPACITY-ABANDONED-READS
 * Decisions: DEC-1769 (the default statement timeout); DEC-1779 A, DEC-1780
 * and its amendments (a page's wait, the pending section, the busy page's
 * words); ADR-073 D3; rules SC3.1 to SC3.3, SC5.1, DL4.3
 * Schema: none (`API_TIMEOUT_MS`, `DATABASE_STATEMENT_TIMEOUT_MS`; no config key)
 *
 * HOW A READ IS HELD AND HOW "STOPPED" IS READ. The spec's own PostgreSQL
 * connection locks the table (`specs/helpers/held-database-reads.ts`); the
 * server's statement waits on the lock and shows in `pg_stat_activity`. The
 * read is stopped when that row is gone while the lock is still held. No clock
 * is read: the deadlines are set short through the environment, and every
 * check polls a state.
 *
 * WHY POSTGRESQL ONLY. On SQLite a running statement cannot be stopped, and only
 * a statement still waiting for the connection is dropped; a SQLite read cannot
 * be held from outside the server either. That half is a unit contract on the
 * connection gate and a `perf:check` scenario.
 *
 * WHY SPAWN. The deadlines are read once at boot, and leaving must close a
 * real socket.
 *
 * NO SNAPSHOT ASSERTIONS. Statuses, bodies, roles, request events and counts.
 */

test.use({ serverMode: 'spawn' })

const FULL_ACCESS = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

/** The chandlery's twelve orders, so a grid paged by five sorts on the server. */
const ORDERS = [
  ['Harbour lamps', 'Lena Varga'],
  ['Rope coils', 'Omar Haddad'],
  ['Brass cleats', 'Aiko Tanaka'],
  ['Sail cloth', 'Bruno Costa'],
  ['Deck paint', 'Chloé Martin'],
  ['Fender set', 'Dmitri Volkov'],
  ['Anchor chain', 'Eva Lindqvist'],
  ['Tide clock', 'Farah Rahman'],
  ['Bilge pump', 'Gustav Berg'],
  ['Mooring line', 'Hana Novak'],
  ['Signal flags', 'Ines Duarte'],
  ['Compass', 'Jonas Weber'],
] as const

const CHANDLERY_APP = {
  name: 'chandlery-abandoned-reads',
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'item', type: 'single-line-text', required: true },
        { id: 2, name: 'customer', type: 'single-line-text' },
      ],
      permissions: FULL_ACCESS,
    },
  ],
  pages: [
    {
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-GB', title: 'Orders', description: 'The orders of the chandlery' },
      components: [
        {
          type: 'table',
          props: { 'aria-label': 'Orders' },
          dataSource: { table: 'orders' },
          columns: [
            { field: 'item', label: 'Item' },
            { field: 'customer', label: 'Customer' },
          ],
          pagination: { pageSize: 5 },
        },
      ],
    },
    {
      // A board whose cards the page draws from its data block alone
      name: 'orders-board',
      path: '/orders-board',
      meta: { lang: 'en-GB', title: 'Orders board', description: 'The orders by customer' },
      components: [
        {
          type: 'kanban',
          props: { 'data-testid': 'orders-board' },
          dataSource: { table: 'orders' },
          kanbanGroupBy: { field: 'customer' },
          card: { children: [{ type: 'text', element: 'h3', content: '$record.item' }] },
        },
      ],
    },
    {
      // Cards drawn on the server, one per row of the orders' read endpoint
      name: 'order-cards',
      path: '/order-cards',
      meta: { lang: 'en-GB', title: 'Order cards', description: 'One card per order' },
      components: [
        {
          type: 'list',
          props: { id: 'order-cards' },
          // Every order on one card: the endpoint answers its first page of
          // ten unless the source asks for more
          dataSource: {
            system: {
              endpoint: '/api/tables/orders/records',
              rowsKey: 'records',
              query: { limit: 12 },
            },
          },
          children: [
            {
              type: 'text',
              props: { 'data-testid': 'order-card' },
              content: '$record.fields.item',
            },
          ],
        },
      ],
    },
  ],
} as const

/** The same chandlery in English and French, English by default. */
const BILINGUAL_CHANDLERY_APP = {
  ...CHANDLERY_APP,
  name: 'chandlery-abandoned-reads-bilingual',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
  },
} as const

/** An app whose own language is German, which the busy page has no words for, and English. */
const GERMAN_CHANDLERY_APP = {
  ...CHANDLERY_APP,
  name: 'chandlery-abandoned-reads-german',
  languages: {
    default: 'de',
    supported: [
      { code: 'de', locale: 'de-DE', label: 'Deutsch', direction: 'ltr' },
      { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' },
    ],
  },
} as const

/** The harbour's deliveries, which the desk's board shows by vessel. */
const DELIVERIES = [
  ['Sea Swallow', 'Rope coils'],
  ['Sea Swallow', 'Deck paint'],
  ['Northern Light', 'Anchor chain'],
  ['Northern Light', 'Tide clock'],
] as const

/** The board of the harbour's deliveries: its cards come from its data block alone. */
const DELIVERIES_BOARD = {
  type: 'kanban',
  props: { 'data-testid': 'deliveries-board' },
  dataSource: { table: 'deliveries' },
  kanbanGroupBy: { field: 'vessel' },
  card: { children: [{ type: 'text', element: 'h3', content: '$record.cargo' }] },
} as const

/** One card per order, drawn on the server from the orders' read endpoint. */
const ORDER_CARDS_SECTION = {
  type: 'list',
  props: { id: 'desk-order-cards' },
  dataSource: {
    system: { endpoint: '/api/tables/orders/records', rowsKey: 'records', query: { limit: 12 } },
  },
  children: [
    { type: 'text', props: { 'data-testid': 'desk-order-card' }, content: '$record.fields.item' },
  ],
} as const

/**
 * The harbour desk: the chandlery with its deliveries. `/harbour-desk` draws
 * the orders grid on the server and the deliveries board from its data block;
 * `/harbour-desk-live` draws a heading, the board and the order cards, a
 * section read from an endpoint, so a signed-in reader's page is sent in parts.
 */
const HARBOUR_DESK_APP = {
  name: 'chandlery-harbour-desk',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    ...CHANDLERY_APP.tables,
    {
      id: 2,
      name: 'deliveries',
      fields: [
        { id: 1, name: 'vessel', type: 'single-line-text', required: true },
        { id: 2, name: 'cargo', type: 'single-line-text' },
      ],
      permissions: FULL_ACCESS,
    },
  ],
  pages: [
    {
      name: 'harbour-desk',
      path: '/harbour-desk',
      meta: { lang: 'en-GB', title: 'Harbour desk', description: 'Orders and deliveries' },
      components: [
        {
          type: 'table',
          props: { 'aria-label': 'Orders' },
          dataSource: { table: 'orders' },
          columns: [
            { field: 'item', label: 'Item' },
            { field: 'customer', label: 'Customer' },
          ],
          pagination: { pageSize: 5 },
        },
        DELIVERIES_BOARD,
      ],
    },
    {
      name: 'harbour-desk-live',
      path: '/harbour-desk-live',
      meta: { lang: 'en-GB', title: 'Harbour desk', description: 'The desk, live' },
      components: [
        { type: 'text', element: 'h1', content: 'Harbour desk' },
        DELIVERIES_BOARD,
        ORDER_CARDS_SECTION,
      ],
    },
  ],
} as const

/**
 * The order desk, open to visitors: the order cards beside the tide table, a
 * section read from an outside source through an automation, so a second read
 * of it is counted at the source.
 */
const orderDeskApp = (tideSourceUrl: string) =>
  ({
    ...CHANDLERY_APP,
    name: 'chandlery-order-desk',
    automations: [heldSourceAutomation('tide-read', tideSourceUrl)],
    pages: [
      {
        name: 'order-desk',
        path: '/order-desk',
        meta: { lang: 'en-GB', title: 'Order desk', description: 'Orders and tides' },
        components: [
          { type: 'text', element: 'h1', content: 'Order desk' },
          {
            type: 'list',
            props: { 'data-testid': 'tide-table' },
            dataSource: {
              system: { endpoint: '/api/automations/tide-read/webhook', rowsKey: 'rows' },
            },
            children: [{ type: 'text', content: '$record.label' }],
          },
          ORDER_CARDS_SECTION,
        ],
      },
    ],
  }) as const

type ExecuteQuery = (sql: string) => Promise<{ rows: Array<Record<string, unknown>> }>

const seedOrders = async (executeQuery: ExecuteQuery): Promise<void> => {
  const values = ORDERS.map(([item, customer]) => `('${item}', '${customer}')`).join(', ')
  await executeQuery(`INSERT INTO orders (item, customer) VALUES ${values}`)
}

const seedDeliveries = async (executeQuery: ExecuteQuery): Promise<void> => {
  const values = DELIVERIES.map(([vessel, cargo]) => `('${vessel}', '${cargo}')`).join(', ')
  await executeQuery(`INSERT INTO deliveries (vessel, cargo) VALUES ${values}`)
}

/** Whether `request` is a page's script asking for some of its regions alone. */
const isRegionsAsk = (request: Request): boolean =>
  request.headers()['x-sovrium-partial'] === 'regions'

/** A deadline long enough never to answer first, unless a criterion sets it short. */
const LONG_DEADLINE = { API_TIMEOUT_MS: '60000' }

/** A guard of a minute under a two-minute deadline: a page that waited for a held read would wait the minute. */
const PATIENT_GUARD = { API_TIMEOUT_MS: '120000', SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '60' }

/**
 * A guard of five seconds: a page stops waiting for its reads three seconds in
 * (the shortest guard that leaves a page a wait of its own).
 */
const QUICK_GUARD = { ...LONG_DEADLINE, SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '5' }

/** How long a report holds a page's draw in `-016`: the draw's own length. */
const SLOW_DRAW_MS = 8000

/** How soon a page drawn in {@link SLOW_DRAW_MS} must arrive once its draw ends: half of it. */
const ARRIVAL_BOUND_MS = 4000

/** Whether `promise` settles within `ms`; a bound on a wait, never a measured duration. */
const settledWithin = async (promise: Promise<unknown>, ms: number): Promise<boolean> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<false>((resolve) => {
    timer = setTimeout(() => resolve(false), ms)
  })
  try {
    return await Promise.race([
      promise.then(
        () => true,
        () => true
      ),
      late,
    ])
  } finally {
    clearTimeout(timer)
  }
}

/** The operator's scrape token, so a criterion can read how many requests are at work. */
const METRICS_TOKEN = 'chandlery-abandoned-reads-scrape-2026'

/** How many requests the instance is working on now, as the operator's scrape says. */
const requestsAtWork = async (request: APIRequestContext): Promise<number> => {
  const scrape = await request.get('/api/metrics', {
    headers: { Authorization: `Bearer ${METRICS_TOKEN}` },
    timeout: 10_000,
  })
  const match = /^http_admission_active(?:\{[^}]*\})?\s+(\d+)/m.exec(await scrape.text())
  return Number(match?.[1] ?? Number.NaN)
}

/** Wait until the instance works on no request: every turn was given back. */
const expectNoRequestAtWork = async (request: APIRequestContext, why: string): Promise<void> => {
  await expect.poll(() => requestsAtWork(request), { message: why }).toBe(0)
}

/**
 * Read the orders once before a report holds them, so what the server learns
 * of the table on a first read is learnt already, and the held statement is the
 * read itself.
 */
const readOnceBeforeTheHold = async (request: APIRequestContext): Promise<void> => {
  expect((await request.get('/api/tables/orders/records')).status()).toBe(200)
}

/** Whether `url` is a read the orders grid sends once loaded, alone or inside a batch. */
const isGridRead = (url: URL): boolean =>
  url.pathname === '/api/reads' || url.pathname.startsWith('/api/tables/orders/')

/** Whether `request` reads the orders sorted by customer, alone or inside a batch. */
const isCustomerSortRead = (request: Request): boolean => {
  const { pathname } = new URL(request.url())
  const text = decodeURIComponent(`${request.url()} ${request.postData() ?? ''}`)
  const readsOrders =
    (request.method() === 'GET' && pathname.startsWith('/api/tables/orders/')) ||
    (request.method() === 'POST' &&
      pathname === '/api/reads' &&
      text.includes('/api/tables/orders/'))
  return readsOrders && /sort[^&]*customer/i.test(text)
}

/**
 * The answer to the grid's read of its next page. Once its island is mounted
 * with the pager in view, the grid reads page 2 ahead, marked
 * `X-Sovrium-Prefetch: 1`. Waited for BEFORE the report locks the table, so
 * the lock never holds it and every count of waiting statements is the
 * reader's sorts alone; it also proves the island is mounted before the first
 * click. Armed before the page is opened, so an answer that lands first is
 * not missed.
 */
const readAheadAnswered = (page: Page): Promise<Response> =>
  page.waitForResponse(
    (response) =>
      response.request().headers()['x-sovrium-prefetch'] === '1' &&
      new URL(response.url()).pathname === '/api/tables/orders/records'
  )

/**
 * Hold at the browser the reads of the orders that the page opened NEXT sends
 * once loaded, until the spec has counted what the server works on.
 *
 * Two boundaries a bare `page.route` does not hold, in a run that reuses its
 * browser page:
 * - a read still sent by the PREVIOUS page (its grid reading its next page
 *   ahead) is not the next page's: caught before the next document commits, it
 *   is refused at the browser, never counted and never sent to the server;
 * - a read sent after `release` (a grid reading ahead once its rows show)
 *   goes out at once, never stranded at the browser.
 */
const holdNextPageReads = async (page: Page) => {
  const reads: Route[] = []
  const state = { committed: false, released: false }
  const onCommit = (frame: Frame): void => {
    if (frame === page.mainFrame()) state.committed = true
  }
  const handler = (route: Route): Promise<void> | void => {
    if (state.released) return route.continue().catch(() => undefined)
    if (!state.committed) return route.abort().catch(() => undefined)
    reads.push(route)
  }
  page.on('framenavigated', onCommit)
  await page.route(isGridRead, handler)
  return {
    count: (): number => reads.length,
    release: async (): Promise<void> => {
      state.released = true
      for (const route of reads.splice(0)) await route.continue().catch(() => undefined)
    },
    dispose: async (): Promise<void> => {
      state.released = true
      page.off('framenavigated', onCommit)
      await page.unroute(isGridRead, handler)
    },
  }
}

test.describe('US-INFRASTRUCTURE-SERVER-CAPACITY-ABANDONED-READS: Abandoned reads stop', () => {
  test(
    'APP-SERVER-CAPACITY-CANCEL-001: on PostgreSQL a read whose client leaves is stopped in the database while what held it is still there',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the chandlery's orders, and a report in another session that
      // keeps every read of the orders waiting
      const server = await startServerWithSchema(CHANDLERY_APP, { env: LONG_DEADLINE })
      await seedOrders(executeQuery)
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        // WHEN: a reader reads the orders, then gives up and closes the connection
        const gaveUp = request.get('/api/tables/orders/records', { timeout: 8000 }).then(
          () => 'answered',
          (error: unknown) => String(error)
        )
        await held.expectWaiting(1, 'the read never reached the database')
        expect(await gaveUp).toMatch(/timeout/i)

        // THEN: her read is stopped in the database, while the report still
        // holds the orders
        await held.expectWaiting(
          0,
          'the read kept waiting in the database after its reader left: the server did not stop it'
        )
      } finally {
        await held.release()
      }
    }
  )

  test(
    'APP-SERVER-CAPACITY-CANCEL-002: a write whose client leaves after it started is still stored',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the chandlery's orders, and a report that keeps every statement
      // on the orders waiting
      const server = await startServerWithSchema(CHANDLERY_APP, { env: LONG_DEADLINE })
      await seedOrders(executeQuery)
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        // WHEN: a clerk records a new order, and closes the connection once the
        // write has reached the database
        const gaveUp = request
          .post('/api/tables/orders/records', {
            data: { fields: { item: 'Storm lantern', customer: 'Lena Varga' } },
            timeout: 8000,
          })
          .then(
            () => 'answered',
            (error: unknown) => String(error)
          )
        await held.expectWaiting(1, 'the write never reached the database')
        expect(await gaveUp).toMatch(/timeout/i)

        // AND: the report ends
        await held.release()

        // THEN: the order she submitted is stored, once
        await expect
          .poll(
            async () =>
              (
                await executeQuery(
                  "SELECT count(*)::int AS n FROM orders WHERE item = 'Storm lantern'"
                )
              ).rows[0]?.n,
            { message: 'a write already started was lost when its reader left' }
          )
          .toBe(1)
      } finally {
        await held.release()
      }
    }
  )

  test(
    'APP-SERVER-CAPACITY-CANCEL-003: on PostgreSQL with no statement timeout set, a read held past the request deadline is answered 504 and its statement is stopped at the deadline',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the chandlery on a three-second request deadline and no
      // statement timeout of the operator's, a report holding the orders
      const server = await startServerWithSchema(CHANDLERY_APP, {
        env: { API_TIMEOUT_MS: '3000' },
      })
      await seedOrders(executeQuery)
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        // WHEN: a reader reads the orders and waits for the answer
        const answer = await request.get('/api/tables/orders/records', { timeout: 30_000 })

        // THEN: she is answered by the deadline
        expect(answer.status()).toBe(504)
        expect(await answer.json()).toMatchObject({ code: 'GATEWAY_TIMEOUT' })

        // AND: the statement behind it is stopped too, while the report still
        // holds the orders: by default a statement lives no longer than its request
        await held.expectWaiting(
          0,
          'the statement outlived its request: no default statement timeout equal to the deadline'
        )
      } finally {
        await held.release()
      }
    }
  )

  test(
    'APP-SERVER-CAPACITY-CANCEL-004: on PostgreSQL a read held past DATABASE_STATEMENT_TIMEOUT_MS is answered 504 with the deadline envelope and no database error text, before the request deadline',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the chandlery whose operator caps a statement at two seconds,
      // under a one-minute request deadline, and a report holding the orders
      const server = await startServerWithSchema(CHANDLERY_APP, {
        env: { ...LONG_DEADLINE, DATABASE_STATEMENT_TIMEOUT_MS: '2000' },
      })
      await seedOrders(executeQuery)
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        // WHEN: a reader reads the orders, waiting at most half the deadline
        const answer = await request.get('/api/tables/orders/records', { timeout: 30_000 })

        // THEN: she is answered 504, the same answer as a deadline, never a 500
        expect(answer.status()).toBe(504)
        const text = await answer.text()
        expect(JSON.parse(text)).toMatchObject({ success: false, code: 'GATEWAY_TIMEOUT' })
        // AND: the answer carries nothing of the database's own error
        expect(text).not.toMatch(/statement timeout|canceling statement|57014|orders/i)
        // AND: nothing of hers is left waiting in the database
        await held.expectWaiting(0, 'the cancelled statement is still waiting')
      } finally {
        await held.release()
      }
    }
  )

  test(
    'APP-SERVER-CAPACITY-CANCEL-005: a second sort of a grid cancels the first read in the browser and in the database, and the grid shows the order of the second',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the chandlery's orders grid, open, paged by five
      const server = await startServerWithSchema(CHANDLERY_APP, { env: LONG_DEADLINE })
      await seedOrders(executeQuery)
      const readAhead = readAheadAnswered(page)
      await page.goto('/orders')
      const grid = page.getByRole('grid', { name: 'Orders' })
      await expect(grid.getByText('Harbour lamps', { exact: true })).toBeVisible()
      // AND: the grid has read its next page ahead, so the report holds only the sorts
      await readAhead
      const sent: Request[] = []
      const abandoned: Request[] = []
      page.on('request', (request) => {
        if (isCustomerSortRead(request)) sent.push(request)
      })
      page.on('requestfailed', (request) => {
        if (isCustomerSortRead(request)) abandoned.push(request)
      })
      // AND: a report in another session keeps every read of the orders waiting
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        // WHEN: the reader sorts by customer
        const header = page.getByRole('columnheader', { name: 'Customer' })
        await header.click()
        await held.expectWaiting(1, 'the first sort never reached the database')

        // AND: changes her mind and sorts the other way before it answers
        await header.click()
        await expect.poll(() => sent.length, { message: 'the second sort was not sent' }).toBe(2)

        // THEN: the browser gave up the first read
        await expect.poll(() => abandoned.length).toBe(1)
        expect(abandoned[0]).toBe(sent[0])
        // AND: the database works on the second sort only
        await held.expectWaiting(1, 'the first sort kept running in the database')

        // WHEN: the report ends
        await held.release()

        // THEN: the grid shows the orders by customer, from the end of the alphabet
        await expect(header).toHaveAttribute('aria-sort', 'descending')
        await expect(grid.getByRole('row').nth(1)).toContainText('Omar Haddad')
      } finally {
        await held.release()
      }
    }
  )

  // DEC-1778 B: a page is drawn under the same rules as an API read. Its
  // statements stop when its reader leaves or its deadline passes, and its
  // turn is given back once its answer is over.
  test(
    'APP-SERVER-CAPACITY-CANCEL-006: on PostgreSQL a page whose reader leaves while its draw is held stops its read in the database and gives its turn back, while what held it is still there',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the chandlery, whose orders page draws its first five orders on
      // the server, and a report in another session holding every read of them
      const server = await startServerWithSchema(CHANDLERY_APP, {
        env: { ...LONG_DEADLINE, SOVRIUM_METRICS_TOKEN: METRICS_TOKEN },
      })
      await seedOrders(executeQuery)
      await readOnceBeforeTheHold(request)
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        // WHEN: a reader opens the orders page, then gives up and closes the
        // connection while the page is still drawing: she leaves as soon as
        // its read is seen waiting, so she leaves before any deadline of the
        // page's own (the plan's wait ends a few seconds in, and the page then
        // arrives without the read: that is CANCEL-007's case, not hers)
        const leaving = new AbortController()
        const gaveUp = fetch(`${server.url}/orders`, { signal: leaving.signal }).then(
          (answer) => `answered ${String(answer.status)}`,
          (error: unknown) => (error instanceof Error ? error.name : String(error))
        )
        await held.expectWaiting(1, 'the page draw never read the orders')
        leaving.abort()
        expect(await gaveUp, 'the page arrived before she left').toBe('AbortError')

        // THEN: the read behind the page is stopped in the database, while the
        // report still holds the orders
        await held.expectWaiting(
          0,
          'the page draw kept reading after its reader left: a page is not stopped like an API read'
        )
        // AND: the page's turn is given back
        await expectNoRequestAtWork(request, 'the abandoned page kept its turn')
      } finally {
        await held.release()
      }
    }
  )

  test(
    'APP-SERVER-CAPACITY-CANCEL-007: on PostgreSQL with no statement timeout set, a page whose planned read is held past the request deadline still arrives, and the read it stopped waiting for is stopped in the database and its turn given back',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the chandlery on a three-second request deadline, no statement
      // timeout of the operator's, and a report holding the orders
      const server = await startServerWithSchema(CHANDLERY_APP, {
        env: { API_TIMEOUT_MS: '3000', SOVRIUM_METRICS_TOKEN: METRICS_TOKEN },
      })
      await seedOrders(executeQuery)
      await readOnceBeforeTheHold(request)
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        // WHEN: a reader opens the orders page and waits for it
        const asked = request.get('/orders', { timeout: 30_000, maxRetries: 0 })
        await held.expectWaiting(1, 'the page draw never read the orders')
        const answer = await asked

        // THEN: the page arrives without the read it stopped waiting for, as
        // a page whose grid reads its rows once loaded
        expect(answer.status(), 'the page did not arrive').toBe(200)
        expect(answer.headers()['content-type'] ?? '').toContain('text/html')

        // AND: the read the page gave up on is stopped, while the report still
        // holds the orders: a page's statements live no longer than its request
        await held.expectWaiting(
          0,
          'the read the page stopped waiting for runs on for nobody: a page draw has no statement bound'
        )
        // AND: the page's turn is given back
        await expectNoRequestAtWork(request, 'the page kept its turn after it was answered')
      } finally {
        await held.release()
      }
    }
  )

  // DEC-1778 A6: the idle guard's answer ends the request, its reads with it.
  test(
    'APP-SERVER-CAPACITY-CANCEL-008: on PostgreSQL an API read and a page held past the idle guard are each answered 503 with Retry-After, and each stops its read in the database and gives its turn back while what held them is still there',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the chandlery whose operator lets a silent request wait two
      // seconds, under a one-minute deadline, and a report holding the orders
      const server = await startServerWithSchema(CHANDLERY_APP, {
        env: {
          ...LONG_DEADLINE,
          SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2',
          SOVRIUM_METRICS_TOKEN: METRICS_TOKEN,
        },
      })
      await seedOrders(executeQuery)
      await readOnceBeforeTheHold(request)
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        for (const path of ['/api/tables/orders/records', '/orders']) {
          // WHEN: a reader asks for the orders and waits
          const asked = request.get(path, { timeout: 30_000, maxRetries: 0 })
          await held.expectWaiting(1, `${path} never read the orders`)
          const answer = await asked

          // THEN: the idle guard answers her busy, with the time to wait
          expect(answer.status(), `${path} was not answered by the idle guard`).toBe(503)
          expect(answer.headers()['retry-after'] ?? '').toMatch(/^\d+$/)

          // AND: the read behind it is stopped: nobody will receive its answer
          await held.expectWaiting(
            0,
            `${path} kept reading after the idle guard answered: a read nobody receives runs to its deadline`
          )
          // AND: its turn is given back
          await expectNoRequestAtWork(request, `${path} kept its turn after it was answered`)
        }
      } finally {
        await held.release()
      }
    }
  )

  // DEC-1779 A1: a page waits for the reads of its draw only as long as the idle
  // guard lets a silent request wait; past that it arrives with the elements it
  // could not draw in their loading state, as at its deadline (CANCEL-007).
  test(
    'APP-SERVER-CAPACITY-CANCEL-009: on PostgreSQL with no deadline of the operator shorter than the idle guard, a page whose server-drawn read is held arrives as a page before the idle guard answers, its grid showing the rows once the hold ends',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the chandlery on the engine's own idle guard, under a one-minute
      // deadline, and a report in another session holding every read of the orders
      const server = await startServerWithSchema(CHANDLERY_APP, { env: LONG_DEADLINE })
      await seedOrders(executeQuery)
      await readOnceBeforeTheHold(request)
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        // WHEN: a reader opens the orders page and waits for it
        const opened = page.goto('/orders', { timeout: 30_000 })
        await held.expectWaiting(1, 'the page draw never read the orders')
        const answer = await opened

        // THEN: the page arrives, as a page, rather than the idle guard's answer
        expect(answer?.status(), 'the idle guard answered the page in its place').toBe(200)
        expect(answer?.headers()['content-type'] ?? '').toContain('text/html')
        const grid = page.getByRole('grid', { name: 'Orders' })
        await expect(grid).toBeVisible()

        // WHEN: the report ends
        await held.release()

        // THEN: the grid shows the orders, read once the page was loaded
        await expect(grid.getByText('Harbour lamps', { exact: true })).toBeVisible()
      } finally {
        await held.release()
      }
    }
  )

  // DEC-1779 A2: an operator's statement timeout is a ceiling, never a
  // promise to keep a read nobody will receive.
  test(
    'APP-SERVER-CAPACITY-CANCEL-010: on PostgreSQL with DATABASE_STATEMENT_TIMEOUT_MS set, an API read and a page answered 503 by the idle guard still stop their reads in the database and give their turn back, while what held them is still there',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the chandlery whose operator lets a silent request wait two
      // seconds and caps a statement at forty, under a one-minute deadline,
      // and a report holding the orders
      const server = await startServerWithSchema(CHANDLERY_APP, {
        env: {
          ...LONG_DEADLINE,
          DATABASE_STATEMENT_TIMEOUT_MS: '40000',
          SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2',
          SOVRIUM_METRICS_TOKEN: METRICS_TOKEN,
        },
      })
      await seedOrders(executeQuery)
      await readOnceBeforeTheHold(request)
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        for (const path of ['/api/tables/orders/records', '/orders']) {
          // WHEN: a reader asks for the orders and waits
          const asked = request.get(path, { timeout: 30_000, maxRetries: 0 })
          await held.expectWaiting(1, `${path} never read the orders`)
          const answer = await asked

          // THEN: the idle guard answers her busy, with the time to wait
          expect(answer.status(), `${path} was not answered by the idle guard`).toBe(503)
          expect(answer.headers()['retry-after'] ?? '').toMatch(/^\d+$/)

          // AND: the read behind it is stopped long before the operator's cap
          await held.expectWaiting(
            0,
            `${path} kept reading after the idle guard answered: with a statement timeout set, a read nobody receives runs to that timeout`
          )
          // AND: its turn is given back
          await expectNoRequestAtWork(request, `${path} kept its turn after it was answered`)
        }
      } finally {
        await held.release()
      }
    }
  )

  // DEC-1779 A1: a page arriving without a read stops waiting for it, never the
  // read: the grid asks for the same rows once loaded, and an identical read in
  // flight is shared (SC4.1), so the grid's own read joins the one left out
  // rather than starting a second statement.
  test(
    'APP-SERVER-CAPACITY-CANCEL-011: on PostgreSQL a page that arrived without a held read costs the database no second statement when its grid asks for the same rows once loaded, and the grid shows them once the hold ends',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the chandlery, whose operator scrapes its metrics, and a report
      // in another session holding every read of the orders
      const server = await startServerWithSchema(CHANDLERY_APP, {
        env: { ...LONG_DEADLINE, SOVRIUM_METRICS_TOKEN: METRICS_TOKEN },
      })
      await seedOrders(executeQuery)
      await readOnceBeforeTheHold(request)
      const held = await holdTable(server.databaseUrl!, 'orders')
      // AND: the grid's own read of the orders, once loaded, waits at the
      // browser until the spec has counted what the server works on
      const gridReads = await holdNextPageReads(page)
      try {
        // WHEN: a reader opens the orders page; the page stops waiting for its
        // held read and arrives without it
        const opened = page.goto('/orders', { timeout: 30_000 })
        await held.expectWaiting(1, 'the page draw never read the orders')
        expect((await opened)?.status(), 'the page did not arrive').toBe(200)
        // AND: the grid asks for its rows once loaded
        await expect
          .poll(() => gridReads.count(), { message: 'the grid never asked for its rows' })
          .toBeGreaterThanOrEqual(1)
        // THEN: between the page's arrival and the grid's read, exactly one
        // statement is still waiting: the one the page started
        await held.expectWaiting(1, 'the read the page arrived without is not waiting alone')
        const leftOut = await held.waitingStatementStarts()
        const before = await requestsAtWork(request)
        await gridReads.release()
        await expect
          .poll(() => requestsAtWork(request), {
            message: "the server never worked on the grid's read",
          })
          .toBe(before + 1)
        // AND: one more read, of the orders by customer, that no sharing can
        // join: once it waits too, the grid's read has reached the database or
        // joined
        const marker = request.get('/api/tables/orders/records?sort=customer:asc', {
          timeout: 30_000,
        })
        await expect
          .poll(() => held.waitingStatements(), {
            message: 'the marker never reached the database',
          })
          .toBeGreaterThanOrEqual(2)

        // AND: the database holds two statements: the page's read, which the
        // grid's own read joined, and the marker's
        expect(
          await held.waitingStatements(),
          "the grid's read of the rows the page left out ran a second statement beside the one still running"
        ).toBe(2)
        // AND: the page's statement is still the one waiting: never stopped
        // when the page arrived and replaced by the grid's
        expect(
          await held.waitingStatementStarts(),
          'the read the page arrived without was stopped and started again for the grid'
        ).toEqual(expect.arrayContaining([...leftOut]))

        // AND: once the report ends, the grid shows the orders
        await held.release()
        await expect(
          page.getByRole('grid', { name: 'Orders' }).getByText('Harbour lamps', { exact: true })
        ).toBeVisible()
        expect((await marker).status()).toBe(200)
      } finally {
        await held.release()
        await gridReads.dispose()
      }
    }
  )

  // DEC-1779 A3: whatever answers a page load in the engine's place answers it
  // as the busy page, never as the API's JSON.
  test(
    'APP-SERVER-CAPACITY-CANCEL-012: a page load answered by the idle guard shows the busy page with its wait, never the JSON of an API answer',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the chandlery whose operator lets a silent request wait two
      // seconds, under a one-minute deadline, and a report holding the orders
      const server = await startServerWithSchema(CHANDLERY_APP, {
        env: { ...LONG_DEADLINE, SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2' },
      })
      await seedOrders(executeQuery)
      await readOnceBeforeTheHold(request)
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        // WHEN: a reader opens the orders page (its language is CANCEL-013's)
        const asked = request.get('/orders', {
          timeout: 30_000,
          maxRetries: 0,
          headers: { Accept: 'text/html', 'Accept-Language': 'en-GB,en;q=0.8' },
        })
        await held.expectWaiting(1, 'the page draw never read the orders')
        const answer = await asked

        // THEN: the idle guard answers her busy, with the time to wait
        expect(answer.status(), 'the page was not answered by the idle guard').toBe(503)
        expect(answer.headers()['retry-after'] ?? '').toMatch(/^\d+$/)
        // AND: as the busy page a refused page load shows, not as an API answer
        expect(answer.headers()['content-type'] ?? '').toContain('text/html')
        expect(await answer.text()).toContain('This app is busy right now')
      } finally {
        await held.release()
      }
    }
  )

  // DEC-1780 point 4: the guard's busy page speaks as admission's busy page does
  // (BUSY-010, the same rule at the door).
  test(
    'APP-SERVER-CAPACITY-CANCEL-013: a page load answered by the idle guard shows the busy page in the language the reader asks for when the app has it, and in the app’s default language otherwise',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the chandlery in English and French, English by default, whose
      // operator lets a silent request wait two seconds, and a report holding
      // the orders
      const server = await startServerWithSchema(BILINGUAL_CHANDLERY_APP, {
        env: { ...LONG_DEADLINE, SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2' },
      })
      await seedOrders(executeQuery)
      await readOnceBeforeTheHold(request)
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        const busyPageFor = async (acceptLanguage: string) => {
          const asked = request.get('/orders', {
            timeout: 30_000,
            maxRetries: 0,
            headers: { Accept: 'text/html', 'Accept-Language': acceptLanguage },
          })
          await held.expectWaiting(1, 'the page draw never read the orders')
          const answer = await asked
          expect(answer.status(), 'the page was not answered by the idle guard').toBe(503)
          expect(answer.headers()['content-type'] ?? '').toContain('text/html')
          await held.expectWaiting(0, 'the read behind the busy page was not stopped')
          return answer.text()
        }

        // WHEN: a reader whose browser asks for French opens the orders page
        const french = await busyPageFor('fr-FR,fr;q=0.9,en;q=0.5')
        // THEN: her busy page is in French, never the English sentence
        expect(french).toMatch(/<html[^>]*\slang="fr(?:-FR)?"/)
        expect(french).not.toContain('This app is busy right now')

        // WHEN: a reader whose browser asks for German, which the app does not have
        const german = await busyPageFor('de-DE,de;q=0.9')
        // THEN: her busy page is in the app's default language, English
        expect(german).toMatch(/<html[^>]*\slang="en(?:-GB)?"/)
        expect(german).toContain('This app is busy right now')
      } finally {
        await held.release()
      }
    }
  )

  // DEC-1780 point 5: a page never waits, past its draw, for a read that only
  // feeds the data block of an island: it arrives with the island loading, and
  // the island's own read joins the one still running.
  test(
    'APP-SERVER-CAPACITY-CANCEL-014: on PostgreSQL a page whose only held read feeds the data block of its board arrives while that read is still held, without waiting for it; the board’s own read joins it, one statement for both, and the board shows the orders once the hold ends',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the chandlery whose operator lets a silent request wait a
      // minute under a two-minute deadline (a page that waited for its read
      // would wait the minute), and a report holding every read of the orders
      const server = await startServerWithSchema(CHANDLERY_APP, {
        env: {
          API_TIMEOUT_MS: '120000',
          SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '60',
          SOVRIUM_METRICS_TOKEN: METRICS_TOKEN,
        },
      })
      await seedOrders(executeQuery)
      await readOnceBeforeTheHold(request)
      const held = await holdTable(server.databaseUrl!, 'orders')
      // AND: the board's own read, once loaded, waits at the browser until
      // the spec has counted what the server works on
      const boardReads = await holdNextPageReads(page)
      const documents: Request[] = []
      page.on('request', (sent) => {
        if (sent.resourceType() === 'document') documents.push(sent)
      })
      try {
        // WHEN: a reader opens the orders board
        const opened = page.goto('/orders-board', { timeout: 20_000 })
        await held.expectWaiting(1, 'the page never read the orders for its board')

        // THEN: the page arrives while its read is still held: it did not
        // wait for a read only its board's data block needed
        const answer = await opened
        expect(answer?.status(), 'the page did not arrive').toBe(200)
        expect(answer?.headers()['content-type'] ?? '').toContain('text/html')
        await held.expectWaiting(1, 'the read the page arrived without is not waiting alone')
        const leftOut = await held.waitingStatementStarts()

        // AND: the board asks for its orders once loaded, and joins that read
        await expect
          .poll(() => boardReads.count(), { message: 'the board never asked for its orders' })
          .toBeGreaterThanOrEqual(1)
        const before = await requestsAtWork(request)
        await boardReads.release()
        await expect
          .poll(() => requestsAtWork(request), {
            message: "the server never worked on the board's read",
          })
          .toBe(before + 1)
        const marker = request.get('/api/tables/orders/records?sort=customer:asc', {
          timeout: 60_000,
        })
        await expect
          .poll(() => held.waitingStatements(), {
            message: 'the marker never reached the database',
          })
          .toBeGreaterThanOrEqual(2)
        expect(
          await held.waitingStatements(),
          "the board's read ran a second statement beside the one still running"
        ).toBe(2)
        expect(
          await held.waitingStatementStarts(),
          'the read the page arrived without was stopped and started again for the board'
        ).toEqual(expect.arrayContaining([...leftOut]))

        // WHEN: the report ends
        await held.release()

        // THEN: the board shows the orders, with no second document load
        await expect(
          page.getByTestId('orders-board').getByText('Harbour lamps', { exact: true })
        ).toBeVisible()
        expect((await marker).status()).toBe(200)
        expect(documents, 'the page was loaded again to show the board').toHaveLength(1)
      } finally {
        await held.release()
        await boardReads.dispose()
      }
    }
  )

  // DEC-1780 point 6: DEC-1779 A1's "arrives with the parts it could not draw
  // still loading" holds for every server-drawn section, not for grids only.
  // The source asks for every order (`limit: 12`): with no limit the endpoint
  // answers its first page of ten (DEC-1780 A4).
  test(
    'APP-SERVER-CAPACITY-CANCEL-015: on PostgreSQL a page whose server-drawn cards read an endpoint the page stopped waiting for arrives with those cards loading, never the alert of a failed read, and the cards show the orders once the hold ends, with no second document load',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the chandlery on the engine's own idle guard, under a one-minute
      // deadline, and a report holding every read of the orders
      const server = await startServerWithSchema(CHANDLERY_APP, { env: LONG_DEADLINE })
      await seedOrders(executeQuery)
      await readOnceBeforeTheHold(request)
      const held = await holdTable(server.databaseUrl!, 'orders')
      const documents: Request[] = []
      page.on('request', (sent) => {
        if (sent.resourceType() === 'document') documents.push(sent)
      })
      try {
        // WHEN: a reader opens the order cards and waits for the page
        const opened = page.goto('/order-cards', { timeout: 30_000 })
        await held.expectWaiting(1, 'the page never read the orders for its cards')
        const answer = await opened

        // THEN: the page arrives as a page
        expect(answer?.status(), 'the idle guard answered the page in its place').toBe(200)
        const cards = page.locator('#order-cards')
        await expect(cards).toBeAttached()
        // AND: the cards are loading, never the alert of a read that failed
        await expect(
          cards.getByRole('alert'),
          'a read the page only stopped waiting for was drawn as a failed read'
        ).toHaveCount(0)
        await expect(page.getByTestId('order-card')).toHaveCount(0)

        // WHEN: the report ends
        await held.release()

        // THEN: the cards show the orders, with no second document load
        await expect(page.getByTestId('order-card')).toHaveCount(ORDERS.length)
        await expect(page.getByTestId('order-card').getByText('Harbour lamps')).toBeVisible()
        expect(documents, 'the page was loaded again to show the cards').toHaveLength(1)
      } finally {
        await held.release()
      }
    }
  )

  // DEC-1780 A1 (amends point 5): past its draw, a page waits for a read that
  // only feeds an island's data block as long as the draw took, at least
  // 50 ms, and never past one second after it was asked for.
  test(
    'APP-SERVER-CAPACITY-CANCEL-016: on PostgreSQL a page whose draw was slow arrives once its drawn parts are drawn, never as long again for a read only its board needs, and the board shows the deliveries once that read ends',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the harbour desk under a one-minute guard and a two-minute
      // deadline, its orders and deliveries read once
      const server = await startServerWithSchema(HARBOUR_DESK_APP, { env: PATIENT_GUARD })
      await seedOrders(executeQuery)
      await seedDeliveries(executeQuery)
      await readOnceBeforeTheHold(request)
      expect((await request.get('/api/tables/deliveries/records')).status()).toBe(200)
      // AND: one report holding the orders (the grid's drawn rows), another the
      // deliveries (the board's data block)
      const orders = await holdTable(server.databaseUrl!, 'orders')
      const deliveries = await holdTable(server.databaseUrl!, 'deliveries')
      try {
        // WHEN: a reader opens the desk, and the orders' report holds its draw
        // for eight seconds before it ends
        const opened = page.goto('/harbour-desk', { timeout: 60_000 })
        await orders.expectWaiting(1, 'the page never read the orders for its grid')
        await page.waitForTimeout(SLOW_DRAW_MS)
        await orders.release()

        // THEN: the page arrives well within the eight seconds a wait as long
        // as its draw would add (a bound, not a measurement)
        expect(
          await settledWithin(opened, ARRIVAL_BOUND_MS),
          'the page waited, past its slow draw, as long again for a read only its board needs'
        ).toBe(true)
        expect((await opened)?.status(), 'the page did not arrive').toBe(200)
        // AND: the board's read is still held: the page arrived without it
        await deliveries.expectWaiting(1, "the board's read is not waiting alone")

        // WHEN: the deliveries' report ends
        await deliveries.release()

        // THEN: the board shows the deliveries, and the grid its orders
        await expect(
          page.getByTestId('deliveries-board').getByText('Anchor chain', { exact: true })
        ).toBeVisible()
        await expect(
          page.getByRole('grid', { name: 'Orders' }).getByText('Harbour lamps', { exact: true })
        ).toBeVisible()
      } finally {
        await orders.release()
        await deliveries.release()
      }
    }
  )

  // DEC-1780 A2: a page sent in parts follows the same rule; its frame never
  // waits, past its draw, for more than A1's allowance for a read only an
  // island needs.
  test(
    "APP-SERVER-CAPACITY-CANCEL-017: on PostgreSQL a signed-in reader's page sent in parts shows its frame and its sections while a read only its board needs is still held, and the board shows the deliveries once that read ends",
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
      // GIVEN: the harbour desk under a one-minute guard, its harbourmaster
      // signed in, and a report holding every read of the deliveries
      const server = await startServerWithSchema(HARBOUR_DESK_APP, { env: PATIENT_GUARD })
      await seedOrders(executeQuery)
      await seedDeliveries(executeQuery)
      await createAuthenticatedUser({ email: 'harbourmaster@chandlery.example' })
      expect((await request.get('/api/tables/deliveries/records')).status()).toBe(200)
      const deliveries = await holdTable(server.databaseUrl!, 'deliveries')
      try {
        // WHEN: she opens the live desk, whose order cards are a section of
        // their own
        const opened = page.goto('/harbour-desk-live', { waitUntil: 'commit', timeout: 60_000 })
        await deliveries.expectWaiting(1, 'the page never read the deliveries for its board')

        // THEN: its heading and its order cards show while the board's read
        // is still held
        await expect(
          page.getByRole('heading', { name: 'Harbour desk', level: 1 }),
          'the frame waited for a read only its board needs'
        ).toBeVisible({ timeout: 20_000 })
        await expect(page.getByTestId('desk-order-card')).toHaveCount(ORDERS.length)
        await deliveries.expectWaiting(1, "the board's read is not waiting alone")

        // WHEN: the deliveries' report ends
        await deliveries.release()
        await opened

        // THEN: the board shows the deliveries
        await expect(
          page.getByTestId('deliveries-board').getByText('Anchor chain', { exact: true })
        ).toBeVisible()
      } finally {
        await deliveries.release()
      }
    }
  )

  // DEC-1780 A4 (a): a section drawn loading whose refill is refused busy
  // waits the Retry-After the refusal names, then asks again; a refusal counts
  // as one of its tries.
  test(
    'APP-SERVER-CAPACITY-CANCEL-018: a section drawn loading whose refill is refused busy asks again once the wait the refusal names has passed, and shows the orders',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the chandlery whose operator lets a silent request wait five
      // seconds (a page stops waiting for its reads three seconds in), and a
      // report holding every read of the orders
      const server = await startServerWithSchema(CHANDLERY_APP, { env: QUICK_GUARD })
      await seedOrders(executeQuery)
      await readOnceBeforeTheHold(request)
      const held = await holdTable(server.databaseUrl!, 'orders')
      // AND: the server answers the cards' first refill busy, with a one-second wait
      const refills: Request[] = []
      await page.route('**/order-cards', async (route) => {
        if (!isRegionsAsk(route.request())) return route.continue()
        refills.push(route.request())
        if (refills.length > 1) return route.continue()
        return route.fulfill({
          status: 503,
          headers: { 'Retry-After': '1', 'Content-Type': 'text/html; charset=utf-8' },
          body: '<!doctype html><html lang="en"><title>Busy</title></html>',
        })
      })
      try {
        // WHEN: a reader opens the order cards; they arrive loading
        const answer = await page.goto('/order-cards', { timeout: 30_000 })
        expect(answer?.status(), 'the page did not arrive').toBe(200)
        const cards = page.locator('#order-cards')
        await expect(cards).toHaveAttribute('aria-busy', 'true')
        // AND: their first refill is refused, and the report then ends
        await expect
          .poll(() => refills.length, { message: 'the cards never asked for their rows' })
          .toBeGreaterThanOrEqual(1)
        await held.release()

        // THEN: the cards ask again once the second has passed
        await expect
          .poll(() => refills.length, {
            message: 'the refused refill was never tried again',
            timeout: 15_000,
          })
          .toBeGreaterThanOrEqual(2)
        // AND: they show the orders, no longer busy
        await expect(page.getByTestId('order-card')).toHaveCount(ORDERS.length)
        await expect(cards).not.toHaveAttribute('aria-busy', 'true')
      } finally {
        await held.release()
      }
    }
  )

  // DEC-1780 A4 (b): a section still loading after its last refill ends in its
  // failure state: its alert with Retry, no longer busy.
  test(
    'APP-SERVER-CAPACITY-CANCEL-019: a section still loading after its last refill says it could not be loaded, with Retry, and is no longer busy; Retry shows the orders once the hold ends',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the chandlery whose operator lets a silent request wait five
      // seconds, and a report holding every read of the orders until said
      const server = await startServerWithSchema(CHANDLERY_APP, { env: QUICK_GUARD })
      await seedOrders(executeQuery)
      await readOnceBeforeTheHold(request)
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        // WHEN: a reader opens the order cards; they arrive loading
        const answer = await page.goto('/order-cards', { timeout: 30_000 })
        expect(answer?.status(), 'the page did not arrive').toBe(200)
        const cards = page.locator('#order-cards')
        await expect(cards).toHaveAttribute('aria-busy', 'true')

        // THEN: once every refill came back still loading, the cards say they
        // could not be loaded, with Retry, and are no longer busy
        await expect(
          cards.getByRole('alert'),
          'the section stayed loading after its last refill'
        ).toBeVisible({ timeout: 45_000 })
        await expect(cards).not.toHaveAttribute('aria-busy', 'true')
        const retry = cards
          .getByRole('link', { name: 'Retry' })
          .or(cards.getByRole('button', { name: 'Retry' }))
        await expect(retry).toBeVisible()

        // WHEN: the report ends and the reader presses Retry
        await held.release()
        await retry.click()

        // THEN: the cards show the orders
        await expect(page.getByTestId('order-card')).toHaveCount(ORDERS.length)
      } finally {
        await held.release()
      }
    }
  )

  // DEC-1780 A4 (c): a refill draws the sections drawn loading and nothing
  // else, whoever asks.
  test(
    "APP-SERVER-CAPACITY-CANCEL-020: a visitor's section drawn loading is drawn again alone: its refills never call another section's source again",
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the order desk, whose tide table reads an outside source once
      // per call, under a five-second guard, and a report holding the orders
      const tide = await startHeldSource([
        { label: 'High water 06:12' },
        { label: 'Low water 12:31' },
      ])
      try {
        const server = await startServerWithSchema(orderDeskApp(tide.url), { env: QUICK_GUARD })
        await seedOrders(executeQuery)
        await readOnceBeforeTheHold(request)
        const held = await holdTable(server.databaseUrl!, 'orders')
        const refills: Request[] = []
        page.on('request', (sent) => {
          if (isRegionsAsk(sent)) refills.push(sent)
        })
        try {
          // WHEN: a visitor opens the desk; the tide table is drawn, the order
          // cards arrive loading
          const answer = await page.goto('/order-desk', { timeout: 30_000 })
          expect(answer?.status(), 'the page did not arrive').toBe(200)
          await expect(
            page.getByTestId('tide-table').getByText('High water 06:12', { exact: true })
          ).toBeVisible()
          expect(tide.arrivals(), 'the page read its tide table more than once').toBe(1)
          await expect(page.locator('#desk-order-cards')).toHaveAttribute('aria-busy', 'true')
          // AND: the cards ask for their rows, and the report then ends
          await expect
            .poll(() => refills.length, { message: 'the cards never asked for their rows' })
            .toBeGreaterThanOrEqual(1)
          await held.release()
          await expect(page.getByTestId('desk-order-card')).toHaveCount(ORDERS.length)

          // THEN: no refill called the tide table's source again
          expect(tide.arrivals(), 'a refill of the order cards read the tide table again').toBe(1)
        } finally {
          await held.release()
        }
      } finally {
        await tide.close()
      }
    }
  )

  // DEC-1780 A5 (a): the busy page speaks the language of the address it
  // answers, else the language the reader chose, before the one her browser
  // asks for, as the app's pages rank them.
  test(
    'APP-SERVER-CAPACITY-CANCEL-021: a page load answered by the idle guard shows the busy page in the language its address names, else in the language the reader chose, before the language her browser asks for',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the chandlery in English and French, English by default, whose
      // operator lets a silent request wait two seconds, and a report holding
      // the orders
      const server = await startServerWithSchema(BILINGUAL_CHANDLERY_APP, {
        env: { ...LONG_DEADLINE, SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2' },
      })
      await seedOrders(executeQuery)
      await readOnceBeforeTheHold(request)
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        const busyPageFor = async (path: string, headers: Record<string, string>) => {
          const asked = request.get(path, {
            timeout: 30_000,
            maxRetries: 0,
            headers: { Accept: 'text/html', ...headers },
          })
          await held.expectWaiting(1, `the page draw of ${path} never read the orders`)
          const answer = await asked
          expect(answer.status(), 'the page was not answered by the idle guard').toBe(503)
          expect(answer.headers()['content-type'] ?? '').toContain('text/html')
          await held.expectWaiting(0, 'the read behind the busy page was not stopped')
          return answer.text()
        }
        const ENGLISH_BROWSER = { 'Accept-Language': 'en-GB,en;q=0.9' }

        // WHEN: a reader whose browser asks for English opens the French address
        const byAddress = await busyPageFor('/fr/orders', ENGLISH_BROWSER)
        // THEN: her busy page is in French
        expect(byAddress).toMatch(/<html[^>]*\slang="fr(?:-FR)?"/)
        expect(byAddress).not.toContain('This app is busy right now')

        // WHEN: a reader whose browser asks for English, who chose French on
        // this app, opens the unprefixed address
        const byChoice = await busyPageFor('/orders', {
          ...ENGLISH_BROWSER,
          Cookie: 'sovrium_language=fr',
        })
        // THEN: her busy page is in French
        expect(byChoice).toMatch(/<html[^>]*\slang="fr(?:-FR)?"/)
        expect(byChoice).not.toContain('This app is busy right now')
      } finally {
        await held.release()
      }
    }
  )

  // DEC-1780 A5 (b): the busy page's `lang` names the language of the words it
  // shows: in a language it has no words for, it speaks English and says so.
  test(
    'APP-SERVER-CAPACITY-CANCEL-022: a busy page in a language it has no words for shows its English words under lang="en", never under the language it could not speak',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the chandlery in German by default and English, whose operator
      // lets a silent request wait two seconds, and a report holding the orders
      const server = await startServerWithSchema(GERMAN_CHANDLERY_APP, {
        env: { ...LONG_DEADLINE, SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2' },
      })
      await seedOrders(executeQuery)
      await readOnceBeforeTheHold(request)
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        // WHEN: a reader whose browser asks for German opens the orders page
        const asked = request.get('/orders', {
          timeout: 30_000,
          maxRetries: 0,
          headers: { Accept: 'text/html', 'Accept-Language': 'de-DE,de;q=0.9' },
        })
        await held.expectWaiting(1, 'the page draw never read the orders')
        const answer = await asked
        expect(answer.status(), 'the page was not answered by the idle guard').toBe(503)
        const busy = await answer.text()

        // THEN: the busy page shows its English words, and says they are English
        expect(busy).toContain('This app is busy right now')
        expect(busy, 'English words were announced as German').toMatch(
          /<html[^>]*\slang="en(?:-GB)?"/
        )
      } finally {
        await held.release()
      }
    }
  )

  test(
    'APP-SERVER-CAPACITY-CANCEL-REGRESSION: readers who leave or wait too long stop costing the database, and a write already started is never lost',
    { tag: ['@regression', '@domain:infrastructure'] },
    async ({ page, startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
      // Eleven boots and three held reads of several seconds each: past the default three minutes under load.
      test.setTimeout(360_000)

      const server = await test.step('Setup: the chandlery and its orders', async () => {
        const started = await startServerWithSchema(CHANDLERY_APP, {
          env: { ...LONG_DEADLINE, SOVRIUM_METRICS_TOKEN: METRICS_TOKEN },
        })
        await seedOrders(executeQuery)
        return started
      })

      await test.step('APP-SERVER-CAPACITY-CANCEL-001: a read whose reader leaves is stopped in the database', async () => {
        const held = await holdTable(server.databaseUrl!, 'orders')
        try {
          const gaveUp = request.get('/api/tables/orders/records', { timeout: 8000 }).then(
            () => 'answered',
            (error: unknown) => String(error)
          )
          await held.expectWaiting(1, 'the read never reached the database')
          expect(await gaveUp).toMatch(/timeout/i)
          await held.expectWaiting(
            0,
            'the read kept waiting in the database after its reader left: the server did not stop it'
          )
        } finally {
          await held.release()
        }
      })

      await test.step('APP-SERVER-CAPACITY-CANCEL-006: a page whose reader leaves mid-draw stops its read and gives its turn back', async () => {
        await readOnceBeforeTheHold(request)
        const held = await holdTable(server.databaseUrl!, 'orders')
        try {
          const leaving = new AbortController()
          const gaveUp = fetch(`${server.url}/orders`, { signal: leaving.signal }).then(
            (answer) => `answered ${String(answer.status)}`,
            (error: unknown) => (error instanceof Error ? error.name : String(error))
          )
          await held.expectWaiting(1, 'the page draw never read the orders')
          leaving.abort()
          expect(await gaveUp, 'the page arrived before she left').toBe('AbortError')
          await held.expectWaiting(
            0,
            'the page draw kept reading after its reader left: a page is not stopped like an API read'
          )
          await expectNoRequestAtWork(request, 'the abandoned page kept its turn')
        } finally {
          await held.release()
        }
      })

      await test.step('APP-SERVER-CAPACITY-CANCEL-005: a second sort cancels the first read, and the grid shows the second', async () => {
        const readAhead = readAheadAnswered(page)
        await page.goto('/orders')
        const grid = page.getByRole('grid', { name: 'Orders' })
        await expect(grid.getByText('Harbour lamps', { exact: true })).toBeVisible()
        await readAhead
        const sent: Request[] = []
        const abandoned: Request[] = []
        page.on('request', (sentRequest) => {
          if (isCustomerSortRead(sentRequest)) sent.push(sentRequest)
        })
        page.on('requestfailed', (failed) => {
          if (isCustomerSortRead(failed)) abandoned.push(failed)
        })
        const held = await holdTable(server.databaseUrl!, 'orders')
        try {
          const header = page.getByRole('columnheader', { name: 'Customer' })
          await header.click()
          await held.expectWaiting(1, 'the first sort never reached the database')
          await header.click()
          await expect.poll(() => sent.length, { message: 'the second sort was not sent' }).toBe(2)
          await expect.poll(() => abandoned.length).toBe(1)
          expect(abandoned[0]).toBe(sent[0])
          await held.expectWaiting(1, 'the first sort kept running in the database')
          await held.release()
          await expect(header).toHaveAttribute('aria-sort', 'descending')
          await expect(grid.getByRole('row').nth(1)).toContainText('Omar Haddad')
        } finally {
          await held.release()
        }
      })

      await test.step('APP-SERVER-CAPACITY-CANCEL-009: a page whose server-drawn read is held arrives before the idle guard, its grid showing the rows once the hold ends', async () => {
        await readOnceBeforeTheHold(request)
        const held = await holdTable(server.databaseUrl!, 'orders')
        try {
          const opened = page.goto('/orders', { timeout: 30_000 })
          await held.expectWaiting(1, 'the page draw never read the orders')
          const answer = await opened
          expect(answer?.status(), 'the idle guard answered the page in its place').toBe(200)
          expect(answer?.headers()['content-type'] ?? '').toContain('text/html')
          const grid = page.getByRole('grid', { name: 'Orders' })
          await expect(grid).toBeVisible()
          // The grid reads its next page ahead once its rows show: waited for
          // here, so it never crosses into the next step's held reads
          const readAhead = readAheadAnswered(page)
          await held.release()
          await expect(grid.getByText('Harbour lamps', { exact: true })).toBeVisible()
          await readAhead
        } finally {
          await held.release()
        }
      })

      await test.step('APP-SERVER-CAPACITY-CANCEL-011: the grid of a page that arrived without a held read joins that read rather than starting a second statement', async () => {
        await readOnceBeforeTheHold(request)
        const held = await holdTable(server.databaseUrl!, 'orders')
        const gridReads = await holdNextPageReads(page)
        try {
          const opened = page.goto('/orders', { timeout: 30_000 })
          await held.expectWaiting(1, 'the page draw never read the orders')
          expect((await opened)?.status(), 'the page did not arrive').toBe(200)
          await expect
            .poll(() => gridReads.count(), { message: 'the grid never asked for its rows' })
            .toBeGreaterThanOrEqual(1)
          await held.expectWaiting(1, 'the read the page arrived without is not waiting alone')
          const leftOut = await held.waitingStatementStarts()
          const before = await requestsAtWork(request)
          await gridReads.release()
          await expect
            .poll(() => requestsAtWork(request), {
              message: "the server never worked on the grid's read",
            })
            .toBe(before + 1)
          const marker = request.get('/api/tables/orders/records?sort=customer:asc', {
            timeout: 30_000,
          })
          await expect
            .poll(() => held.waitingStatements(), {
              message: 'the marker never reached the database',
            })
            .toBeGreaterThanOrEqual(2)
          expect(
            await held.waitingStatements(),
            "the grid's read of the rows the page left out ran a second statement beside the one still running"
          ).toBe(2)
          expect(
            await held.waitingStatementStarts(),
            'the read the page arrived without was stopped and started again for the grid'
          ).toEqual(expect.arrayContaining([...leftOut]))
          const readAhead = readAheadAnswered(page)
          await held.release()
          await expect(
            page.getByRole('grid', { name: 'Orders' }).getByText('Harbour lamps', { exact: true })
          ).toBeVisible()
          expect((await marker).status()).toBe(200)
          await readAhead
        } finally {
          await held.release()
          await gridReads.dispose()
        }
      })

      await test.step('APP-SERVER-CAPACITY-CANCEL-015: server-drawn cards left unread arrive loading, then show the orders', async () => {
        await readOnceBeforeTheHold(request)
        const held = await holdTable(server.databaseUrl!, 'orders')
        const documents: Request[] = []
        const countDocument = (sent: Request): void => {
          if (sent.resourceType() === 'document') documents.push(sent)
        }
        page.on('request', countDocument)
        try {
          const opened = page.goto('/order-cards', { timeout: 30_000 })
          await held.expectWaiting(1, 'the page never read the orders for its cards')
          expect((await opened)?.status(), 'the idle guard answered the page in its place').toBe(
            200
          )
          const cards = page.locator('#order-cards')
          await expect(cards).toBeAttached()
          await expect(
            cards.getByRole('alert'),
            'a read the page only stopped waiting for was drawn as a failed read'
          ).toHaveCount(0)
          await expect(page.getByTestId('order-card')).toHaveCount(0)
          await held.release()
          await expect(page.getByTestId('order-card')).toHaveCount(ORDERS.length)
          await expect(page.getByTestId('order-card').getByText('Harbour lamps')).toBeVisible()
          expect(documents, 'the page was loaded again to show the cards').toHaveLength(1)
        } finally {
          await held.release()
          page.off('request', countDocument)
        }
      })

      await test.step('APP-SERVER-CAPACITY-CANCEL-002: a write already started is stored', async () => {
        const held = await holdTable(server.databaseUrl!, 'orders')
        try {
          const gaveUp = request
            .post('/api/tables/orders/records', {
              data: { fields: { item: 'Storm lantern', customer: 'Lena Varga' } },
              timeout: 8000,
            })
            .then(
              () => 'answered',
              (error: unknown) => String(error)
            )
          await held.expectWaiting(1, 'the write never reached the database')
          expect(await gaveUp).toMatch(/timeout/i)
          await held.release()
          await expect
            .poll(
              async () =>
                (
                  await executeQuery(
                    "SELECT count(*)::int AS n FROM orders WHERE item = 'Storm lantern'"
                  )
                ).rows[0]?.n,
              { message: 'a write already started was lost when its reader left' }
            )
            .toBe(1)
        } finally {
          await held.release()
        }
      })

      await test.step('APP-SERVER-CAPACITY-CANCEL-003: with no statement timeout set, the deadline answers 504 and stops the statement', async () => {
        const shortDeadline = await startServerWithSchema(CHANDLERY_APP, {
          env: { API_TIMEOUT_MS: '3000' },
          freshDatabase: true,
        })
        await seedOrders(executeQuery)
        const held = await holdTable(shortDeadline.databaseUrl!, 'orders')
        try {
          const answer = await request.get('/api/tables/orders/records', { timeout: 30_000 })
          expect(answer.status()).toBe(504)
          expect(await answer.json()).toMatchObject({ code: 'GATEWAY_TIMEOUT' })
          await held.expectWaiting(
            0,
            'the statement outlived its request: no default statement timeout equal to the deadline'
          )
        } finally {
          await held.release()
        }
      })

      await test.step('APP-SERVER-CAPACITY-CANCEL-004: a read past DATABASE_STATEMENT_TIMEOUT_MS is answered with the deadline envelope', async () => {
        const capped = await startServerWithSchema(CHANDLERY_APP, {
          env: { ...LONG_DEADLINE, DATABASE_STATEMENT_TIMEOUT_MS: '2000' },
          freshDatabase: true,
        })
        await seedOrders(executeQuery)
        const held = await holdTable(capped.databaseUrl!, 'orders')
        try {
          const answer = await request.get('/api/tables/orders/records', { timeout: 30_000 })
          expect(answer.status()).toBe(504)
          const text = await answer.text()
          expect(JSON.parse(text)).toMatchObject({ success: false, code: 'GATEWAY_TIMEOUT' })
          expect(text).not.toMatch(/statement timeout|canceling statement|57014|orders/i)
          await held.expectWaiting(0, 'the cancelled statement is still waiting')
        } finally {
          await held.release()
        }
      })

      await test.step('APP-SERVER-CAPACITY-CANCEL-007: a page whose planned read outlives the deadline still arrives, and that read is stopped', async () => {
        const shortDeadline = await startServerWithSchema(CHANDLERY_APP, {
          env: { API_TIMEOUT_MS: '3000', SOVRIUM_METRICS_TOKEN: METRICS_TOKEN },
          freshDatabase: true,
        })
        await seedOrders(executeQuery)
        await readOnceBeforeTheHold(request)
        const held = await holdTable(shortDeadline.databaseUrl!, 'orders')
        try {
          const asked = request.get('/orders', { timeout: 30_000, maxRetries: 0 })
          await held.expectWaiting(1, 'the page draw never read the orders')
          const answer = await asked
          expect(answer.status(), 'the page did not arrive').toBe(200)
          expect(answer.headers()['content-type'] ?? '').toContain('text/html')
          await held.expectWaiting(
            0,
            'the read the page stopped waiting for runs on for nobody: a page draw has no statement bound'
          )
          await expectNoRequestAtWork(request, 'the page kept its turn after it was answered')
        } finally {
          await held.release()
        }
      })

      await test.step('APP-SERVER-CAPACITY-CANCEL-008: past the idle guard an API read and a page are answered 503 and stop their reads', async () => {
        const guarded = await startServerWithSchema(CHANDLERY_APP, {
          env: {
            ...LONG_DEADLINE,
            SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2',
            SOVRIUM_METRICS_TOKEN: METRICS_TOKEN,
          },
          freshDatabase: true,
        })
        await seedOrders(executeQuery)
        await readOnceBeforeTheHold(request)
        const held = await holdTable(guarded.databaseUrl!, 'orders')
        try {
          for (const path of ['/api/tables/orders/records', '/orders']) {
            const asked = request.get(path, { timeout: 30_000, maxRetries: 0 })
            await held.expectWaiting(1, `${path} never read the orders`)
            const answer = await asked
            expect(answer.status(), `${path} was not answered by the idle guard`).toBe(503)
            expect(answer.headers()['retry-after'] ?? '').toMatch(/^\d+$/)
            await held.expectWaiting(
              0,
              `${path} kept reading after the idle guard answered: a read nobody receives runs to its deadline`
            )
            await expectNoRequestAtWork(request, `${path} kept its turn after it was answered`)
          }
        } finally {
          await held.release()
        }
      })

      await test.step('APP-SERVER-CAPACITY-CANCEL-012: a page load answered by the idle guard shows the busy page with its wait', async () => {
        const guarded = await startServerWithSchema(CHANDLERY_APP, {
          env: {
            ...LONG_DEADLINE,
            SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2',
            SOVRIUM_METRICS_TOKEN: METRICS_TOKEN,
          },
          reuseIfSame: true,
        })
        await readOnceBeforeTheHold(request)
        const held = await holdTable(guarded.databaseUrl!, 'orders')
        try {
          const asked = request.get('/orders', {
            timeout: 30_000,
            maxRetries: 0,
            headers: { Accept: 'text/html', 'Accept-Language': 'en-GB,en;q=0.8' },
          })
          await held.expectWaiting(1, 'the page draw never read the orders')
          const answer = await asked
          expect(answer.status(), 'the page was not answered by the idle guard').toBe(503)
          expect(answer.headers()['retry-after'] ?? '').toMatch(/^\d+$/)
          expect(answer.headers()['content-type'] ?? '').toContain('text/html')
          expect(await answer.text()).toContain('This app is busy right now')
        } finally {
          await held.release()
        }
      })

      await test.step('APP-SERVER-CAPACITY-CANCEL-013: a page load answered by the idle guard shows the busy page in the reader’s language when the app has it, its default language otherwise', async () => {
        const bilingual = await startServerWithSchema(BILINGUAL_CHANDLERY_APP, {
          env: { ...LONG_DEADLINE, SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2' },
          freshDatabase: true,
        })
        await seedOrders(executeQuery)
        await readOnceBeforeTheHold(request)
        const held = await holdTable(bilingual.databaseUrl!, 'orders')
        try {
          const busyPageFor = async (acceptLanguage: string) => {
            const asked = request.get('/orders', {
              timeout: 30_000,
              maxRetries: 0,
              headers: { Accept: 'text/html', 'Accept-Language': acceptLanguage },
            })
            await held.expectWaiting(1, 'the page draw never read the orders')
            const answer = await asked
            expect(answer.status(), 'the page was not answered by the idle guard').toBe(503)
            expect(answer.headers()['content-type'] ?? '').toContain('text/html')
            await held.expectWaiting(0, 'the read behind the busy page was not stopped')
            return answer.text()
          }
          const french = await busyPageFor('fr-FR,fr;q=0.9,en;q=0.5')
          expect(french).toMatch(/<html[^>]*\slang="fr(?:-FR)?"/)
          expect(french).not.toContain('This app is busy right now')
          const german = await busyPageFor('de-DE,de;q=0.9')
          expect(german).toMatch(/<html[^>]*\slang="en(?:-GB)?"/)
          expect(german).toContain('This app is busy right now')
        } finally {
          await held.release()
        }
      })

      await test.step('APP-SERVER-CAPACITY-CANCEL-021: the busy page speaks the language of its address, else the language the reader chose, before her browser’s', async () => {
        const bilingual = await startServerWithSchema(BILINGUAL_CHANDLERY_APP, {
          env: { ...LONG_DEADLINE, SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2' },
          reuseIfSame: true,
        })
        await readOnceBeforeTheHold(request)
        const held = await holdTable(bilingual.databaseUrl!, 'orders')
        try {
          const busyPageFor = async (path: string, headers: Record<string, string>) => {
            const asked = request.get(path, {
              timeout: 30_000,
              maxRetries: 0,
              headers: { Accept: 'text/html', ...headers },
            })
            await held.expectWaiting(1, `the page draw of ${path} never read the orders`)
            const answer = await asked
            expect(answer.status(), 'the page was not answered by the idle guard').toBe(503)
            expect(answer.headers()['content-type'] ?? '').toContain('text/html')
            await held.expectWaiting(0, 'the read behind the busy page was not stopped')
            return answer.text()
          }
          const ENGLISH_BROWSER = { 'Accept-Language': 'en-GB,en;q=0.9' }
          const byAddress = await busyPageFor('/fr/orders', ENGLISH_BROWSER)
          expect(byAddress).toMatch(/<html[^>]*\slang="fr(?:-FR)?"/)
          expect(byAddress).not.toContain('This app is busy right now')
          const byChoice = await busyPageFor('/orders', {
            ...ENGLISH_BROWSER,
            Cookie: 'sovrium_language=fr',
          })
          expect(byChoice).toMatch(/<html[^>]*\slang="fr(?:-FR)?"/)
          expect(byChoice).not.toContain('This app is busy right now')
        } finally {
          await held.release()
        }
      })

      await test.step('APP-SERVER-CAPACITY-CANCEL-010: with DATABASE_STATEMENT_TIMEOUT_MS set, an API read and a page answered by the idle guard still stop their reads', async () => {
        const capped = await startServerWithSchema(CHANDLERY_APP, {
          env: {
            ...LONG_DEADLINE,
            DATABASE_STATEMENT_TIMEOUT_MS: '40000',
            SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2',
            SOVRIUM_METRICS_TOKEN: METRICS_TOKEN,
          },
          freshDatabase: true,
        })
        await seedOrders(executeQuery)
        await readOnceBeforeTheHold(request)
        const held = await holdTable(capped.databaseUrl!, 'orders')
        try {
          for (const path of ['/api/tables/orders/records', '/orders']) {
            const asked = request.get(path, { timeout: 30_000, maxRetries: 0 })
            await held.expectWaiting(1, `${path} never read the orders`)
            const answer = await asked
            expect(answer.status(), `${path} was not answered by the idle guard`).toBe(503)
            expect(answer.headers()['retry-after'] ?? '').toMatch(/^\d+$/)
            await held.expectWaiting(
              0,
              `${path} kept reading after the idle guard answered: with a statement timeout set, a read nobody receives runs to that timeout`
            )
            await expectNoRequestAtWork(request, `${path} kept its turn after it was answered`)
          }
        } finally {
          await held.release()
        }
      })

      await test.step('APP-SERVER-CAPACITY-CANCEL-014: a page whose only held read feeds its board’s data block arrives without waiting for it, and the board’s own read joins it', async () => {
        const patient = await startServerWithSchema(CHANDLERY_APP, {
          env: {
            API_TIMEOUT_MS: '120000',
            SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '60',
            SOVRIUM_METRICS_TOKEN: METRICS_TOKEN,
          },
          freshDatabase: true,
        })
        await seedOrders(executeQuery)
        await readOnceBeforeTheHold(request)
        const held = await holdTable(patient.databaseUrl!, 'orders')
        const boardReads = await holdNextPageReads(page)
        const documents: Request[] = []
        const countDocument = (sent: Request): void => {
          if (sent.resourceType() === 'document') documents.push(sent)
        }
        page.on('request', countDocument)
        try {
          const opened = page.goto('/orders-board', { timeout: 20_000 })
          await held.expectWaiting(1, 'the page never read the orders for its board')
          const answer = await opened
          expect(answer?.status(), 'the page did not arrive').toBe(200)
          expect(answer?.headers()['content-type'] ?? '').toContain('text/html')
          await held.expectWaiting(1, 'the read the page arrived without is not waiting alone')
          const leftOut = await held.waitingStatementStarts()
          await expect
            .poll(() => boardReads.count(), { message: 'the board never asked for its orders' })
            .toBeGreaterThanOrEqual(1)
          const before = await requestsAtWork(request)
          await boardReads.release()
          await expect
            .poll(() => requestsAtWork(request), {
              message: "the server never worked on the board's read",
            })
            .toBe(before + 1)
          const marker = request.get('/api/tables/orders/records?sort=customer:asc', {
            timeout: 60_000,
          })
          await expect
            .poll(() => held.waitingStatements(), {
              message: 'the marker never reached the database',
            })
            .toBeGreaterThanOrEqual(2)
          expect(
            await held.waitingStatements(),
            "the board's read ran a second statement beside the one still running"
          ).toBe(2)
          expect(
            await held.waitingStatementStarts(),
            'the read the page arrived without was stopped and started again for the board'
          ).toEqual(expect.arrayContaining([...leftOut]))
          await held.release()
          await expect(
            page.getByTestId('orders-board').getByText('Harbour lamps', { exact: true })
          ).toBeVisible()
          expect((await marker).status()).toBe(200)
          expect(documents, 'the page was loaded again to show the board').toHaveLength(1)
        } finally {
          await held.release()
          page.off('request', countDocument)
          await boardReads.dispose()
        }
      })

      await test.step('APP-SERVER-CAPACITY-CANCEL-018: a section drawn loading whose refill is refused busy asks again once the wait the refusal names has passed', async () => {
        const quick = await startServerWithSchema(CHANDLERY_APP, {
          env: QUICK_GUARD,
          freshDatabase: true,
        })
        await seedOrders(executeQuery)
        await readOnceBeforeTheHold(request)
        const held = await holdTable(quick.databaseUrl!, 'orders')
        const refills: Request[] = []
        const refuseFirstRefill = async (route: Route): Promise<void> => {
          if (!isRegionsAsk(route.request())) return route.continue()
          refills.push(route.request())
          if (refills.length > 1) return route.continue()
          return route.fulfill({
            status: 503,
            headers: { 'Retry-After': '1', 'Content-Type': 'text/html; charset=utf-8' },
            body: '<!doctype html><html lang="en"><title>Busy</title></html>',
          })
        }
        await page.route('**/order-cards', refuseFirstRefill)
        try {
          const answer = await page.goto('/order-cards', { timeout: 30_000 })
          expect(answer?.status(), 'the page did not arrive').toBe(200)
          const cards = page.locator('#order-cards')
          await expect(cards).toHaveAttribute('aria-busy', 'true')
          await expect
            .poll(() => refills.length, { message: 'the cards never asked for their rows' })
            .toBeGreaterThanOrEqual(1)
          await held.release()
          await expect
            .poll(() => refills.length, {
              message: 'the refused refill was never tried again',
              timeout: 15_000,
            })
            .toBeGreaterThanOrEqual(2)
          await expect(page.getByTestId('order-card')).toHaveCount(ORDERS.length)
          await expect(cards).not.toHaveAttribute('aria-busy', 'true')
        } finally {
          await held.release()
          await page.unroute('**/order-cards', refuseFirstRefill)
        }
      })

      await test.step('APP-SERVER-CAPACITY-CANCEL-019: a section still loading after its last refill says it could not be loaded, with Retry; Retry shows the orders once the hold ends', async () => {
        const quick = await startServerWithSchema(CHANDLERY_APP, {
          env: QUICK_GUARD,
          reuseIfSame: true,
        })
        await readOnceBeforeTheHold(request)
        const held = await holdTable(quick.databaseUrl!, 'orders')
        try {
          const answer = await page.goto('/order-cards', { timeout: 30_000 })
          expect(answer?.status(), 'the page did not arrive').toBe(200)
          const cards = page.locator('#order-cards')
          await expect(cards).toHaveAttribute('aria-busy', 'true')
          await expect(
            cards.getByRole('alert'),
            'the section stayed loading after its last refill'
          ).toBeVisible({ timeout: 45_000 })
          await expect(cards).not.toHaveAttribute('aria-busy', 'true')
          const retry = cards
            .getByRole('link', { name: 'Retry' })
            .or(cards.getByRole('button', { name: 'Retry' }))
          await expect(retry).toBeVisible()
          await held.release()
          await retry.click()
          await expect(page.getByTestId('order-card')).toHaveCount(ORDERS.length)
        } finally {
          await held.release()
        }
      })

      await test.step("APP-SERVER-CAPACITY-CANCEL-020: a visitor's section drawn loading is drawn again alone: its refills never call another section's source again", async () => {
        const tide = await startHeldSource([
          { label: 'High water 06:12' },
          { label: 'Low water 12:31' },
        ])
        try {
          const desk = await startServerWithSchema(orderDeskApp(tide.url), {
            env: QUICK_GUARD,
            freshDatabase: true,
          })
          await seedOrders(executeQuery)
          await readOnceBeforeTheHold(request)
          const held = await holdTable(desk.databaseUrl!, 'orders')
          const refills: Request[] = []
          const countRefill = (sent: Request): void => {
            if (isRegionsAsk(sent)) refills.push(sent)
          }
          page.on('request', countRefill)
          try {
            const answer = await page.goto('/order-desk', { timeout: 30_000 })
            expect(answer?.status(), 'the page did not arrive').toBe(200)
            await expect(
              page.getByTestId('tide-table').getByText('High water 06:12', { exact: true })
            ).toBeVisible()
            expect(tide.arrivals(), 'the page read its tide table more than once').toBe(1)
            await expect(page.locator('#desk-order-cards')).toHaveAttribute('aria-busy', 'true')
            await expect
              .poll(() => refills.length, { message: 'the cards never asked for their rows' })
              .toBeGreaterThanOrEqual(1)
            await held.release()
            await expect(page.getByTestId('desk-order-card')).toHaveCount(ORDERS.length)
            expect(tide.arrivals(), 'a refill of the order cards read the tide table again').toBe(1)
          } finally {
            await held.release()
            page.off('request', countRefill)
          }
        } finally {
          await tide.close()
        }
      })

      await test.step('APP-SERVER-CAPACITY-CANCEL-022: a busy page in a language it has no words for shows its English words under lang="en"', async () => {
        const german = await startServerWithSchema(GERMAN_CHANDLERY_APP, {
          env: { ...LONG_DEADLINE, SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '2' },
          freshDatabase: true,
        })
        await seedOrders(executeQuery)
        await readOnceBeforeTheHold(request)
        const held = await holdTable(german.databaseUrl!, 'orders')
        try {
          const asked = request.get('/orders', {
            timeout: 30_000,
            maxRetries: 0,
            headers: { Accept: 'text/html', 'Accept-Language': 'de-DE,de;q=0.9' },
          })
          await held.expectWaiting(1, 'the page draw never read the orders')
          const answer = await asked
          expect(answer.status(), 'the page was not answered by the idle guard').toBe(503)
          const busy = await answer.text()
          expect(busy).toContain('This app is busy right now')
          expect(busy, 'English words were announced as German').toMatch(
            /<html[^>]*\slang="en(?:-GB)?"/
          )
        } finally {
          await held.release()
        }
      })

      // The harbour desk last: its harbourmaster signs in for -017, and the page stays hers.
      await test.step('APP-SERVER-CAPACITY-CANCEL-016: a page whose draw was slow arrives once its drawn parts are drawn, never as long again for a read only its board needs', async () => {
        const desk = await startServerWithSchema(HARBOUR_DESK_APP, {
          env: PATIENT_GUARD,
          freshDatabase: true,
        })
        await seedOrders(executeQuery)
        await seedDeliveries(executeQuery)
        await readOnceBeforeTheHold(request)
        expect((await request.get('/api/tables/deliveries/records')).status()).toBe(200)
        const orders = await holdTable(desk.databaseUrl!, 'orders')
        const deliveries = await holdTable(desk.databaseUrl!, 'deliveries')
        try {
          const opened = page.goto('/harbour-desk', { timeout: 60_000 })
          await orders.expectWaiting(1, 'the page never read the orders for its grid')
          await page.waitForTimeout(SLOW_DRAW_MS)
          await orders.release()
          expect(
            await settledWithin(opened, ARRIVAL_BOUND_MS),
            'the page waited, past its slow draw, as long again for a read only its board needs'
          ).toBe(true)
          expect((await opened)?.status(), 'the page did not arrive').toBe(200)
          await deliveries.expectWaiting(1, "the board's read is not waiting alone")
          await deliveries.release()
          await expect(
            page.getByTestId('deliveries-board').getByText('Anchor chain', { exact: true })
          ).toBeVisible()
          await expect(
            page.getByRole('grid', { name: 'Orders' }).getByText('Harbour lamps', { exact: true })
          ).toBeVisible()
        } finally {
          await orders.release()
          await deliveries.release()
        }
      })

      await test.step("APP-SERVER-CAPACITY-CANCEL-017: a signed-in reader's page sent in parts shows its frame and its sections while a read only its board needs is still held", async () => {
        const desk = await startServerWithSchema(HARBOUR_DESK_APP, {
          env: PATIENT_GUARD,
          reuseIfSame: true,
        })
        await createAuthenticatedUser({ email: 'harbourmaster@chandlery.example' })
        expect((await request.get('/api/tables/deliveries/records')).status()).toBe(200)
        const deliveries = await holdTable(desk.databaseUrl!, 'deliveries')
        try {
          const opened = page.goto('/harbour-desk-live', { waitUntil: 'commit', timeout: 60_000 })
          await deliveries.expectWaiting(1, 'the page never read the deliveries for its board')
          await expect(
            page.getByRole('heading', { name: 'Harbour desk', level: 1 }),
            'the frame waited for a read only its board needs'
          ).toBeVisible({ timeout: 20_000 })
          await expect(page.getByTestId('desk-order-card')).toHaveCount(ORDERS.length)
          await deliveries.expectWaiting(1, "the board's read is not waiting alone")
          await deliveries.release()
          await opened
          await expect(
            page.getByTestId('deliveries-board').getByText('Anchor chain', { exact: true })
          ).toBeVisible()
        } finally {
          await deliveries.release()
        }
      })
    }
  )
})
