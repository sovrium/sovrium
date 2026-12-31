/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'
import { countRunsByName } from '@/specs/fixtures/automations'
import { waitForIslandReady } from '@/specs/fixtures/island'
import {
  asBearer,
  buildMcpRequestBody,
  buildMcpRequestHeaders,
  discoverMcpResourceIdentifier,
} from '@/specs/fixtures/mcp'
import { generatePkcePair, type OAuthTestHelper } from '@/specs/fixtures/oauth'
import { holdTable, liveReadHeaders, type HeldTable } from '@/specs/helpers/held-database-reads'
import type {
  APIRequestContext,
  APIResponse,
  Page,
  Request,
  Response as PageResponse,
  Route,
} from '@playwright/test'

/**
 * E2E Tests for the busy answer: past its capacity an instance refuses the
 * excess at once, serves the reader's own action first, and recovers by itself.
 *
 * Source story: docs/user-stories/as-developer/infrastructure/server-capacity.md
 *   → US-INFRASTRUCTURE-SERVER-CAPACITY-BUSY-ANSWER
 * Decision: DEC-1766; ADR-073 D3; rules SC2.1 to SC2.3, DL4.8
 * Schema: none (operator env vars `SOVRIUM_MAX_ACTIVE_REQUESTS`,
 * `SOVRIUM_MAX_QUEUED_REQUESTS`; no config key, ADR-069)
 *
 * HOW THE INSTANCE IS KEPT BUSY. The capacity is set to one request at work
 * and the spec holds that one read inside PostgreSQL behind a table lock taken
 * by its own connection (`specs/helpers/held-database-reads.ts`). Nothing is
 * timed: the lock keeps the instance busy until the spec releases it, and
 * "answered at once" means answered while the lock is still held.
 *
 * WHY POSTGRESQL. A SQLite read cannot be held from outside the server in WAL
 * mode. Admission sits in front of the database and is the same on both
 * engines; its unit contracts cover the rest.
 *
 * WHY SPAWN. The capacity variables are read once at boot.
 *
 * NO SNAPSHOT ASSERTIONS. Statuses, headers, roles, text and counts only.
 */

test.use({ serverMode: 'spawn' })

const FULL_ACCESS = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

/** The harbour shop's twelve orders, so a grid paged by five reads its sorts from the server. */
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

const SHOP_APP = {
  name: 'harbour-shop-busy-answer',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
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
      meta: { lang: 'en-GB', title: 'Orders', description: 'The orders of the harbour shop' },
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
      name: 'orders-feed',
      path: '/orders-feed',
      meta: {
        lang: 'en-GB',
        title: 'Order feed',
        description: 'The latest orders, five at a time',
      },
      components: [
        {
          type: 'list',
          props: { 'data-testid': 'order-feed' },
          dataSource: { table: 'orders', sort: [{ field: 'item', direction: 'asc' }], limit: 5 },
          listDisplay: { itemTemplate: { title: '$record.item' }, loadMore: 'button' },
        },
      ],
    },
  ],
} as const

/** The harbour shop in English and French, English by default. */
const BILINGUAL_SHOP_APP = {
  ...SHOP_APP,
  name: 'harbour-shop-busy-answer-bilingual',
  languages: {
    default: 'en',
    supported: [
      { code: 'en', locale: 'en-GB', label: 'English', direction: 'ltr' },
      { code: 'fr', locale: 'fr-FR', label: 'Français', direction: 'ltr' },
    ],
  },
} as const

/** The operator's scrape token, so a spec can read how many requests wait. */
const METRICS_TOKEN = 'harbour-shop-metrics-token-0123456789abcdef'

/** The bearer token of the shop's orders mail relay. */
const ORDERS_RELAY_TOKEN = 'relay-4c8e1f2a9b7d-harbour-shop-orders'

/** An automation step that only says it ran. */
const NOTE_RUN = {
  name: 'note',
  type: 'code',
  operator: 'runTypescript',
  props: { code: 'async function execute() { return { ok: true } }' },
} as const

/**
 * The harbour shop and the machines that talk to it: its supplier's delivery
 * webhook (public: no credential), the relay that hands over the orders
 * mailbox, and the receivers of its own logs and error reports.
 */
const MACHINE_SHOP_APP = {
  ...SHOP_APP,
  name: 'harbour-shop-busy-answer-machines',
  env: [
    {
      key: 'ORDERS_MAIL_TOKEN',
      description: 'Bearer token of the orders mail relay',
      required: true,
    },
  ],
  tables: [
    ...SHOP_APP.tables,
    {
      id: 2,
      name: 'senders',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'ingest_key', type: 'single-line-text' },
      ],
      permissions: FULL_ACCESS,
    },
  ],
  automations: [
    {
      name: 'delivery-arrived',
      trigger: { type: 'webhook', method: 'POST' },
      actions: [
        {
          name: 'recordDelivery',
          type: 'record',
          operator: 'create',
          props: {
            table: 'orders',
            data: {
              item: '{{trigger.data.body.item}}',
              customer: '{{trigger.data.body.customer}}',
            },
          },
        },
      ],
    },
    {
      name: 'orders-inbox',
      trigger: { type: 'email', source: { type: 'relay', token: '$env.ORDERS_MAIL_TOKEN' } },
      actions: [
        {
          name: 'fileOrder',
          type: 'record',
          operator: 'create',
          props: {
            table: 'orders',
            data: { item: '{{trigger.data.subject}}', customer: '{{trigger.data.from.name}}' },
          },
        },
      ],
    },
    {
      name: 'shop-logs',
      trigger: {
        type: 'webhook',
        method: 'POST',
        protocol: 'otlp-logs',
        auth: { type: 'projectKey', table: 'senders', keyField: 'ingest_key' },
      },
      actions: [NOTE_RUN],
    },
    {
      name: 'shop-errors',
      trigger: {
        type: 'webhook',
        method: 'POST',
        protocol: 'sentry',
        auth: { type: 'projectKey', table: 'senders', keyField: 'ingest_key' },
      },
      actions: [NOTE_RUN],
    },
  ],
} as const

/** What the machine shop boots with: the relay's token and the app's own sender. */
const MACHINE_ENV = {
  ORDERS_MAIL_TOKEN: ORDERS_RELAY_TOKEN,
  SMTP_FROM: 'orders@harbour-shop.test',
} as const

/**
 * The harbour shop with an order file: a summary, then a tab set that is an
 * address, whose Orders panel lists the orders and is read only once opened.
 */
const TABBED_SHOP_APP = {
  ...SHOP_APP,
  name: 'harbour-shop-busy-answer-tabs',
  pages: [
    ...SHOP_APP.pages,
    {
      name: 'order-file',
      path: '/order-file',
      meta: { lang: 'en-GB', title: 'Order file', description: 'The order file of the shop' },
      query: { tab: { default: 'summary', enum: ['summary', 'orders'] } },
      components: [
        {
          type: 'tabs',
          defaultTab: '$query.tab',
          panels: [
            { id: 'summary', label: 'Summary' },
            { id: 'orders', label: 'Orders' },
          ],
          children: [
            {
              type: 'text',
              element: 'p',
              props: { 'data-testid': 'file-summary' },
              content: 'Twelve orders for the spring fit-out of the north quay.',
            },
            {
              type: 'list',
              props: { 'data-testid': 'file-orders' },
              dataSource: { table: 'orders', sort: [{ field: 'item', direction: 'asc' }] },
              children: [{ type: 'text', content: '$record.item' }],
            },
          ],
        },
      ],
    },
  ],
} as const

/** The harbour shop with API keys, so its MCP endpoint can be enabled. */
const MCP_SHOP_APP = {
  ...SHOP_APP,
  name: 'harbour-shop-busy-answer-mcp',
  auth: { strategies: [{ type: 'emailAndPassword' }], apiKeys: true },
} as const

/** The MCP endpoint at its default `/mcp`, its tokens signed by this server. */
const MCP_ENV = { MCP_ENABLED: 'true', MCP_AUTH_STRATEGY: 'oauth2' } as const

/** One request at work, and `queued` more allowed to wait. */
const capacity = (queued: number): Record<string, string> => ({
  SOVRIUM_MAX_ACTIVE_REQUESTS: '1',
  SOVRIUM_MAX_QUEUED_REQUESTS: String(queued),
})

type ExecuteQuery = (sql: string) => Promise<unknown>

const seedOrders = async (executeQuery: ExecuteQuery): Promise<void> => {
  const values = ORDERS.map(([item, customer]) => `('${item}', '${customer}')`).join(', ')
  await executeQuery(`INSERT INTO orders (item, customer) VALUES ${values}`)
}

/**
 * The busy answer as the API states it: `503`, a whole number of seconds of at
 * least one in `Retry-After`, and the API error envelope saying busy.
 */
const expectBusyApiAnswer = async (response: APIResponse): Promise<void> => {
  expect(response.status(), 'the request was not answered busy').toBe(503)
  const retryAfter = response.headers()['retry-after']
  expect(retryAfter, 'a busy answer without Retry-After tells the reader nothing').toMatch(/^\d+$/)
  expect(Number(retryAfter)).toBeGreaterThanOrEqual(1)
  const body = (await response.json()) as { error?: string; code?: string; success?: boolean }
  expect(body).toMatchObject({ success: false, error: 'busy', code: 'SERVICE_UNAVAILABLE' })
}

/**
 * Start one read of the orders and wait until it is held by the lock: the
 * instance is now busy. The read is handed back still running, inside an
 * object: an async function returning the promise itself would adopt it, and
 * the caller would wait for the read the lock holds.
 *
 * The read carries a generation floor ({@link liveReadHeaders}): the same read
 * by the same signed-in reader earlier on this boot is kept and would answer
 * this one from memory, so it would never reach the lock. With the floor it is
 * read live and keeps nothing, and admission treats it as the same read
 * without it.
 */
const occupyWithHeldRead = async (
  request: {
    get: (
      url: string,
      options?: { timeout?: number; headers?: Record<string, string> }
    ) => Promise<APIResponse>
  },
  held: HeldTable
): Promise<{ readonly admitted: Promise<APIResponse> }> => {
  const admitted = request.get(`/api/tables/orders/records?limit=${String(ORDERS.length)}`, {
    timeout: 60_000,
    headers: liveReadHeaders('orders'),
  })
  await held.expectWaiting(1, 'the first read never reached the database')
  return { admitted }
}

/**
 * Wait until `count` requests wait their turn, as the operator's scrape says
 * (`http_admission_queued`, every class): what arrived first is then known,
 * without a clock.
 */
const expectQueued = async (request: APIRequestContext, count: number): Promise<void> => {
  await expect
    .poll(
      async () => {
        const scrape = await request.get('/api/metrics', {
          headers: { Authorization: `Bearer ${METRICS_TOKEN}` },
          timeout: 10_000,
        })
        const text = await scrape.text()
        return [...text.matchAll(/^http_admission_queued\{[^}]*\}\s+(\d+)/gm)].reduce(
          (sum, match) => sum + Number(match[1]),
          0
        )
      },
      { message: `${String(count)} request(s) never waited their turn` }
    )
    .toBe(count)
}

/** The sum of a series' samples in the operator's scrape, every label alike. */
const scrapeSum = async (request: APIRequestContext, name: string): Promise<number> => {
  const scrape = await request.get('/api/metrics', {
    headers: { Authorization: `Bearer ${METRICS_TOKEN}` },
    timeout: 10_000,
  })
  return [...(await scrape.text()).matchAll(new RegExp(`^${name}(?:\\{[^}]*\\})?\\s+(\\d+)`, 'gm'))]
    .map((match) => Number(match[1]))
    .reduce((sum, value) => sum + value, 0)
}

/** Which of two requests in flight is answered first. */
const firstAnswered = (
  candidates: Readonly<Record<string, Promise<APIResponse>>>
): Promise<string> =>
  Promise.race(Object.entries(candidates).map(([name, answer]) => answer.then(() => name)))

/** Whether `request` is a read of the orders' second page, alone or inside a batch. */
const isSecondPageRead = (request: Request): boolean => {
  const { pathname } = new URL(request.url())
  const text = decodeURIComponent(`${request.url()} ${request.postData() ?? ''}`)
  const readsOrders =
    (request.method() === 'GET' && pathname.startsWith('/api/tables/orders/')) ||
    (request.method() === 'POST' &&
      pathname === '/api/reads' &&
      text.includes('/api/tables/orders/'))
  return readsOrders && /[?&]page=2(?:&|$|")/.test(text)
}

/** Whether `request` is a read of the orders sorted by customer, alone or inside a batch. */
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
 * Give a page whose clock was just moved real time to send what its timers
 * started, before counting what it did NOT send.
 */
const settleRequests = (): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, 2000)
  })

/**
 * Wait until the page has been handed the busy answer `refusal`, body
 * included, and has had a turn of its own to act on it. A read is counted
 * where the route answers it, while the answer is still on its way: a clock
 * moved then spends the wait before the page has started it.
 */
const refusalHandled = async (page: Page, refusal: Promise<PageResponse>): Promise<void> => {
  await (await refusal).finished()
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const channel = new MessageChannel()
        channel.port1.onmessage = () => resolve()
        channel.port2.postMessage(undefined)
      })
  )
}

/** Answer every read `matches` busy for `seconds`, counting them. */
const refuseReads = async (
  page: Page,
  seconds: number,
  matches: (request: Request) => boolean
): Promise<() => number> => {
  const seen = { count: 0 }
  await page.route('**/api/**', async (route: Route) => {
    if (!matches(route.request())) return route.fallback()
    seen.count += 1
    return route.fulfill({
      status: 503,
      headers: { 'Retry-After': String(seconds), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        success: false,
        error: 'busy',
        message: 'This app is busy right now',
        code: 'SERVICE_UNAVAILABLE',
      }),
    })
  })
  return () => seen.count
}

/** Answer every customer-sort read busy for `seconds`, counting them. */
const refuseSortReads = (page: Page, seconds: number): Promise<() => number> =>
  refuseReads(page, seconds, isCustomerSortRead)

/**
 * With the instance busy and `sent` waiting in the one place left, a reader
 * opens the orders page: `sent` gives its place to the page load and is
 * answered busy first, and the page is served once the instance is free.
 */
const expectGivesWayToPageLoad = async (
  { request, databaseUrl }: { readonly request: APIRequestContext; readonly databaseUrl: string },
  what: string,
  send: () => Promise<APIResponse>
): Promise<void> => {
  const held = await holdTable(databaseUrl, 'orders')
  try {
    const { admitted } = await occupyWithHeldRead(request, held)
    const sent = send()
    await expectQueued(request, 1)
    const pageLoad = request.get('/orders', { timeout: 60_000 })
    expect(
      await firstAnswered({ [what]: sent, pageLoad }),
      `${what} kept its place ahead of a page load`
    ).toBe(what)
    await expectBusyApiAnswer(await sent)
    await held.release()
    expect((await pageLoad).status()).toBe(200)
    expect((await admitted).status()).toBe(200)
  } finally {
    await held.release()
  }
}

/**
 * With the instance busy and a page load waiting in the one place left, `sent`
 * arrives: it ranks no higher than the page load and is no write, so it takes
 * no place and is answered busy at once, and the page is served once the
 * instance is free.
 */
const expectTakesNoPageLoadsPlace = async (
  { request, databaseUrl }: { readonly request: APIRequestContext; readonly databaseUrl: string },
  what: string,
  send: () => Promise<APIResponse>
): Promise<void> => {
  const held = await holdTable(databaseUrl, 'orders')
  try {
    const { admitted } = await occupyWithHeldRead(request, held)
    const pageLoad = request.get('/orders', { timeout: 60_000 })
    await expectQueued(request, 1)
    const sent = send()
    expect(
      await firstAnswered({ [what]: sent, pageLoad }),
      `${what} took a waiting page load's place`
    ).toBe(what)
    await expectBusyApiAnswer(await sent)
    await held.release()
    expect((await pageLoad).status()).toBe(200)
    expect((await admitted).status()).toBe(200)
  } finally {
    await held.release()
  }
}

/**
 * With the instance busy and a page load waiting in the one place left, `sent`
 * arrives: it is a write and takes the page load's place, which is answered
 * busy; once the instance is free `sent` is answered.
 */
const expectTakesPageLoadsPlace = async (
  { request, databaseUrl }: { readonly request: APIRequestContext; readonly databaseUrl: string },
  what: string,
  send: () => Promise<APIResponse>
): Promise<APIResponse> => {
  const held = await holdTable(databaseUrl, 'orders')
  try {
    const { admitted } = await occupyWithHeldRead(request, held)
    const pageLoad = request.get('/orders', { timeout: 60_000 })
    await expectQueued(request, 1)
    const sent = send()
    expect(
      await firstAnswered({ [what]: sent, pageLoad }),
      `${what} gave way to a waiting page load`
    ).toBe('pageLoad')
    expect((await pageLoad).status()).toBe(503)
    await held.release()
    expect((await admitted).status()).toBe(200)
    return await sent
  } finally {
    await held.release()
  }
}

/**
 * A message the orders mail relay hands over, written byte for byte: a
 * customer asking for `item`.
 */
const orderMail = (item: string, messageId: string): Buffer =>
  Buffer.from(
    [
      'From: Kai Lindgren <kai.lindgren@client.test>',
      'To: orders@harbour-shop.test',
      `Subject: ${item}`,
      'Date: Tue, 08 Dec 2026 09:12:00 +0100',
      `Message-ID: <${messageId}>`,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset=utf-8',
      '',
      'Two of them, delivered to the north quay please.',
    ].join('\r\n')
  )

/** One OTLP log batch with a single line, as an exporter sends it. */
const ONE_LOG_LINE = {
  resourceLogs: [
    {
      resource: { attributes: [{ key: 'service.name', value: { stringValue: 'harbour-till' } }] },
      scopeLogs: [
        {
          logRecords: [
            {
              timeUnixNano: '1765180800000000000',
              severityText: 'WARN',
              body: { stringValue: 'Receipt printer low on paper' },
            },
          ],
        },
      ],
    },
  ],
} as const

/** One error report envelope, as a Sentry-compatible client sends it. */
const ONE_ERROR_REPORT = [
  JSON.stringify({ event_id: '9c1f2e3d4b5a49688776655443322110' }),
  JSON.stringify({ type: 'event' }),
  JSON.stringify({ message: 'Till drawer failed to open', level: 'error' }),
].join('\n')

/**
 * Mint an access token this server signs for its MCP endpoint, as an AI
 * client does: register, authorise with PKCE as the signed-in clerk, exchange.
 */
const mintMcpAccessToken = async (
  request: APIRequestContext,
  oauthClient: OAuthTestHelper
): Promise<string> => {
  const redirectUri = 'http://localhost:33418/callback'
  const { client_id } = await oauthClient.registerClient({
    clientName: 'harbour-shop-assistant',
    redirectUris: [redirectUri],
    applicationType: 'native',
    tokenEndpointAuthMethod: 'none',
  })
  const pkce = await generatePkcePair()
  const resource = await discoverMcpResourceIdentifier(request)
  const { code } = await oauthClient.getAuthorizationCodeWithPkce({
    clientId: client_id,
    redirectUri,
    scope: 'openid email profile',
    codeChallenge: pkce.codeChallenge,
    codeChallengeMethod: 'S256',
    resource,
  })
  const tokens = await oauthClient.exchangeCode({
    clientId: client_id,
    code,
    redirectUri,
    codeVerifier: pkce.codeVerifier,
    resource,
  })
  return tokens.access_token
}

/** An AI client listing the shop's MCP tools, presenting `token` as its bearer. */
const listMcpTools = (request: APIRequestContext, token: string): Promise<APIResponse> =>
  request.post('/mcp', {
    data: buildMcpRequestBody(1, 'tools/list'),
    headers: buildMcpRequestHeaders('tools/list', undefined, asBearer(token)),
    timeout: 60_000,
  })

/**
 * APP-SERVER-CAPACITY-BUSY-018: eight different reads of a held table, on a
 * database budget of six connections, with the operator setting no capacity.
 * How many run at once is the driver's (it may queue a statement behind
 * another on a busy connection before it opens a new one), so the criterion
 * counts the reads waiting, never a number of connections.
 */
const expectBurstWaitsBelowTheLine = async ({
  startServerWithSchema,
  executeQuery,
  request,
}: {
  readonly startServerWithSchema: (
    app: typeof SHOP_APP,
    options: { env: Record<string, string>; freshDatabase?: boolean }
  ) => Promise<{ readonly databaseUrl?: string }>
  readonly executeQuery: ExecuteQuery
  readonly request: APIRequestContext
}): Promise<void> => {
  const server = await startServerWithSchema(SHOP_APP, {
    env: { DATABASE_POOL_MAX: '6', SOVRIUM_METRICS_TOKEN: METRICS_TOKEN },
  })
  await seedOrders(executeQuery)
  // The orders are read once, so what the server knows of the table is learnt
  // before the report holds it
  expect((await request.get('/api/tables/orders/records')).status()).toBe(200)
  const held = await holdTable(server.databaseUrl!, 'orders')
  try {
    // Eight readers, each her own page size, so no two reads are shared
    const reads = Array.from({ length: 8 }, (_, index) => {
      const read = { status: 0 }
      const answer = request
        .get(`/api/tables/orders/records?limit=${String(index + 1)}`, { timeout: 60_000 })
        .then((response) => {
          read.status = response.status()
          return response
        })
      return { read, answer }
    })
    // Every read is at work: none waits its turn in the line
    await expect
      .poll(() => scrapeSum(request, 'http_admission_active'), {
        message: 'a read waits in the line while the instance has turns to spare',
      })
      .toBe(8)
    expect(await scrapeSum(request, 'http_admission_queued')).toBe(0)
    // Those beyond the request connections are counted waiting for one,
    // and the others are in the database, held by the report
    await expect
      .poll(() => scrapeSum(request, 'db_pool_waiting'), {
        message:
          'no read is counted waiting for a connection while the pool serves fewer than eight',
      })
      .toBeGreaterThan(0)
    const inDatabase = await held.waitingStatements()
    expect(inDatabase, 'no read reached the database').toBeGreaterThan(0)
    // Never counted twice: in the database or waiting, at most the eight reads
    expect(inDatabase + (await scrapeSum(request, 'db_pool_waiting'))).toBeLessThanOrEqual(8)
    // None is answered busy while the report holds the orders
    expect(reads.filter(({ read }) => read.status !== 0)).toHaveLength(0)
    expect(await scrapeSum(request, 'http_admission_refused_total')).toBe(0)

    await held.release()

    // Every read is answered with the orders once the report ends
    const answers = await Promise.all(reads.map(({ answer }) => answer))
    for (const response of answers) expect(response.status()).toBe(200)
  } finally {
    await held.release()
  }
}

test.describe('US-INFRASTRUCTURE-SERVER-CAPACITY-BUSY-ANSWER: Busy answer', () => {
  test(
    'APP-SERVER-CAPACITY-BUSY-001: past the instance capacity a read is answered busy at once with 503 and Retry-After while the read before it is still running, the health probe still answers, and the admitted read completes',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the harbour shop on an instance that works on one request at a
      // time and lets none wait, its twelve orders stored
      const server = await startServerWithSchema(SHOP_APP, { env: capacity(0) })
      await seedOrders(executeQuery)
      // AND: one reader's read of the orders is still running
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        const { admitted } = await occupyWithHeldRead(request, held)

        // WHEN: a second reader reads the orders
        const refused = await request.get('/api/tables/orders/records', { timeout: 10_000 })

        // THEN: she is answered busy, with how long to wait, while the first
        // read is still running
        await expectBusyApiAnswer(refused)
        // AND: her refusal cost the database nothing: still the one read waiting
        expect(await held.waitingStatements()).toBe(1)
        // AND: the health probe answers whatever the load
        expect((await request.get('/api/health', { timeout: 10_000 })).status()).toBe(200)

        // WHEN: the first read can run
        await held.release()

        // THEN: the read that was admitted completes with every order it asked
        // for, all twelve on one page
        const answer = await admitted
        expect(answer.status()).toBe(200)
        const body = (await answer.json()) as { records: readonly unknown[] }
        expect(body.records).toHaveLength(ORDERS.length)
      } finally {
        await held.release()
      }
    }
  )

  test(
    'APP-SERVER-CAPACITY-BUSY-002: when the queue is full a page load takes the place of a waiting export, which is answered busy, and a second export is answered busy at once',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
      // GIVEN: the harbour shop on an instance that works on one request and
      // lets one more wait, a signed-in clerk, the orders stored
      const server = await startServerWithSchema(SHOP_APP, { env: capacity(1) })
      await createAuthenticatedUser({ name: 'Lena Varga', email: 'lena@harbour-shop.test' })
      await seedOrders(executeQuery)
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        const { admitted } = await occupyWithHeldRead(request, held)

        // WHEN: the clerk asks for an export of the orders, which waits its turn
        const export1 = request.get('/api/tables/orders/export', { timeout: 10_000 })
        // AND: a reader opens the orders page while the queue holds the export
        const pageLoad = request.get('/orders', { timeout: 60_000 })

        // THEN: the export gives its place to the page load and is answered busy
        await expectBusyApiAnswer(await export1)

        // WHEN: another export is asked for while the page load waits
        // THEN: it is answered busy at once: nothing waiting ranks below it
        await expectBusyApiAnswer(
          await request.get('/api/tables/orders/export', { timeout: 10_000 })
        )

        // WHEN: the first read can run
        await held.release()

        // THEN: the page load that waited is served, with the orders on it
        const served = await pageLoad
        expect(served.status()).toBe(200)
        expect(await served.text()).toContain('Harbour lamps')
        expect((await admitted).status()).toBe(200)
      } finally {
        await held.release()
      }
    }
  )

  test(
    'APP-SERVER-CAPACITY-BUSY-003: a write is never refused to let a read through: a write arriving at a full queue takes the place of the waiting page load and is stored once the instance is free',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
      // GIVEN: the harbour shop on an instance that works on one request and
      // lets one more wait, a signed-in clerk, the orders stored
      const server = await startServerWithSchema(SHOP_APP, { env: capacity(1) })
      await createAuthenticatedUser({ name: 'Omar Haddad', email: 'omar@harbour-shop.test' })
      await seedOrders(executeQuery)
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        const { admitted } = await occupyWithHeldRead(request, held)
        // AND: a reader's page load waits its turn
        const pageLoad = request.get('/orders', { timeout: 10_000 })

        // WHEN: the clerk records a new order while the queue is full
        const write = request.post('/api/tables/orders/records', {
          data: { fields: { item: 'Storm lantern', customer: 'Omar Haddad' } },
          timeout: 60_000,
        })

        // THEN: the page load gives its place to the write and is answered busy
        const refusedPage = await pageLoad
        expect(refusedPage.status()).toBe(503)
        expect(refusedPage.headers()['retry-after']).toMatch(/^\d+$/)

        // WHEN: the first read can run
        await held.release()

        // THEN: the write is stored, once
        expect((await write).status()).toBe(201)
        const stored = (await executeQuery(
          "SELECT count(*)::int AS n FROM orders WHERE item = 'Storm lantern'"
        )) as { rows: Array<{ n: number }> }
        expect(stored.rows[0]?.n).toBe(1)
        expect((await admitted).status()).toBe(200)
      } finally {
        await held.release()
      }
    }
  )

  test(
    'APP-SERVER-CAPACITY-BUSY-004: a page load refused while the instance is busy shows the busy page with its wait, and the page loads by itself once the instance is free',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the harbour shop on an instance that works on one request and
      // lets none wait, busy with one reader's read of the orders
      const server = await startServerWithSchema(SHOP_APP, { env: capacity(0) })
      await seedOrders(executeQuery)
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        const { admitted } = await occupyWithHeldRead(request, held)

        // WHEN: a reader opens the orders page
        const documentLoads = { count: 0 }
        page.on('framenavigated', (frame) => {
          if (frame === page.mainFrame()) documentLoads.count += 1
        })
        const refused = await page.goto('/orders')

        // THEN: she is answered busy, with the time to wait
        expect(refused?.status()).toBe(503)
        expect(refused?.headers()['retry-after']).toMatch(/^\d+$/)
        // AND: the page says so in plain words, and when it will try again
        await expect(page.getByText('This app is busy right now.')).toBeVisible()
        await expect(page.getByText(/It will try again in \d+ seconds?\./)).toBeVisible()

        // WHEN: the instance is free again
        await held.release()
        expect((await admitted).status()).toBe(200)

        // THEN: the page loads by itself, without the reader doing anything,
        // and shows the orders at the same address
        await expect(page.getByRole('grid', { name: 'Orders' })).toBeVisible({ timeout: 30_000 })
        await expect(page.getByText('Harbour lamps', { exact: true })).toBeVisible()
        expect(new URL(page.url()).pathname).toBe('/orders')
        expect(documentLoads.count).toBe(2)
      } finally {
        await held.release()
      }
    }
  )

  test(
    'APP-SERVER-CAPACITY-BUSY-005: a grid whose sort is answered busy keeps its rows with an Updating paused mark, asks again only once Retry-After has passed, and after two refusals offers Retry instead of asking a third time',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the harbour shop's orders grid, open, paged by five, with the
      // page's clock under the spec's hand
      await startServerWithSchema(SHOP_APP, { env: capacity(4) })
      await seedOrders(executeQuery)
      await page.clock.install()
      await page.goto('/orders')
      const grid = page.getByRole('grid', { name: 'Orders' })
      await expect(grid.getByText('Harbour lamps', { exact: true })).toBeVisible()
      // AND: every read of the orders sorted by customer is answered busy for
      // two minutes
      const sortReads = await refuseSortReads(page, 120)

      // WHEN: the reader sorts the grid by customer
      await page.getByRole('columnheader', { name: 'Customer' }).click()

      // THEN: the sort was asked once and refused
      await expect.poll(sortReads, { message: 'the sort never reached the server' }).toBe(1)
      // AND: the rows stay on screen, marked as paused, with no error
      await expect(grid.getByText('Harbour lamps', { exact: true })).toBeVisible()
      await expect(page.getByText('Updating paused')).toBeVisible()
      await expect(page.getByRole('alert')).toHaveCount(0)

      // WHEN: one minute passes, half the wait it was given
      await page.clock.fastForward('01:00')
      // THEN: it has not asked again
      expect(sortReads()).toBe(1)

      // WHEN: the two minutes have passed, with room for the jitter
      await page.clock.fastForward('01:40')
      // THEN: it asks again, once, and is refused a second time
      await expect.poll(sortReads).toBe(2)

      // AND: after two refusals it offers a Retry button instead of asking again
      const retry = page.getByRole('button', { name: 'Retry' })
      await expect(retry).toBeVisible()
      await page.clock.fastForward('05:00')
      // A read the timers just started reaches the route a moment later, so the
      // count is read once the page has had real time to send one.
      await settleRequests()
      expect(sortReads()).toBe(2)

      // WHEN: the instance is free again and the reader presses Retry
      await page.unroute('**/api/**')
      await retry.click()

      // THEN: the grid shows the orders sorted by customer, first Aiko Tanaka's
      await expect(grid.getByRole('row').nth(1)).toContainText('Aiko Tanaka')
      await expect(page.getByText('Updating paused')).toHaveCount(0)
    }
  )

  test(
    'APP-SERVER-CAPACITY-BUSY-006: a signed-in reader’s own read takes the place of a waiting read sent with no credential, which is answered busy',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({
      playwright,
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedUser,
    }) => {
      // GIVEN: the harbour shop on an instance that works on one request and
      // lets one more wait, a signed-in clerk, the orders stored
      const server = await startServerWithSchema(SHOP_APP, {
        env: { ...capacity(1), SOVRIUM_METRICS_TOKEN: METRICS_TOKEN },
      })
      await createAuthenticatedUser({ name: 'Aiko Tanaka', email: 'aiko@harbour-shop.test' })
      await seedOrders(executeQuery)
      const visitor = await playwright.request.newContext({ baseURL: server.url })
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        const { admitted } = await occupyWithHeldRead(request, held)
        // AND: someone with no session and no API key reads the orders and
        // waits in the one place left
        const visitorRead = visitor.get('/api/tables/orders/records', { timeout: 60_000 })
        await expectQueued(visitor, 1)

        // WHEN: the signed-in clerk reads the orders while the line is full
        const clerkRead = request.get('/api/tables/orders/records', { timeout: 60_000 })

        // THEN: the read with no credential gives its place and is answered
        // busy first, while the clerk's read waits its turn
        expect(await firstAnswered({ visitor: visitorRead, clerk: clerkRead })).toBe('visitor')
        await expectBusyApiAnswer(await visitorRead)

        // WHEN: the first read can run
        await held.release()

        // THEN: the clerk is served the orders
        expect((await clerkRead).status()).toBe(200)
        expect((await admitted).status()).toBe(200)
      } finally {
        await held.release()
        await visitor.dispose()
      }
    }
  )

  test(
    'APP-SERVER-CAPACITY-BUSY-007: a write sent with no credential is answered busy at once at a full line and takes no waiting page load’s place',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the harbour shop on an instance that works on one request and
      // lets one more wait, the orders stored, and no one signed in
      const server = await startServerWithSchema(SHOP_APP, {
        env: { ...capacity(1), SOVRIUM_METRICS_TOKEN: METRICS_TOKEN },
      })
      await seedOrders(executeQuery)
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        const { admitted } = await occupyWithHeldRead(request, held)
        // AND: a reader's page load waits in the one place left
        const pageLoad = request.get('/orders', { timeout: 60_000 })
        await expectQueued(request, 1)

        // WHEN: a request with no session and no API key posts a new order
        const write = request.post('/api/tables/orders/records', {
          data: { fields: { item: 'Storm lantern', customer: 'Omar Haddad' } },
          timeout: 60_000,
        })

        // THEN: the write is answered busy first: having no credential, it
        // does not count as a write that may take a reader's place
        expect(await firstAnswered({ write, pageLoad })).toBe('write')
        await expectBusyApiAnswer(await write)

        // WHEN: the first read can run
        await held.release()

        // THEN: the page load kept its place and is served with the orders
        const served = await pageLoad
        expect(served.status()).toBe(200)
        expect(await served.text()).toContain('Harbour lamps')
        expect((await admitted).status()).toBe(200)
        // AND: nothing was stored by the refused write
        const stored = (await executeQuery(
          "SELECT count(*)::int AS n FROM orders WHERE item = 'Storm lantern'"
        )) as { rows: Array<{ n: number }> }
        expect(stored.rows[0]?.n).toBe(0)
      } finally {
        await held.release()
      }
    }
  )

  test(
    'APP-SERVER-CAPACITY-BUSY-008: past API_IP_RATE_LIMIT an address is answered 429 at once while the instance is busy, and its excess takes no place in line',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the harbour shop on an instance that works on one request and
      // lets eight wait, and lets one address send five API requests a window
      const server = await startServerWithSchema(SHOP_APP, {
        env: {
          SOVRIUM_MAX_ACTIVE_REQUESTS: '1',
          SOVRIUM_MAX_QUEUED_REQUESTS: '8',
          API_IP_RATE_LIMIT: '5',
        },
      })
      await seedOrders(executeQuery)
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        // AND: the address's first read is running
        const { admitted } = await occupyWithHeldRead(request, held)

        // WHEN: the same address sends six more reads while the instance is busy
        const answered: APIResponse[] = []
        const reads = Array.from({ length: 6 }, () =>
          request.get('/api/tables/orders/records', { timeout: 60_000 }).then((answer) => {
            answered.push(answer)
            return answer
          })
        )

        // THEN: the two past its five are answered at once, while the lock is
        // still held, with the ceiling's 429 and its wait
        await expect
          .poll(() => answered.length, {
            message: 'the reads past the address ceiling were not answered at once',
            timeout: 10_000,
          })
          .toBe(2)
        for (const answer of answered) {
          expect(answer.status()).toBe(429)
          expect(answer.headers()['retry-after']).toMatch(/^\d+$/)
        }
        // AND: they cost the database nothing: still the one read waiting
        expect(await held.waitingStatements()).toBe(1)

        // WHEN: the first read can run
        await held.release()

        // THEN: the four reads within the ceiling waited their turn and are served
        const statuses = (await Promise.all(reads)).map((answer) => answer.status())
        expect(statuses.filter((status) => status === 200)).toHaveLength(4)
        expect((await admitted).status()).toBe(200)
      } finally {
        await held.release()
      }
    }
  )

  test(
    'APP-SERVER-CAPACITY-BUSY-009: a list whose next page is answered busy asks again once Retry-After has passed and never a third time',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the harbour shop's order feed, five orders at a time, open,
      // with the page's clock under the spec's hand
      await startServerWithSchema(SHOP_APP, { env: capacity(4) })
      await seedOrders(executeQuery)
      await page.clock.install()
      await page.goto('/orders-feed')
      const feed = page.getByTestId('order-feed')
      await expect(feed.getByText('Anchor chain', { exact: true })).toBeVisible()
      // AND: every read of the feed's second page is answered busy for two minutes
      const nextPageReads = await refuseReads(page, 120, isSecondPageRead)
      const refusal = page.waitForResponse(
        (answer) => isSecondPageRead(answer.request()) && answer.status() === 503
      )

      // WHEN: the reader asks for more orders
      await page.getByRole('button', { name: /load more/i }).click()

      // THEN: the next page was asked once and refused
      await expect
        .poll(nextPageReads, { message: 'the next page never reached the server' })
        .toBe(1)
      // The list shows no mark of a busy answer: the clock moves only once
      // the page has been handed the refusal and started its wait.
      await refusalHandled(page, refusal)
      // AND: the orders already shown stay on screen
      await expect(feed.getByText('Anchor chain', { exact: true })).toBeVisible()

      // WHEN: one minute passes, half the wait it was given
      await page.clock.fastForward('01:00')
      // THEN: it has not asked again
      expect(nextPageReads()).toBe(1)

      // WHEN: the two minutes have passed, with room for the jitter
      await page.clock.fastForward('01:40')
      // THEN: it asks again, once, and is refused a second time
      await expect.poll(nextPageReads).toBe(2)

      // WHEN: far longer than a second wait passes
      await page.clock.fastForward('05:00')
      // THEN: it never asks a third time on its own. A read the timers just
      // started reaches the route a moment later, so the count is read once
      // the page has had real time to send one: an absence, not a duration.
      await settleRequests()
      expect(nextPageReads()).toBe(2)
    }
  )

  test(
    'APP-SERVER-CAPACITY-BUSY-010: the busy page speaks the language the reader asks for when the app has it, and the app’s default language otherwise',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the harbour shop in English and French, English by default, on
      // an instance that works on one request and lets none wait, busy
      const server = await startServerWithSchema(BILINGUAL_SHOP_APP, { env: capacity(0) })
      await seedOrders(executeQuery)
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        const { admitted } = await occupyWithHeldRead(request, held)

        // WHEN: a reader whose browser asks for French opens the orders page
        const inFrench = await request.get('/orders', {
          headers: { 'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.5' },
          timeout: 10_000,
        })
        // AND: a reader whose browser asks for German, which the app does not have
        const inGerman = await request.get('/orders', {
          headers: { 'Accept-Language': 'de-DE,de;q=0.9' },
          timeout: 10_000,
        })

        // THEN: both are answered busy with the busy page
        expect(inFrench.status()).toBe(503)
        expect(inGerman.status()).toBe(503)
        // AND: the French reader's page is in French, never the English sentence
        const french = await inFrench.text()
        expect(french).toMatch(/<html[^>]*\slang="fr(?:-FR)?"/)
        expect(french).not.toContain('This app is busy right now.')
        // AND: the German reader's page is in the app's default language, English
        const german = await inGerman.text()
        expect(german).toMatch(/<html[^>]*\slang="en(?:-GB)?"/)
        expect(german).toContain('This app is busy right now.')

        await held.release()
        expect((await admitted).status()).toBe(200)
      } finally {
        await held.release()
      }
    }
  )

  test(
    'APP-SERVER-CAPACITY-BUSY-011: an automation’s public webhook called with no credential keeps its place in a full line when a page load arrives, which is answered busy, and its run is recorded once the instance is free',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the harbour shop, whose supplier calls a public webhook when a
      // delivery arrives, on an instance that works on one request and lets
      // one more wait, the orders stored, and no one signed in
      const server = await startServerWithSchema(MACHINE_SHOP_APP, {
        env: { ...capacity(1), ...MACHINE_ENV, SOVRIUM_METRICS_TOKEN: METRICS_TOKEN },
      })
      await seedOrders(executeQuery)
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        const { admitted } = await occupyWithHeldRead(request, held)
        // AND: the supplier's system announces a delivery, with no session and
        // no key, and waits in the one place left
        const delivery = request.post('/api/automations/delivery-arrived/webhook', {
          data: { item: 'Storm lantern', customer: 'North Quay Chandlers' },
          timeout: 60_000,
        })
        await expectQueued(request, 1)

        // WHEN: a reader opens the orders page while the line is full
        const pageLoad = request.get('/orders', { timeout: 60_000 })

        // THEN: the webhook keeps its place: it is a write, the only delivery
        // of what it brings, so the page load is the one answered busy
        expect(
          await firstAnswered({ delivery, pageLoad }),
          'the webhook gave its place to a page load'
        ).toBe('pageLoad')
        const refusedPage = await pageLoad
        expect(refusedPage.status()).toBe(503)
        expect(refusedPage.headers()['retry-after']).toMatch(/^\d+$/)

        // WHEN: the first read can run
        await held.release()

        // THEN: the webhook is accepted, its run is recorded once, and the
        // delivery it announced is stored once
        expect((await delivery).status()).toBeLessThan(300)
        await expect.poll(() => countRunsByName(executeQuery, 'delivery-arrived')).toBe(1)
        await expect
          .poll(async () => {
            const stored = (await executeQuery(
              "SELECT count(*)::int AS n FROM orders WHERE item = 'Storm lantern'"
            )) as { rows: Array<{ n: number }> }
            return stored.rows[0]?.n
          })
          .toBe(1)
        expect((await admitted).status()).toBe(200)
      } finally {
        await held.release()
      }
    }
  )

  test(
    'APP-SERVER-CAPACITY-BUSY-012: a message an inbound mail relay hands over keeps its place in a full line when a signed-in clerk’s write arrives, which is answered busy, and is filed once the instance is free',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({
      playwright,
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedUser,
    }) => {
      // GIVEN: the harbour shop, whose orders mailbox a relay hands over, on
      // an instance that works on one request and lets one more wait, and a
      // signed-in clerk
      const server = await startServerWithSchema(MACHINE_SHOP_APP, {
        env: { ...capacity(1), ...MACHINE_ENV, SOVRIUM_METRICS_TOKEN: METRICS_TOKEN },
      })
      await createAuthenticatedUser({ name: 'Ines Duarte', email: 'ines@harbour-shop.test' })
      await seedOrders(executeQuery)
      const relay = await playwright.request.newContext({ baseURL: server.url })
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        const { admitted } = await occupyWithHeldRead(request, held)
        // AND: the relay hands over a customer's order, with its token, and
        // waits in the one place left
        const relayed = relay.post('/api/automations/orders-inbox/email', {
          data: orderMail('Tide clock spares', 'tide-spares-1@client.test'),
          headers: {
            'Content-Type': 'message/rfc822',
            Authorization: `Bearer ${ORDERS_RELAY_TOKEN}`,
          },
          timeout: 60_000,
        })
        await expectQueued(request, 1)

        // WHEN: the clerk records an order while the line is full
        const clerkWrite = request.post('/api/tables/orders/records', {
          data: { fields: { item: 'Storm lantern', customer: 'Ines Duarte' } },
          timeout: 60_000,
        })

        // THEN: the relayed message is a write too, the only delivery of the
        // mail it brings: it keeps its place, and the clerk's write is
        // answered busy, before anything of hers was stored
        expect(
          await firstAnswered({ relayed, clerkWrite }),
          'the relayed message gave its place to a write'
        ).toBe('clerkWrite')
        await expectBusyApiAnswer(await clerkWrite)

        // WHEN: the first read can run
        await held.release()

        // THEN: the message is accepted and filed as one order
        expect((await relayed).status()).toBe(202)
        await expect
          .poll(async () => {
            const stored = (await executeQuery(
              "SELECT count(*)::int AS n FROM orders WHERE item = 'Tide clock spares'"
            )) as { rows: Array<{ n: number }> }
            return stored.rows[0]?.n
          })
          .toBe(1)
        expect((await admitted).status()).toBe(200)
      } finally {
        await held.release()
        await relay.dispose()
      }
    }
  )

  test(
    'APP-SERVER-CAPACITY-BUSY-013: an OTLP log batch and an error report, each sent with and without a bearer header, give their place in a full line to a page load and are answered busy',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the harbour shop, which receives its till's logs and error
      // reports, on an instance that works on one request and lets one more wait
      const server = await startServerWithSchema(MACHINE_SHOP_APP, {
        env: { ...capacity(1), ...MACHINE_ENV, SOVRIUM_METRICS_TOKEN: METRICS_TOKEN },
      })
      await seedOrders(executeQuery)
      const busy = { request, databaseUrl: server.databaseUrl! }
      const bearer = { Authorization: 'Bearer harbour-till-ingest-key' }

      // WHEN: a log batch with a bearer waits in the one place left and a
      // reader opens the orders page
      // THEN: the batch ranks with the work nobody waits for: it gives its
      // place and is answered busy
      await expectGivesWayToPageLoad(busy, 'log batch with a bearer', () =>
        request.post('/v1/logs', { data: ONE_LOG_LINE, headers: bearer, timeout: 60_000 })
      )

      // WHEN: the same batch is sent with no header at all
      // THEN: it gives its place the same way
      await expectGivesWayToPageLoad(busy, 'log batch with no header', () =>
        request.post('/v1/logs', { data: ONE_LOG_LINE, timeout: 60_000 })
      )

      // WHEN: an error report with a bearer waits, then a page load arrives
      // THEN: it gives its place too
      await expectGivesWayToPageLoad(busy, 'error report with a bearer', () =>
        request.post('/api/1/envelope/', {
          data: ONE_ERROR_REPORT,
          headers: { ...bearer, 'Content-Type': 'application/x-sentry-envelope' },
          timeout: 60_000,
        })
      )

      // WHEN: the same report is sent with no header at all
      // THEN: it gives its place the same way
      await expectGivesWayToPageLoad(busy, 'error report with no header', () =>
        request.post('/api/1/envelope/', {
          data: ONE_ERROR_REPORT,
          headers: { 'Content-Type': 'application/x-sentry-envelope' },
          timeout: 60_000,
        })
      )
    }
  )

  test(
    'APP-SERVER-CAPACITY-BUSY-014: an MCP call with a bearer this server did not sign gives its place to a signed-in reader’s read, while an MCP call with a token this server signed keeps its place and the reader’s read is answered busy',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({
      playwright,
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedUser,
      oauthClient,
    }) => {
      // GIVEN: the harbour shop with its MCP endpoint, on an instance that
      // works on one request and lets one more wait, a signed-in clerk whose
      // AI assistant holds a token this server signed, the orders stored
      const server = await startServerWithSchema(MCP_SHOP_APP, {
        env: { ...capacity(1), ...MCP_ENV, SOVRIUM_METRICS_TOKEN: METRICS_TOKEN },
      })
      await createAuthenticatedUser({ name: 'Bruno Costa', email: 'bruno@harbour-shop.test' })
      await seedOrders(executeQuery)
      const signedToken = await mintMcpAccessToken(request, oauthClient)
      const stranger = await playwright.request.newContext({ baseURL: server.url })
      try {
        // AND: (control) the signed token is served by the endpoint
        expect((await listMcpTools(stranger, signedToken)).status()).toBe(200)

        const held = await holdTable(server.databaseUrl!, 'orders')
        try {
          const { admitted } = await occupyWithHeldRead(request, held)
          // AND: a call to the MCP endpoint with a bearer this server never
          // signed waits in the one place left
          const unsigned = listMcpTools(stranger, 'harbour-assistant-made-up-token')
          await expectQueued(request, 1)

          // WHEN: the signed-in clerk reads the orders while the line is full
          const clerkRead = request.get('/api/tables/orders/records', { timeout: 60_000 })

          // THEN: the unsigned call ranks with page loads: it gives its place
          // to the clerk's read and is answered busy
          expect(
            await firstAnswered({ unsigned, clerkRead }),
            'the unsigned MCP call kept its place ahead of a signed-in reader'
          ).toBe('unsigned')
          await expectBusyApiAnswer(await unsigned)

          // WHEN: the first read can run
          await held.release()

          // THEN: the clerk is served the orders
          expect((await clerkRead).status()).toBe(200)
          expect((await admitted).status()).toBe(200)
        } finally {
          await held.release()
        }

        const heldAgain = await holdTable(server.databaseUrl!, 'orders')
        try {
          const { admitted } = await occupyWithHeldRead(request, heldAgain)
          // AND: the assistant's call with the signed token waits in the one place left
          const signed = listMcpTools(stranger, signedToken)
          await expectQueued(request, 1)

          // WHEN: the clerk reads the orders while the line is full
          const clerkRead = request.get('/api/tables/orders/records', { timeout: 60_000 })

          // THEN: the signed call is the reader's own action and a write: it
          // keeps its place, and the clerk's read is answered busy
          expect(
            await firstAnswered({ signed, clerkRead }),
            'the signed MCP call gave its place to a read'
          ).toBe('clerkRead')
          await expectBusyApiAnswer(await clerkRead)

          // WHEN: the first read can run
          await heldAgain.release()

          // THEN: the endpoint answers the assistant its tools
          expect((await signed).status()).toBe(200)
          expect((await admitted).status()).toBe(200)
        } finally {
          await heldAgain.release()
        }
      } finally {
        await stranger.dispose()
      }
    }
  )

  test(
    'APP-SERVER-CAPACITY-BUSY-015: a list whose next page is answered busy keeps its rows with an Updating paused mark, offers Retry after two refusals, and Retry reads the next page once the instance is free',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the harbour shop's order feed, five orders at a time, open,
      // with the page's clock under the spec's hand
      await startServerWithSchema(SHOP_APP, { env: capacity(4) })
      await seedOrders(executeQuery)
      await page.clock.install()
      await page.goto('/orders-feed')
      const feed = page.getByTestId('order-feed')
      await expect(feed.getByText('Anchor chain', { exact: true })).toBeVisible()
      // AND: every read of the feed's second page is answered busy for two minutes
      const nextPageReads = await refuseReads(page, 120, isSecondPageRead)

      // WHEN: the reader asks for more orders
      await page.getByRole('button', { name: /load more/i }).click()

      // THEN: the orders already shown stay on screen, marked as paused, with no error
      await expect
        .poll(nextPageReads, { message: 'the next page never reached the server' })
        .toBe(1)
      await expect(page.getByText('Updating paused')).toBeVisible()
      await expect(feed.getByText('Anchor chain', { exact: true })).toBeVisible()
      await expect(page.getByRole('alert')).toHaveCount(0)

      // WHEN: the two minutes have passed, with room for the jitter
      await page.clock.fastForward('02:40')
      await expect.poll(nextPageReads).toBe(2)

      // THEN: after two refusals the list offers a Retry button
      const retry = page.getByRole('button', { name: 'Retry' })
      await expect(retry).toBeVisible()

      // WHEN: the instance is free again and the reader presses Retry
      await page.unroute('**/api/**')
      await retry.click()

      // THEN: the next five orders join the list, and the mark is gone
      await expect(feed.getByText('Fender set', { exact: true })).toBeVisible()
      await expect(feed.getByText('Anchor chain', { exact: true })).toBeVisible()
      await expect(page.getByText('Updating paused')).toHaveCount(0)
    }
  )

  test(
    'APP-SERVER-CAPACITY-BUSY-016: a post to a webhook name the app does not declare, and a call with a method its webhook does not accept, take no waiting page load’s place at a full line and are answered busy, while a post to the declared webhook takes it',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the harbour shop, whose supplier calls its public delivery
      // webhook (POST only), on an instance that works on one request and
      // lets one more wait, the orders stored, and no one signed in
      const server = await startServerWithSchema(MACHINE_SHOP_APP, {
        env: { ...capacity(1), ...MACHINE_ENV, SOVRIUM_METRICS_TOKEN: METRICS_TOKEN },
      })
      await seedOrders(executeQuery)
      const busy = { request, databaseUrl: server.databaseUrl! }

      // WHEN: (control) a page load waits in the one place left and the
      // supplier announces a delivery to the declared webhook
      // THEN: the declared webhook is a write: it takes the page load's
      // place, and its run is recorded once the instance is free
      const delivered = await expectTakesPageLoadsPlace(busy, 'declared webhook', () =>
        request.post('/api/automations/delivery-arrived/webhook', {
          data: { item: 'Storm lantern', customer: 'North Quay Chandlers' },
          timeout: 60_000,
        })
      )
      expect(delivered.status()).toBeLessThan(300)
      await expect.poll(() => countRunsByName(executeQuery, 'delivery-arrived')).toBe(1)

      // WHEN: a page load waits, and someone posts to a webhook name the
      // shop never declared
      // THEN: it ranks with the page load and is no write: it takes no
      // place, is answered busy at once, and the page is served
      await expectTakesNoPageLoadsPlace(busy, 'undeclared webhook', () =>
        request.post('/api/automations/late-delivery/webhook', {
          data: { item: 'Storm lantern', customer: 'Unknown sender' },
          timeout: 60_000,
        })
      )

      // WHEN: a page load waits, and someone calls the declared webhook with
      // a method it does not accept
      // THEN: it takes no place either
      await expectTakesNoPageLoadsPlace(busy, 'webhook called with GET', () =>
        request.get('/api/automations/delivery-arrived/webhook', { timeout: 60_000 })
      )

      // AND: neither started a run
      expect(await countRunsByName(executeQuery, 'delivery-arrived')).toBe(1)
    }
  )

  test(
    'APP-SERVER-CAPACITY-BUSY-017: a hand-over with a wrong relay token, and one to an automation with no relay, take no waiting page load’s place at a full line and are answered busy, while the relay with its token takes it and its message is filed once',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the harbour shop, whose orders mailbox a relay hands over with
      // its token, on an instance that works on one request and lets one
      // more wait, the orders stored, and no one signed in
      const server = await startServerWithSchema(MACHINE_SHOP_APP, {
        env: { ...capacity(1), ...MACHINE_ENV, SOVRIUM_METRICS_TOKEN: METRICS_TOKEN },
      })
      await seedOrders(executeQuery)
      const busy = { request, databaseUrl: server.databaseUrl! }
      const handOver = (automation: string, token: string, item: string, id: string) => () =>
        request.post(`/api/automations/${automation}/email`, {
          data: orderMail(item, id),
          headers: { 'Content-Type': 'message/rfc822', Authorization: `Bearer ${token}` },
          timeout: 60_000,
        })

      // WHEN: (control) a page load waits in the one place left and the relay
      // hands over a customer's order with its own token
      // THEN: the hand-over is a write: it takes the page load's place, and
      // the message is filed as one order once the instance is free
      const relayed = await expectTakesPageLoadsPlace(
        busy,
        'relay with its token',
        handOver('orders-inbox', ORDERS_RELAY_TOKEN, 'Brass cleat spares', 'cleats-1@client.test')
      )
      expect(relayed.status()).toBe(202)
      await expect
        .poll(async () => {
          const stored = (await executeQuery(
            "SELECT count(*)::int AS n FROM orders WHERE item = 'Brass cleat spares'"
          )) as { rows: Array<{ n: number }> }
          return stored.rows[0]?.n
        })
        .toBe(1)

      // WHEN: a page load waits, and a message arrives at the relay with a
      // token that is not the relay's
      // THEN: it is no write: it takes no place and is answered busy at once
      await expectTakesNoPageLoadsPlace(
        busy,
        'relay with a wrong token',
        handOver('orders-inbox', 'relay-guessed-token', 'Rope spares', 'rope-1@client.test')
      )

      // WHEN: a page load waits, and a message is handed to the delivery
      // webhook's automation, which declares no relay, with the relay's token
      // THEN: it takes no place either
      await expectTakesNoPageLoadsPlace(
        busy,
        'hand-over to an automation with no relay',
        handOver('delivery-arrived', ORDERS_RELAY_TOKEN, 'Sail cloth spares', 'sail-1@client.test')
      )

      // AND: neither was filed
      const strays = (await executeQuery(
        "SELECT count(*)::int AS n FROM orders WHERE item IN ('Rope spares', 'Sail cloth spares')"
      )) as { rows: Array<{ n: number }> }
      expect(strays.rows[0]?.n).toBe(0)
    }
  )

  // DEC-1782 A5 and A1 (restating DEC-1781 D): a burst past the request pool waits
  // below the line, counted, never in the line and never answered busy.
  test(
    'APP-SERVER-CAPACITY-BUSY-018: with the operator setting no capacity, eight reads arriving at once on PostgreSQL whose request pool serves fewer are all at work, none waits in the line or is answered busy, those beyond the request connections are counted waiting for one, and all are answered once the hold ends',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      // GIVEN: the harbour shop on PostgreSQL with a budget of six connections,
      // no capacity of the operator's, and a report holding every read of the orders
      // WHEN: eight readers read the orders at once, each her own page size
      // THEN: all eight are at work, those beyond the reads' connections counted
      // waiting for one, none waits in the line or is answered busy, and all are
      // answered once it ends
      await expectBurstWaitsBelowTheLine({ startServerWithSchema, executeQuery, request })
    }
  )

  // DEC-1778 E: opening a tab on a busy instance waits, it never reloads the page.
  test(
    'APP-SERVER-CAPACITY-BUSY-019: a tab whose panel is answered busy keeps the page with an Updating paused mark and no document load, asks again only once Retry-After has passed, and shows its panel once the instance is free',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ page, startServerWithSchema, executeQuery }) => {
      // GIVEN: the harbour shop's order file, open on its summary, with the
      // page's clock under the spec's hand
      await startServerWithSchema(TABBED_SHOP_APP)
      await seedOrders(executeQuery)
      await page.goto('/order-file')
      await expect(page.getByTestId('file-summary')).toBeVisible()
      await waitForIslandReady(page)
      await page.clock.install()
      await expect(page.getByRole('tab', { name: 'Summary' })).toHaveAttribute(
        'aria-selected',
        'true'
      )
      const documentLoads = { count: 0 }
      page.on('request', (sent) => {
        if (sent.isNavigationRequest() && sent.frame() === page.mainFrame())
          documentLoads.count += 1
      })
      // AND: every read of the Orders panel is answered busy for two minutes
      const panelReads = { count: 0 }
      await page.route('**/order-file?*', async (route) => {
        const sent = route.request()
        if (sent.isNavigationRequest() || !new URL(sent.url()).search.includes('tab=orders')) {
          return route.fallback()
        }
        panelReads.count += 1
        return route.fulfill({
          status: 503,
          headers: { 'Retry-After': '120', 'Content-Type': 'application/json' },
          body: JSON.stringify({
            success: false,
            error: 'busy',
            message: 'This app is busy right now',
            code: 'SERVICE_UNAVAILABLE',
          }),
        })
      })

      // WHEN: the reader opens the Orders tab
      await page.getByRole('tab', { name: 'Orders' }).click()

      // THEN: the panel was asked for once and refused
      await expect
        .poll(() => panelReads.count, { message: 'the Orders panel was never asked for' })
        .toBe(1)
      // AND: the page stays, with no document load, says the panel is paused, and shows no error
      await settleRequests()
      expect(documentLoads.count, 'a busy panel sent the reader to a full page load').toBe(0)
      await expect(page.getByTestId('file-summary')).toBeAttached()
      await expect(page.getByText('Updating paused')).toBeVisible()
      await expect(page.getByRole('alert')).toHaveCount(0)

      // WHEN: one minute passes, half the wait it was given
      await page.clock.fastForward('01:00')
      await settleRequests()
      // THEN: it has not asked again
      expect(panelReads.count).toBe(1)

      // WHEN: the instance is free again and the two minutes have passed, with room for the jitter
      await page.unroute('**/order-file?*')
      await page.clock.fastForward('01:40')

      // THEN: the panel shows the orders, still with no document load
      await expect(page.getByTestId('file-orders')).toContainText('Anchor chain')
      await expect(page.getByText('Updating paused')).toHaveCount(0)
      expect(documentLoads.count).toBe(0)
    }
  )

  test(
    'APP-SERVER-CAPACITY-BUSY-REGRESSION: an instance past its capacity answers busy, serves its readers in order and recovers by itself',
    { tag: ['@regression', '@domain:infrastructure'] },
    async ({
      page,
      playwright,
      startServerWithSchema,
      executeQuery,
      request,
      createAuthenticatedUser,
      oauthClient,
    }) => {
      let server = await startServerWithSchema(SHOP_APP, {
        env: { ...capacity(1), SOVRIUM_METRICS_TOKEN: METRICS_TOKEN },
      })
      await seedOrders(executeQuery)

      await test.step('APP-SERVER-CAPACITY-BUSY-007: a write sent with no credential is answered busy at once at a full line and takes no waiting page load’s place', async () => {
        const held = await holdTable(server.databaseUrl!, 'orders')
        try {
          const { admitted } = await occupyWithHeldRead(request, held)
          const pageLoad = request.get('/orders', { timeout: 60_000 })
          await expectQueued(request, 1)
          const write = request.post('/api/tables/orders/records', {
            data: { fields: { item: 'Storm lantern', customer: 'Omar Haddad' } },
            timeout: 60_000,
          })
          expect(await firstAnswered({ write, pageLoad })).toBe('write')
          await expectBusyApiAnswer(await write)
          await held.release()
          const served = await pageLoad
          expect(served.status()).toBe(200)
          expect(await served.text()).toContain('Harbour lamps')
          expect((await admitted).status()).toBe(200)
          const stored = (await executeQuery(
            "SELECT count(*)::int AS n FROM orders WHERE item = 'Storm lantern'"
          )) as { rows: Array<{ n: number }> }
          expect(stored.rows[0]?.n).toBe(0)
        } finally {
          await held.release()
        }
      })

      await createAuthenticatedUser({ name: 'Lena Varga', email: 'lena@harbour-shop.test' })

      await test.step('APP-SERVER-CAPACITY-BUSY-002: a page load takes the place of a waiting export, and a second export is answered busy at once', async () => {
        const held = await holdTable(server.databaseUrl!, 'orders')
        try {
          const { admitted } = await occupyWithHeldRead(request, held)
          const export1 = request.get('/api/tables/orders/export', { timeout: 10_000 })
          const pageLoad = request.get('/orders', { timeout: 60_000 })
          await expectBusyApiAnswer(await export1)
          await expectBusyApiAnswer(
            await request.get('/api/tables/orders/export', { timeout: 10_000 })
          )
          await held.release()
          const served = await pageLoad
          expect(served.status()).toBe(200)
          expect(await served.text()).toContain('Harbour lamps')
          expect((await admitted).status()).toBe(200)
        } finally {
          await held.release()
        }
      })

      await test.step('APP-SERVER-CAPACITY-BUSY-003: a write at a full queue takes the place of the waiting page load and is stored once', async () => {
        const held = await holdTable(server.databaseUrl!, 'orders')
        try {
          const { admitted } = await occupyWithHeldRead(request, held)
          const pageLoad = request.get('/orders', { timeout: 10_000 })
          const write = request.post('/api/tables/orders/records', {
            data: { fields: { item: 'Storm lantern', customer: 'Omar Haddad' } },
            timeout: 60_000,
          })
          const refusedPage = await pageLoad
          expect(refusedPage.status()).toBe(503)
          expect(refusedPage.headers()['retry-after']).toMatch(/^\d+$/)
          await held.release()
          expect((await write).status()).toBe(201)
          const stored = (await executeQuery(
            "SELECT count(*)::int AS n FROM orders WHERE item = 'Storm lantern'"
          )) as { rows: Array<{ n: number }> }
          expect(stored.rows[0]?.n).toBe(1)
          expect((await admitted).status()).toBe(200)
        } finally {
          await held.release()
        }
      })

      await test.step('APP-SERVER-CAPACITY-BUSY-006: a signed-in reader’s own read takes the place of a waiting read sent with no credential, which is answered busy', async () => {
        const visitor = await playwright.request.newContext({ baseURL: server.url })
        const held = await holdTable(server.databaseUrl!, 'orders')
        try {
          const { admitted } = await occupyWithHeldRead(request, held)
          const visitorRead = visitor.get('/api/tables/orders/records', { timeout: 60_000 })
          await expectQueued(visitor, 1)
          const clerkRead = request.get('/api/tables/orders/records', { timeout: 60_000 })
          expect(await firstAnswered({ visitor: visitorRead, clerk: clerkRead })).toBe('visitor')
          await expectBusyApiAnswer(await visitorRead)
          await held.release()
          expect((await clerkRead).status()).toBe(200)
          expect((await admitted).status()).toBe(200)
        } finally {
          await held.release()
          await visitor.dispose()
        }
      })

      await test.step('APP-SERVER-CAPACITY-BUSY-001: past the capacity a read is answered busy at once, the health probe answers, and the admitted read completes', async () => {
        server = await startServerWithSchema(SHOP_APP, { env: capacity(0), freshDatabase: true })
        await seedOrders(executeQuery)
        const held = await holdTable(server.databaseUrl!, 'orders')
        try {
          const { admitted } = await occupyWithHeldRead(request, held)
          await expectBusyApiAnswer(
            await request.get('/api/tables/orders/records', { timeout: 10_000 })
          )
          expect(await held.waitingStatements()).toBe(1)
          expect((await request.get('/api/health', { timeout: 10_000 })).status()).toBe(200)
          await held.release()
          const answer = await admitted
          expect(answer.status()).toBe(200)
          const body = (await answer.json()) as { records: readonly unknown[] }
          expect(body.records).toHaveLength(ORDERS.length)
        } finally {
          await held.release()
        }
      })

      await test.step('APP-SERVER-CAPACITY-BUSY-004: a refused page load shows the busy page and loads by itself once the instance is free', async () => {
        const held = await holdTable(server.databaseUrl!, 'orders')
        try {
          const { admitted } = await occupyWithHeldRead(request, held)
          const documentLoads = { count: 0 }
          const countLoad = (frame: unknown): void => {
            if (frame === page.mainFrame()) documentLoads.count += 1
          }
          page.on('framenavigated', countLoad)
          const refused = await page.goto('/orders')
          expect(refused?.status()).toBe(503)
          expect(refused?.headers()['retry-after']).toMatch(/^\d+$/)
          await expect(page.getByText('This app is busy right now.')).toBeVisible()
          await expect(page.getByText(/It will try again in \d+ seconds?\./)).toBeVisible()
          await held.release()
          expect((await admitted).status()).toBe(200)
          await expect(page.getByRole('grid', { name: 'Orders' })).toBeVisible({ timeout: 30_000 })
          await expect(page.getByText('Harbour lamps', { exact: true })).toBeVisible()
          expect(new URL(page.url()).pathname).toBe('/orders')
          expect(documentLoads.count).toBe(2)
          page.off('framenavigated', countLoad)
        } finally {
          await held.release()
        }
      })

      await test.step('APP-SERVER-CAPACITY-BUSY-010: the busy page speaks the language the reader asks for when the app has it, and the app’s default language otherwise', async () => {
        server = await startServerWithSchema(BILINGUAL_SHOP_APP, {
          env: capacity(0),
          freshDatabase: true,
        })
        await seedOrders(executeQuery)
        const held = await holdTable(server.databaseUrl!, 'orders')
        try {
          const { admitted } = await occupyWithHeldRead(request, held)
          const inFrench = await request.get('/orders', {
            headers: { 'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.5' },
            timeout: 10_000,
          })
          const inGerman = await request.get('/orders', {
            headers: { 'Accept-Language': 'de-DE,de;q=0.9' },
            timeout: 10_000,
          })
          expect(inFrench.status()).toBe(503)
          expect(inGerman.status()).toBe(503)
          const french = await inFrench.text()
          expect(french).toMatch(/<html[^>]*\slang="fr(?:-FR)?"/)
          expect(french).not.toContain('This app is busy right now.')
          const german = await inGerman.text()
          expect(german).toMatch(/<html[^>]*\slang="en(?:-GB)?"/)
          expect(german).toContain('This app is busy right now.')
          await held.release()
          expect((await admitted).status()).toBe(200)
        } finally {
          await held.release()
        }
      })

      await test.step('APP-SERVER-CAPACITY-BUSY-005: a grid whose sort is answered busy keeps its rows, waits Retry-After, and offers Retry after two refusals', async () => {
        await startServerWithSchema(SHOP_APP, { env: capacity(4), freshDatabase: true })
        await seedOrders(executeQuery)
        await page.clock.install()
        await page.goto('/orders')
        const grid = page.getByRole('grid', { name: 'Orders' })
        await expect(grid.getByText('Harbour lamps', { exact: true })).toBeVisible()
        const sortReads = await refuseSortReads(page, 120)
        await page.getByRole('columnheader', { name: 'Customer' }).click()
        await expect.poll(sortReads, { message: 'the sort never reached the server' }).toBe(1)
        await expect(grid.getByText('Harbour lamps', { exact: true })).toBeVisible()
        await expect(page.getByText('Updating paused')).toBeVisible()
        await expect(page.getByRole('alert')).toHaveCount(0)
        await page.clock.fastForward('01:00')
        expect(sortReads()).toBe(1)
        await page.clock.fastForward('01:40')
        await expect.poll(sortReads).toBe(2)
        const retry = page.getByRole('button', { name: 'Retry' })
        await expect(retry).toBeVisible()
        await page.clock.fastForward('05:00')
        await settleRequests()
        expect(sortReads()).toBe(2)
        await page.unroute('**/api/**')
        await retry.click()
        await expect(grid.getByRole('row').nth(1)).toContainText('Aiko Tanaka')
        await expect(page.getByText('Updating paused')).toHaveCount(0)
      })

      await test.step('APP-SERVER-CAPACITY-BUSY-009: a list whose next page is answered busy asks again once Retry-After has passed and never a third time', async () => {
        // The page's clock is still under the spec's hand from the step before.
        await page.goto('/orders-feed')
        const feed = page.getByTestId('order-feed')
        await expect(feed.getByText('Anchor chain', { exact: true })).toBeVisible()
        const nextPageReads = await refuseReads(page, 120, isSecondPageRead)
        const refusal = page.waitForResponse(
          (answer) => isSecondPageRead(answer.request()) && answer.status() === 503
        )
        await page.getByRole('button', { name: /load more/i }).click()
        await expect
          .poll(nextPageReads, { message: 'the next page never reached the server' })
          .toBe(1)
        // The list shows no mark of a busy answer: the clock moves only once
        // the page has been handed the refusal and started its wait.
        await refusalHandled(page, refusal)
        await expect(feed.getByText('Anchor chain', { exact: true })).toBeVisible()
        await page.clock.fastForward('01:00')
        expect(nextPageReads()).toBe(1)
        await page.clock.fastForward('01:40')
        await expect.poll(nextPageReads).toBe(2)
        await page.clock.fastForward('05:00')
        await settleRequests()
        expect(nextPageReads()).toBe(2)
        await page.unroute('**/api/**')
      })

      await test.step('APP-SERVER-CAPACITY-BUSY-015: a list whose next page is answered busy keeps its rows marked paused, offers Retry after two refusals, and Retry reads the next page', async () => {
        // The page's clock is still under the spec's hand from the steps before.
        await page.goto('/orders-feed')
        const feed = page.getByTestId('order-feed')
        await expect(feed.getByText('Anchor chain', { exact: true })).toBeVisible()
        const nextPageReads = await refuseReads(page, 120, isSecondPageRead)
        await page.getByRole('button', { name: /load more/i }).click()
        await expect
          .poll(nextPageReads, { message: 'the next page never reached the server' })
          .toBe(1)
        await expect(page.getByText('Updating paused')).toBeVisible()
        await expect(feed.getByText('Anchor chain', { exact: true })).toBeVisible()
        await expect(page.getByRole('alert')).toHaveCount(0)
        await page.clock.fastForward('02:40')
        await expect.poll(nextPageReads).toBe(2)
        const retry = page.getByRole('button', { name: 'Retry' })
        await expect(retry).toBeVisible()
        await page.unroute('**/api/**')
        await retry.click()
        await expect(feed.getByText('Fender set', { exact: true })).toBeVisible()
        await expect(feed.getByText('Anchor chain', { exact: true })).toBeVisible()
        await expect(page.getByText('Updating paused')).toHaveCount(0)
      })

      await test.step('APP-SERVER-CAPACITY-BUSY-008: past API_IP_RATE_LIMIT an address is answered 429 at once while the instance is busy, and its excess takes no place in line', async () => {
        server = await startServerWithSchema(SHOP_APP, {
          env: {
            SOVRIUM_MAX_ACTIVE_REQUESTS: '1',
            SOVRIUM_MAX_QUEUED_REQUESTS: '8',
            API_IP_RATE_LIMIT: '5',
          },
          freshDatabase: true,
        })
        await seedOrders(executeQuery)
        const held = await holdTable(server.databaseUrl!, 'orders')
        try {
          const { admitted } = await occupyWithHeldRead(request, held)
          const answered: APIResponse[] = []
          const reads = Array.from({ length: 6 }, () =>
            request.get('/api/tables/orders/records', { timeout: 60_000 }).then((answer) => {
              answered.push(answer)
              return answer
            })
          )
          await expect
            .poll(() => answered.length, {
              message: 'the reads past the address ceiling were not answered at once',
              timeout: 10_000,
            })
            .toBe(2)
          for (const answer of answered) {
            expect(answer.status()).toBe(429)
            expect(answer.headers()['retry-after']).toMatch(/^\d+$/)
          }
          expect(await held.waitingStatements()).toBe(1)
          await held.release()
          const statuses = (await Promise.all(reads)).map((answer) => answer.status())
          expect(statuses.filter((status) => status === 200)).toHaveLength(4)
          expect((await admitted).status()).toBe(200)
        } finally {
          await held.release()
        }
      })

      await test.step('APP-SERVER-CAPACITY-BUSY-012: a relayed mail keeps its place when a signed-in write arrives, and is filed once', async () => {
        server = await startServerWithSchema(MACHINE_SHOP_APP, {
          env: { ...capacity(1), ...MACHINE_ENV, SOVRIUM_METRICS_TOKEN: METRICS_TOKEN },
          freshDatabase: true,
        })
        await createAuthenticatedUser({ name: 'Ines Duarte', email: 'ines@harbour-shop.test' })
        await seedOrders(executeQuery)
        const relay = await playwright.request.newContext({ baseURL: server.url })
        const held = await holdTable(server.databaseUrl!, 'orders')
        try {
          const { admitted } = await occupyWithHeldRead(request, held)
          const relayed = relay.post('/api/automations/orders-inbox/email', {
            data: orderMail('Tide clock spares', 'tide-spares-regression@client.test'),
            headers: {
              'Content-Type': 'message/rfc822',
              Authorization: `Bearer ${ORDERS_RELAY_TOKEN}`,
            },
            timeout: 60_000,
          })
          await expectQueued(request, 1)
          const clerkWrite = request.post('/api/tables/orders/records', {
            data: { fields: { item: 'Storm lantern', customer: 'Ines Duarte' } },
            timeout: 60_000,
          })
          expect(await firstAnswered({ relayed, clerkWrite })).toBe('clerkWrite')
          await expectBusyApiAnswer(await clerkWrite)
          await held.release()
          expect((await relayed).status()).toBe(202)
          await expect
            .poll(async () => {
              const stored = (await executeQuery(
                "SELECT count(*)::int AS n FROM orders WHERE item = 'Tide clock spares'"
              )) as { rows: Array<{ n: number }> }
              return stored.rows[0]?.n
            })
            .toBe(1)
          expect((await admitted).status()).toBe(200)
        } finally {
          await held.release()
          await relay.dispose()
        }
      })

      await test.step('APP-SERVER-CAPACITY-BUSY-011: a public webhook keeps its place when a page load arrives, and its run is recorded once', async () => {
        const held = await holdTable(server.databaseUrl!, 'orders')
        try {
          const { admitted } = await occupyWithHeldRead(request, held)
          const delivery = playwright.request
            .newContext({ baseURL: server.url })
            .then(async (supplier) => {
              try {
                return await supplier.post('/api/automations/delivery-arrived/webhook', {
                  data: { item: 'Storm lantern', customer: 'North Quay Chandlers' },
                  timeout: 60_000,
                })
              } finally {
                await supplier.dispose()
              }
            })
          await expectQueued(request, 1)
          const pageLoad = request.get('/orders', { timeout: 60_000 })
          expect(await firstAnswered({ delivery, pageLoad })).toBe('pageLoad')
          const refusedPage = await pageLoad
          expect(refusedPage.status()).toBe(503)
          expect(refusedPage.headers()['retry-after']).toMatch(/^\d+$/)
          await held.release()
          expect((await delivery).status()).toBeLessThan(300)
          await expect.poll(() => countRunsByName(executeQuery, 'delivery-arrived')).toBe(1)
          await expect
            .poll(async () => {
              const stored = (await executeQuery(
                "SELECT count(*)::int AS n FROM orders WHERE item = 'Storm lantern'"
              )) as { rows: Array<{ n: number }> }
              return stored.rows[0]?.n
            })
            .toBe(1)
          expect((await admitted).status()).toBe(200)
        } finally {
          await held.release()
        }
      })

      await test.step('APP-SERVER-CAPACITY-BUSY-016: an undeclared webhook name, and a method the webhook does not accept, take no waiting page load’s place, while the declared webhook takes it', async () => {
        const busy = { request, databaseUrl: server.databaseUrl! }
        const runsBefore = await countRunsByName(executeQuery, 'delivery-arrived')
        const delivered = await expectTakesPageLoadsPlace(busy, 'declared webhook', () =>
          request.post('/api/automations/delivery-arrived/webhook', {
            data: { item: 'Harbour chart', customer: 'North Quay Chandlers' },
            timeout: 60_000,
          })
        )
        expect(delivered.status()).toBeLessThan(300)
        await expect
          .poll(() => countRunsByName(executeQuery, 'delivery-arrived'))
          .toBe(runsBefore + 1)
        await expectTakesNoPageLoadsPlace(busy, 'undeclared webhook', () =>
          request.post('/api/automations/late-delivery/webhook', {
            data: { item: 'Storm lantern', customer: 'Unknown sender' },
            timeout: 60_000,
          })
        )
        await expectTakesNoPageLoadsPlace(busy, 'webhook called with GET', () =>
          request.get('/api/automations/delivery-arrived/webhook', { timeout: 60_000 })
        )
        expect(await countRunsByName(executeQuery, 'delivery-arrived')).toBe(runsBefore + 1)
      })

      await test.step('APP-SERVER-CAPACITY-BUSY-017: a wrong relay token, and a hand-over to an automation with no relay, take no waiting page load’s place, while the relay with its token takes it and its message is filed once', async () => {
        const busy = { request, databaseUrl: server.databaseUrl! }
        const handOver = (automation: string, token: string, item: string, id: string) => () =>
          request.post(`/api/automations/${automation}/email`, {
            data: orderMail(item, id),
            headers: { 'Content-Type': 'message/rfc822', Authorization: `Bearer ${token}` },
            timeout: 60_000,
          })
        const relayed = await expectTakesPageLoadsPlace(
          busy,
          'relay with its token',
          handOver('orders-inbox', ORDERS_RELAY_TOKEN, 'Brass cleat spares', 'cleats-r@client.test')
        )
        expect(relayed.status()).toBe(202)
        await expect
          .poll(async () => {
            const stored = (await executeQuery(
              "SELECT count(*)::int AS n FROM orders WHERE item = 'Brass cleat spares'"
            )) as { rows: Array<{ n: number }> }
            return stored.rows[0]?.n
          })
          .toBe(1)
        await expectTakesNoPageLoadsPlace(
          busy,
          'relay with a wrong token',
          handOver('orders-inbox', 'relay-guessed-token', 'Rope spares', 'rope-r@client.test')
        )
        await expectTakesNoPageLoadsPlace(
          busy,
          'hand-over to an automation with no relay',
          handOver(
            'delivery-arrived',
            ORDERS_RELAY_TOKEN,
            'Sail cloth spares',
            'sail-r@client.test'
          )
        )
        const strays = (await executeQuery(
          "SELECT count(*)::int AS n FROM orders WHERE item IN ('Rope spares', 'Sail cloth spares')"
        )) as { rows: Array<{ n: number }> }
        expect(strays.rows[0]?.n).toBe(0)
      })

      await test.step('APP-SERVER-CAPACITY-BUSY-013: a log batch and an error report, with and without a bearer, give their place to a page load', async () => {
        const busy = { request, databaseUrl: server.databaseUrl! }
        const bearer = { Authorization: 'Bearer harbour-till-ingest-key' }
        await expectGivesWayToPageLoad(busy, 'log batch with a bearer', () =>
          request.post('/v1/logs', { data: ONE_LOG_LINE, headers: bearer, timeout: 60_000 })
        )
        await expectGivesWayToPageLoad(busy, 'error report with no header', () =>
          request.post('/api/1/envelope/', {
            data: ONE_ERROR_REPORT,
            headers: { 'Content-Type': 'application/x-sentry-envelope' },
            timeout: 60_000,
          })
        )
      })

      await test.step('APP-SERVER-CAPACITY-BUSY-014: an unsigned MCP call gives its place to a signed-in read, a signed one keeps it', async () => {
        server = await startServerWithSchema(MCP_SHOP_APP, {
          env: { ...capacity(1), ...MCP_ENV, SOVRIUM_METRICS_TOKEN: METRICS_TOKEN },
          freshDatabase: true,
        })
        await createAuthenticatedUser({ name: 'Bruno Costa', email: 'bruno@harbour-shop.test' })
        await seedOrders(executeQuery)
        const signedToken = await mintMcpAccessToken(request, oauthClient)
        const stranger = await playwright.request.newContext({ baseURL: server.url })
        try {
          const held = await holdTable(server.databaseUrl!, 'orders')
          try {
            const { admitted } = await occupyWithHeldRead(request, held)
            const unsigned = listMcpTools(stranger, 'harbour-assistant-made-up-token')
            await expectQueued(request, 1)
            const clerkRead = request.get('/api/tables/orders/records', { timeout: 60_000 })
            expect(await firstAnswered({ unsigned, clerkRead })).toBe('unsigned')
            await expectBusyApiAnswer(await unsigned)
            await held.release()
            expect((await clerkRead).status()).toBe(200)
            expect((await admitted).status()).toBe(200)
          } finally {
            await held.release()
          }
          const heldAgain = await holdTable(server.databaseUrl!, 'orders')
          try {
            const { admitted } = await occupyWithHeldRead(request, heldAgain)
            const signed = listMcpTools(stranger, signedToken)
            await expectQueued(request, 1)
            const clerkRead = request.get('/api/tables/orders/records', { timeout: 60_000 })
            expect(await firstAnswered({ signed, clerkRead })).toBe('clerkRead')
            await expectBusyApiAnswer(await clerkRead)
            await heldAgain.release()
            expect((await signed).status()).toBe(200)
            expect((await admitted).status()).toBe(200)
          } finally {
            await heldAgain.release()
          }
        } finally {
          await stranger.dispose()
        }
      })

      await test.step('APP-SERVER-CAPACITY-BUSY-019: a tab whose panel is answered busy keeps the page marked paused with no document load, and shows its panel once Retry-After has passed', async () => {
        // The page's clock is still under the spec's hand from the steps before.
        await startServerWithSchema(TABBED_SHOP_APP, { freshDatabase: true })
        await seedOrders(executeQuery)
        await page.goto('/order-file')
        await expect(page.getByTestId('file-summary')).toBeVisible()
        await waitForIslandReady(page)
        const documentLoads = { count: 0 }
        const countLoad = (sent: Request): void => {
          if (sent.isNavigationRequest() && sent.frame() === page.mainFrame())
            documentLoads.count += 1
        }
        page.on('request', countLoad)
        const panelReads = { count: 0 }
        await page.route('**/order-file?*', async (route) => {
          const sent = route.request()
          if (sent.isNavigationRequest() || !new URL(sent.url()).search.includes('tab=orders')) {
            return route.fallback()
          }
          panelReads.count += 1
          return route.fulfill({
            status: 503,
            headers: { 'Retry-After': '120', 'Content-Type': 'application/json' },
            body: JSON.stringify({
              success: false,
              error: 'busy',
              message: 'This app is busy right now',
              code: 'SERVICE_UNAVAILABLE',
            }),
          })
        })
        await page.getByRole('tab', { name: 'Orders' }).click()
        await expect.poll(() => panelReads.count).toBe(1)
        await settleRequests()
        expect(documentLoads.count).toBe(0)
        await expect(page.getByTestId('file-summary')).toBeAttached()
        await expect(page.getByText('Updating paused')).toBeVisible()
        await expect(page.getByRole('alert')).toHaveCount(0)
        await page.clock.fastForward('01:00')
        await settleRequests()
        expect(panelReads.count).toBe(1)
        await page.unroute('**/order-file?*')
        await page.clock.fastForward('01:40')
        await expect(page.getByTestId('file-orders')).toContainText('Anchor chain')
        await expect(page.getByText('Updating paused')).toHaveCount(0)
        expect(documentLoads.count).toBe(0)
        page.off('request', countLoad)
      })

      // The operator sets no capacity and the request pool serves fewer than the burst: reboot
      await test.step('APP-SERVER-CAPACITY-BUSY-018: a burst past the request pool is all at work, counted waiting for a connection below the line, never answered busy', async () => {
        await expectBurstWaitsBelowTheLine({
          startServerWithSchema: (app, options) =>
            startServerWithSchema(app, { ...options, freshDatabase: true }),
          executeQuery,
          request,
        })
      })
    }
  )
})
