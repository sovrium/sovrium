/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request as httpRequest } from 'node:http'
import { test, expect } from '@/specs/fixtures'
import { holdTable, type HeldTable } from '@/specs/helpers/held-database-reads'
import type { APIRequestContext, APIResponse } from '@playwright/test'

/**
 * E2E Tests for the admission classes: a request is ranked by what serves it
 * (an MCP endpoint, a page the app declares, a calendar feed), never by the
 * letters of its path.
 *
 * Source story: docs/user-stories/as-developer/infrastructure/server-capacity/admission-classes.md
 *   → US-INFRASTRUCTURE-SERVER-CAPACITY-ADMISSION-CLASSES
 * Decision: DEC-1766 Amendment A2
 * Schema: none (operator env vars `SOVRIUM_MAX_ACTIVE_REQUESTS`,
 * `SOVRIUM_MAX_QUEUED_REQUESTS`, `MCP_MOUNT_PATH`; no config key, ADR-069)
 *
 * HOW THE INSTANCE IS KEPT BUSY. As in `busy-answer.spec.ts`: one request at
 * work, one allowed to wait, and the one at work held inside PostgreSQL behind
 * a table lock the spec's own connection takes. Nothing is timed.
 *
 * WHAT IS OBSERVED. Who gives way: when a request arrives at a full queue,
 * the lower of it and the waiting one is answered busy at once. The class of a
 * request is read from which one is refused, never from the server's tables.
 *
 * WHY SPAWN. The capacity and MCP variables are read once at boot.
 *
 * NO SNAPSHOT ASSERTIONS. Statuses, headers and text only.
 */

test.use({ serverMode: 'spawn' })

const FULL_ACCESS = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

/** The harbour shop: its orders, a calendar of deliveries, and a report page the app keeps under `/api/v2`. */
const HARBOUR_APP = {
  name: 'harbour-shop-admission-classes',
  auth: { strategies: [{ type: 'emailAndPassword' }], apiKeys: true },
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'item', type: 'single-line-text', required: true },
        { id: 2, name: 'customer', type: 'single-line-text' },
        { id: 3, name: 'delivery', type: 'date' },
      ],
      permissions: FULL_ACCESS,
      calendarFeed: { start: 'delivery', title: 'item' },
    },
  ],
  pages: [
    {
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-GB', title: 'Orders', description: 'The orders of the harbour shop' },
      components: [{ type: 'text', element: 'h1', content: 'Harbour orders' }],
    },
    {
      name: 'harbour-report',
      path: '/api/v2/harbour-report',
      meta: { lang: 'en-GB', title: 'Harbour report', description: 'The weekly harbour report' },
      components: [{ type: 'text', element: 'h1', content: 'Weekly harbour report' }],
    },
  ],
} as const

/** One request at work, one more allowed to wait, and the MCP endpoint under the API. */
const BUSY_ENV = {
  SOVRIUM_MAX_ACTIVE_REQUESTS: '1',
  SOVRIUM_MAX_QUEUED_REQUESTS: '1',
  MCP_ENABLED: 'true',
  MCP_MOUNT_PATH: '/api/v2/mcp',
} as const

type ExecuteQuery = (sql: string) => Promise<unknown>

const seedOrders = async (executeQuery: ExecuteQuery): Promise<void> => {
  await executeQuery(
    `INSERT INTO orders (item, customer, delivery) VALUES
       ('Harbour lamps', 'Lena Varga', '2026-12-14'),
       ('Rope coils', 'Omar Haddad', '2026-12-15'),
       ('Brass cleats', 'Aiko Tanaka', '2026-12-16')`
  )
}

/** `503`, a whole number of seconds in `Retry-After`: the busy answer. */
const expectBusy = (response: APIResponse, who: string): void => {
  expect(response.status(), `${who} was not answered busy`).toBe(503)
  expect(response.headers()['retry-after'], `${who}: no Retry-After`).toMatch(/^\d+$/)
}

/** One read of the orders, admitted and held by the lock: the instance is now busy. */
const occupy = async (
  request: { get: (url: string, options?: { timeout?: number }) => Promise<APIResponse> },
  held: HeldTable
): Promise<{ readonly admitted: Promise<APIResponse> }> => {
  const admitted = request.get('/api/tables/orders/records', { timeout: 60_000 })
  await held.expectWaiting(1, 'the first read never reached the database')
  return { admitted }
}

/**
 * The first of two requests to be answered. While the instance is busy only a
 * refusal can be answered, so the first answer names the one that gave way.
 */
const firstAnswered = async (
  named: Readonly<Record<string, Promise<APIResponse>>>
): Promise<{ readonly who: string; readonly response: APIResponse }> =>
  Promise.race(
    Object.entries(named).map(async ([who, pending]) => ({ who, response: await pending }))
  )

/**
 * The reader's own calendar address for the deliveries, as a subscriber's
 * calendar app is given it.
 */
const mintDeliveriesFeed = async (request: {
  post: (url: string) => Promise<APIResponse>
}): Promise<string> => {
  const minted = await request.post('/api/tables/orders/calendar-feed/token')
  expect(minted.status(), await minted.text()).toBe(201)
  return new URL(((await minted.json()) as { url: string }).url).pathname
}

/**
 * An AI client opening its MCP event stream: a read, so its class alone
 * decides whether it may take a waiting read's place (a write always may).
 */
const MCP_STREAM = { headers: { Accept: 'text/event-stream' }, timeout: 60_000 } as const

/** APP-SERVER-CAPACITY-CLASS-004 */
const expectPageBusyBeforeGuardWhileWriteWaits = async ({
  startServerWithSchema,
  executeQuery,
  request,
  playwright,
  createAuthenticatedUser,
}: {
  readonly startServerWithSchema: (
    app: typeof HARBOUR_APP,
    options: { env: Record<string, string> }
  ) => Promise<{ readonly url: string; readonly databaseUrl?: string }>
  readonly executeQuery: ExecuteQuery
  readonly request: APIRequestContext
  readonly playwright: {
    request: { newContext: (options: { baseURL: string }) => Promise<APIRequestContext> }
  }
  readonly createAuthenticatedUser: (user: { name: string; email: string }) => Promise<unknown>
}): Promise<void> => {
  // GIVEN: the harbour shop on an instance that works on one request and
  // lets two more wait, whose operator lets a silent request wait three
  // seconds under a one-minute deadline, a signed-in clerk, the orders stored
  const server = await startServerWithSchema(HARBOUR_APP, {
    env: {
      ...BUSY_ENV,
      SOVRIUM_MAX_QUEUED_REQUESTS: '2',
      SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '3',
      API_TIMEOUT_MS: '60000',
    },
  })
  await createAuthenticatedUser({ name: 'Chloé Martin', email: 'chloe@harbour-shop.test' })
  await seedOrders(executeQuery)
  const visitor = await playwright.request.newContext({ baseURL: server.url })
  const held = await holdTable(server.databaseUrl!, 'orders')
  try {
    // AND: the instance is busy with one read of the orders
    const { admitted } = await occupy(visitor, held)
    // AND: the clerk records a delivery, which waits its turn
    const write = request.post('/api/tables/orders/records', {
      data: { fields: { item: 'Deck paint', customer: 'Chloé Martin' } },
      timeout: 60_000,
    })

    // WHEN: a reader opens the orders page, which waits its turn too
    const pageLoad = visitor.get('/orders', {
      timeout: 60_000,
      maxRetries: 0,
      headers: { Accept: 'text/html', 'Accept-Language': 'en-GB,en;q=0.8' },
    })

    // THEN: the page load is answered first, with the busy page and its wait
    const first = await firstAnswered({ write, page: pageLoad })
    expect(first.who, 'the request answered first').toBe('page')
    expectBusy(first.response, 'the waiting page load')
    expect(first.response.headers()['content-type'] ?? '').toContain('text/html')
    expect(await first.response.text()).toContain('This app is busy right now')

    // WHEN: the report ends
    await held.release()

    // THEN: the clerk's delivery kept its place, and is stored once
    expect((await write).status(), 'the waiting write was refused').toBe(201)
    expect(
      (
        (await executeQuery("SELECT count(*)::int AS n FROM orders WHERE item = 'Deck paint'")) as {
          rows: Array<{ n: number }>
        }
      ).rows[0]?.n
    ).toBe(1)
    await admitted.catch(() => undefined)
  } finally {
    await held.release()
    await visitor.dispose()
  }
}

/**
 * The harbour shop's back office, for the database's places: the orders a
 * report holds, the ledger the month-end closing reads, and the clerks' notes.
 */
const PLACES_APP = {
  name: 'harbour-shop-database-places',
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
    {
      id: 2,
      name: 'ledger',
      fields: [{ id: 1, name: 'entry', type: 'single-line-text', required: true }],
      permissions: FULL_ACCESS,
    },
    {
      id: 3,
      name: 'notes',
      fields: [{ id: 1, name: 'note', type: 'single-line-text', required: true }],
      permissions: FULL_ACCESS,
    },
  ],
  pages: [
    {
      name: 'orders',
      path: '/orders',
      meta: { lang: 'en-GB', title: 'Orders', description: 'The orders of the harbour shop' },
      components: [{ type: 'text', element: 'h1', content: 'Harbour orders' }],
    },
  ],
} as const

/** The operator's scrape token, so a spec can read the admission figures. */
const METRICS_TOKEN = 'harbour-shop-metrics-token-places-0123456789'

type StartPlacesServer = (
  app: typeof PLACES_APP,
  options: { env: Record<string, string> }
) => Promise<{ readonly url: string; readonly databaseUrl?: string }>

const seedPlaces = async (executeQuery: ExecuteQuery): Promise<void> => {
  await executeQuery(
    `INSERT INTO orders (item, customer) VALUES
       ('Harbour lamps', 'Lena Varga'), ('Rope coils', 'Omar Haddad'),
       ('Brass cleats', 'Aiko Tanaka'), ('Sail cloth', 'Bruno Costa')`
  )
  await executeQuery(
    `INSERT INTO ledger (entry) VALUES ('November chandlery'), ('November moorings')`
  )
  await executeQuery(`INSERT INTO notes (note) VALUES ('Quay 3 crane serviced')`)
}

/** The sum of a series' samples in the operator's scrape, every label alike. */
const scrapeSum = async (
  request: APIRequestContext,
  name: string,
  label?: string
): Promise<number> => {
  const scrape = await request.get('/api/metrics', {
    headers: { Authorization: `Bearer ${METRICS_TOKEN}` },
    timeout: 10_000,
  })
  const labels = label === undefined ? '(?:\\{[^}]*\\})?' : `\\{[^}]*${label}[^}]*\\}`
  return [...(await scrape.text()).matchAll(new RegExp(`^${name}${labels}\\s+(\\d+)`, 'gm'))]
    .map((match) => Number(match[1]))
    .reduce((sum, value) => sum + value, 0)
}

/** A request in flight, with its status once answered (0 until then). */
const tracked = (
  pending: Promise<APIResponse>
): { readonly state: { status: number }; readonly answer: Promise<APIResponse> } => {
  const state = { status: 0 }
  const answer = pending.then((response) => {
    state.status = response.status()
    return response
  })
  return { state, answer }
}

/** How many notes say `note`. */
const notesSaying = async (executeQuery: ExecuteQuery, note: string): Promise<number> =>
  Number(
    (
      (await executeQuery(`SELECT count(*)::int AS n FROM notes WHERE note = '${note}'`)) as {
        rows: Array<{ n: number }>
      }
    ).rows[0]?.n
  )

/** The busy page, as a page load is shown it. */
const expectBusyPage = async (response: APIResponse, who: string): Promise<void> => {
  expectBusy(response, who)
  expect(response.headers()['content-type'] ?? '').toContain('text/html')
  expect(await response.text()).toContain('This app is busy right now')
}

/** A reader opening the orders page, with no credential. */
const openOrdersPage = (visitor: APIRequestContext): Promise<APIResponse> =>
  visitor.get('/orders', {
    timeout: 60_000,
    maxRetries: 0,
    headers: { Accept: 'text/html', 'Accept-Language': 'en-GB,en;q=0.8' },
  })

interface PlacesFixtures {
  readonly startServerWithSchema: StartPlacesServer
  readonly executeQuery: ExecuteQuery
  readonly request: APIRequestContext
  readonly playwright: {
    request: { newContext: (options: { baseURL: string }) => Promise<APIRequestContext> }
  }
  readonly createAuthenticatedUser: (user: { name: string; email: string }) => Promise<unknown>
}

/** APP-SERVER-CAPACITY-CLASS-007 */
const expectStalledLineRefusesPagesEarly = async ({
  startServerWithSchema,
  executeQuery,
  request,
  playwright,
  createAuthenticatedUser,
}: PlacesFixtures): Promise<void> => {
  // GIVEN: the back office on an instance that works on one request at a time,
  // with a one-minute deadline, a signed-in clerk, the orders stored
  const server = await startServerWithSchema(PLACES_APP, {
    env: {
      SOVRIUM_MAX_ACTIVE_REQUESTS: '1',
      SOVRIUM_METRICS_TOKEN: METRICS_TOKEN,
      API_TIMEOUT_MS: '60000',
    },
  })
  await createAuthenticatedUser({ name: 'Lena Varga', email: 'lena@harbour-shop.test' })
  await seedPlaces(executeQuery)
  // AND: the instance has served its first turns: twelve reads of the notes at once
  const firstTurns = await Promise.all(
    Array.from({ length: 12 }, (_, index) =>
      request.get(`/api/tables/notes/records?limit=${String(index + 1)}`, { timeout: 60_000 })
    )
  )
  for (const response of firstTurns) expect(response.status()).toBe(200)
  const visitor = await playwright.request.newContext({ baseURL: server.url })
  const orders = await holdTable(server.databaseUrl!, 'orders')
  try {
    // AND: its one turn is held by a read of the orders: the line stops moving
    const { admitted } = await occupy(visitor, orders)
    // AND: the clerk records a note, which waits its turn
    const write = tracked(
      request.post('/api/tables/notes/records', {
        data: { fields: { note: 'Pilot boat refuelled' } },
        timeout: 60_000,
      })
    )

    // WHEN: three readers open the orders page
    const pages = await Promise.all(Array.from({ length: 3 }, () => openOrdersPage(visitor)))

    // THEN: each is shown the busy page while the line still does not move
    for (const [index, response] of pages.entries()) {
      await expectBusyPage(response, `page load ${String(index + 1)}`)
    }
    expect(await orders.waitingStatements()).toBe(1)
    // AND: each was refused before its wait ran out, and counted so
    expect(
      await scrapeSum(request, 'http_admission_refused_early_total', 'page-load'),
      'the page loads waited to the end of their wait before being refused'
    ).toBe(3)
    // AND: the clerk's note keeps its place
    expect(write.state.status).toBe(0)

    // WHEN: the line moves again
    await orders.release()

    // THEN: the note is stored once
    expect((await write.answer).status()).toBe(201)
    expect(await notesSaying(executeQuery, 'Pilot boat refuelled')).toBe(1)
    expect((await admitted).status()).toBe(200)
  } finally {
    await orders.release()
    await visitor.dispose()
  }
}

/** APP-SERVER-CAPACITY-CLASS-008 */
const expectFreshInstanceRefusesNobodyEarly = async ({
  startServerWithSchema,
  executeQuery,
  request,
  playwright,
}: PlacesFixtures): Promise<void> => {
  // GIVEN: the back office just started, working on one request at a time,
  // its orders stored, nothing served yet
  const server = await startServerWithSchema(PLACES_APP, {
    env: { SOVRIUM_MAX_ACTIVE_REQUESTS: '1', SOVRIUM_METRICS_TOKEN: METRICS_TOKEN },
  })
  await seedPlaces(executeQuery)
  const visitor = await playwright.request.newContext({ baseURL: server.url })
  const orders = await holdTable(server.databaseUrl!, 'orders')
  try {
    // AND: its one turn is held by a read of the orders
    const { admitted } = await occupy(visitor, orders)

    // WHEN: three readers open the orders page
    const pages = Array.from({ length: 3 }, () => tracked(openOrdersPage(visitor)))

    // THEN: all three wait their turn, none refused
    await expect
      .poll(() => scrapeSum(request, 'http_admission_queued', 'page-load'), {
        message: 'a page load arriving at a server that has just started was refused',
      })
      .toBe(3)
    expect(pages.filter(({ state }) => state.status !== 0)).toHaveLength(0)
    expect(await scrapeSum(request, 'http_admission_refused_early_total')).toBe(0)

    // WHEN: the line moves
    await orders.release()

    // THEN: each reader is shown the orders page
    for (const { answer } of pages) {
      const response = await answer
      expect(response.status()).toBe(200)
      expect(await response.text()).toContain('Harbour orders')
    }
    expect((await admitted).status()).toBe(200)
  } finally {
    await orders.release()
    await visitor.dispose()
  }
}

/**
 * An upload sent in two halves: the first half goes now, the rest when
 * `finish` is called, so the body is still arriving in between. With
 * `declaresLength: false` it announces no length and is sent in chunks, as a
 * client streaming what it has not finished producing does.
 */
const startUploadInTwoHalves = async (
  baseUrl: string,
  cookie: string,
  body: string,
  declaresLength = true
): Promise<{
  readonly state: { status: number }
  readonly answered: Promise<number>
  readonly finish: () => void
}> => {
  const bytes = Buffer.from(body)
  const half = Math.floor(bytes.length / 2)
  const state = { status: 0 }
  const upload = httpRequest(new URL('/api/tables/notes/records', baseUrl), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(declaresLength
        ? { 'Content-Length': String(bytes.length) }
        : { 'Transfer-Encoding': 'chunked' }),
      Cookie: cookie,
      Origin: new URL(baseUrl).origin,
    },
  })
  const answered = new Promise<number>((resolve, reject) => {
    upload.on('response', (response) => {
      state.status = response.statusCode ?? 0
      response.resume()
      response.on('end', () => resolve(state.status))
    })
    upload.on('error', reject)
  })
  await new Promise<void>((resolve) => upload.write(bytes.subarray(0, half), () => resolve()))
  return { state, answered, finish: () => upload.end(bytes.subarray(half)) }
}

/** APP-SERVER-CAPACITY-CLASS-009 */
const expectUploadArrivingHoldsNoTurn = async ({
  startServerWithSchema,
  executeQuery,
  request,
  playwright,
  createAuthenticatedUser,
}: PlacesFixtures): Promise<void> => {
  // GIVEN: the back office on an instance that works on one request at a
  // time, a signed-in clerk, the orders stored
  const server = await startServerWithSchema(PLACES_APP, {
    env: {
      SOVRIUM_MAX_ACTIVE_REQUESTS: '1',
      SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '15',
      API_TIMEOUT_MS: '60000',
    },
  })
  await createAuthenticatedUser({ name: 'Bruno Costa', email: 'bruno@harbour-shop.test' })
  await seedPlaces(executeQuery)
  const cookie = (await request.storageState()).cookies
    .map(({ name, value }) => `${name}=${value}`)
    .join('; ')
  const visitor = await playwright.request.newContext({ baseURL: server.url })
  try {
    // AND: the clerk's note is on its way on a slow link: half of it has arrived
    const upload = await startUploadInTwoHalves(
      server.url,
      cookie,
      JSON.stringify({ fields: { note: 'Survey photos of the north quay, batch 14' } })
    )

    // WHEN: a reader opens the orders page while the rest of the note is still on its way
    const page = await openOrdersPage(visitor)

    // THEN: she is shown the orders page
    expect(page.status(), 'the page load waited for a turn the arriving upload held').toBe(200)
    expect(await page.text()).toContain('Harbour orders')
    expect(upload.state.status).toBe(0)

    // WHEN: the rest of the note arrives
    upload.finish()

    // THEN: the note is stored once
    expect(await upload.answered).toBe(201)
    expect(await notesSaying(executeQuery, 'Survey photos of the north quay, batch 14')).toBe(1)
  } finally {
    await visitor.dispose()
  }
}

/** APP-SERVER-CAPACITY-CLASS-010 */
const expectUploadOfUnknownLengthHoldsNoTurn = async ({
  startServerWithSchema,
  executeQuery,
  request,
  playwright,
  createAuthenticatedUser,
}: PlacesFixtures): Promise<void> => {
  // GIVEN: the back office on an instance that works on one request at a
  // time, a signed-in clerk, the orders stored
  const server = await startServerWithSchema(PLACES_APP, {
    env: {
      SOVRIUM_MAX_ACTIVE_REQUESTS: '1',
      SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '15',
      API_TIMEOUT_MS: '60000',
    },
  })
  await createAuthenticatedUser({ name: 'Ines Moreau', email: 'ines@harbour-shop.test' })
  await seedPlaces(executeQuery)
  const cookie = (await request.storageState()).cookies
    .map(({ name, value }) => `${name}=${value}`)
    .join('; ')
  const visitor = await playwright.request.newContext({ baseURL: server.url })
  try {
    // AND: the clerk's note is streaming in without a declared length: half of it has arrived
    const upload = await startUploadInTwoHalves(
      server.url,
      cookie,
      JSON.stringify({ fields: { note: 'Dredging log of the east basin, week 49' } }),
      false
    )

    // WHEN: a reader opens the orders page while the rest of the note is still on its way
    const page = await openOrdersPage(visitor)

    // THEN: she is shown the orders page
    expect(
      page.status(),
      'the page load waited for a turn the arriving upload of unknown length held'
    ).toBe(200)
    expect(await page.text()).toContain('Harbour orders')
    expect(upload.state.status).toBe(0)

    // WHEN: the rest of the note arrives
    upload.finish()

    // THEN: the note is stored once
    expect(await upload.answered).toBe(201)
    expect(await notesSaying(executeQuery, 'Dredging log of the east basin, week 49')).toBe(1)
  } finally {
    await visitor.dispose()
  }
}

test.describe('US-INFRASTRUCTURE-SERVER-CAPACITY-ADMISSION-CLASSES: Admission classes', () => {
  test.fixme(
    'APP-SERVER-CAPACITY-CLASS-001: an AI client opening its event stream at an MCP endpoint the operator mounted at /api/v2/mcp, while the queue holds an export, takes the export’s place, the export is answered busy, and the endpoint answers the client once the instance is free',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
      // GIVEN: the harbour shop on an instance that works on one request and
      // lets one more wait, its MCP endpoint mounted at /api/v2/mcp, a
      // signed-in clerk, the orders stored
      const server = await startServerWithSchema(HARBOUR_APP, { env: BUSY_ENV })
      await createAuthenticatedUser({ name: 'Lena Varga', email: 'lena@harbour-shop.test' })
      await seedOrders(executeQuery)
      // AND: (control) the endpoint is mounted there: it answers, and not 404
      expect((await request.get('/api/v2/mcp', MCP_STREAM)).status()).not.toBe(404)
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        const { admitted } = await occupy(request, held)
        // AND: the clerk's export of the orders waits its turn
        const waitingExport = request.get('/api/tables/orders/export', { timeout: 60_000 })

        // WHEN: an AI client opens its event stream on the MCP endpoint
        const mcpStream = request.get('/api/v2/mcp', MCP_STREAM)

        // THEN: the export gives its place to the AI client, and is answered busy
        const first = await firstAnswered({ export: waitingExport, mcp: mcpStream })
        expect(first.who, 'the request that gave way').toBe('export')
        expectBusy(first.response, 'the waiting export')

        // WHEN: the first read can run
        await held.release()

        // THEN: the MCP endpoint answers the client itself, never the busy answer
        const answered = await mcpStream
        expect(answered.status()).not.toBe(503)
        expect(answered.status()).not.toBe(404)
        expect((await admitted).status()).toBe(200)
      } finally {
        await held.release()
      }
    }
  )

  test.fixme(
    'APP-SERVER-CAPACITY-CLASS-002: a reader opening a page the app declares at /api/v2/harbour-report while the queue holds an export takes the export’s place, the export is answered busy, and the reader is shown the page once the instance is free',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
      // GIVEN: the harbour shop, a signed-in clerk, the orders stored
      const server = await startServerWithSchema(HARBOUR_APP, { env: BUSY_ENV })
      await createAuthenticatedUser({ name: 'Omar Haddad', email: 'omar@harbour-shop.test' })
      await seedOrders(executeQuery)
      // AND: (control) the weekly report is a page served at /api/v2/harbour-report
      const control = await request.get('/api/v2/harbour-report')
      expect(control.status()).toBe(200)
      expect(await control.text()).toContain('Weekly harbour report')
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        // AND: the instance is busy with one read, a clerk's export waiting
        const { admitted } = await occupy(request, held)
        const waitingExport = request.get('/api/tables/orders/export', { timeout: 60_000 })

        // WHEN: a reader opens the weekly report
        const pageLoad = request.get('/api/v2/harbour-report', { timeout: 60_000 })

        // THEN: the export gives its place to the page load, and is answered busy
        const first = await firstAnswered({ export: waitingExport, page: pageLoad })
        expect(first.who, 'the request that gave way').toBe('export')
        expectBusy(first.response, 'the waiting export')

        // WHEN: the first read can run
        await held.release()

        // THEN: the reader is shown the report
        const served = await pageLoad
        expect(served.status()).toBe(200)
        expect(await served.text()).toContain('Weekly harbour report')
        expect((await admitted).status()).toBe(200)
      } finally {
        await held.release()
      }
    }
  )

  test.fixme(
    'APP-SERVER-CAPACITY-CLASS-003: a calendar subscription feed polled while the queue holds a page load is answered busy at once, with Retry-After, and the page load keeps its place and is served once the instance is free',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
      // GIVEN: the harbour shop, a clerk who subscribed her calendar to the
      // deliveries, the orders stored
      const server = await startServerWithSchema(HARBOUR_APP, { env: BUSY_ENV })
      await createAuthenticatedUser({ name: 'Aiko Tanaka', email: 'aiko@harbour-shop.test' })
      await seedOrders(executeQuery)
      const feed = await mintDeliveriesFeed(request)
      // AND: (control) her calendar reads the deliveries from that address
      const control = await request.get(feed)
      expect(control.status()).toBe(200)
      expect(await control.text()).toContain('Harbour lamps')
      const held = await holdTable(server.databaseUrl!, 'orders')
      try {
        // AND: the instance is busy with one read, a reader's page load waiting
        const { admitted } = await occupy(request, held)
        const pageLoad = request.get('/orders', { timeout: 60_000 })

        // WHEN: her calendar polls the deliveries feed
        const poll = request.get(feed, { timeout: 60_000 })

        // THEN: the poll is answered busy at once: nobody is waiting for it,
        // and the calendar keeps its last copy until its next poll
        const first = await firstAnswered({ poll, page: pageLoad })
        expect(first.who, 'the request that gave way').toBe('poll')
        expectBusy(first.response, 'the calendar poll')

        // WHEN: the first read can run
        await held.release()

        // THEN: the reader's page load kept its place and is served
        const served = await pageLoad
        expect(served.status()).toBe(200)
        expect(await served.text()).toContain('Harbour orders')
        expect((await admitted).status()).toBe(200)
      } finally {
        await held.release()
      }
    }
  )

  // DEC-1779 A4: a request the idle guard would answer in its place gets the
  // busy answer from its line first; a write, which the guard does not cut,
  // keeps its place up to the request deadline.
  test(
    'APP-SERVER-CAPACITY-CLASS-004: on an instance whose idle guard is shorter than the request deadline, a page load waiting in a full line is shown the busy page, never the idle guard’s answer, while a signed-in clerk’s write waiting beside it keeps its place and is stored once the instance is free',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      playwright,
      createAuthenticatedUser,
    }) => {
      // GIVEN: the harbour shop, busy with one read, its guard shorter than its deadline
      // WHEN: a clerk's write and then a reader's page load wait their turn
      // THEN: the page load gets the busy page from its line; the write is stored once free
      await expectPageBusyBeforeGuardWhileWriteWaits({
        startServerWithSchema,
        executeQuery,
        request,
        playwright,
        createAuthenticatedUser,
      })
    }
  )

  // DEC-1781 B: refused as soon as the line cannot reach a reader, never at the end of her wait.
  test(
    'APP-SERVER-CAPACITY-CLASS-007: On an instance that has served its first turns, page loads waiting in a line that stops moving are shown the busy page before their wait runs out and counted as refused early, while a signed-in clerk’s write waiting beside them keeps its place and is stored once the line moves',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      playwright,
      createAuthenticatedUser,
    }) => {
      // GIVEN: an instance that has served its first turns, its one turn now held
      // WHEN: a clerk's write and three page loads wait in a line that does not move
      // THEN: the page loads get the busy page, counted early; the write is stored once it moves
      await expectStalledLineRefusesPagesEarly({
        startServerWithSchema,
        executeQuery,
        request,
        playwright,
        createAuthenticatedUser,
      })
    }
  )

  // DEC-1781 B3: a cold start refuses nobody early.
  test(
    'APP-SERVER-CAPACITY-CLASS-008: On an instance that has just started, page loads arriving at a line that does not move wait their turn, none refused early, and are shown their page once it moves',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      playwright,
      createAuthenticatedUser,
    }) => {
      // GIVEN: an instance that has just started, its one turn held
      // WHEN: three page loads arrive
      // THEN: all three wait, none refused, and each is shown the page once the line moves
      await expectFreshInstanceRefusesNobodyEarly({
        startServerWithSchema,
        executeQuery,
        request,
        playwright,
        createAuthenticatedUser,
      })
    }
  )

  // DEC-1781 C: a turn is taken once the request's body has arrived.
  test(
    'APP-SERVER-CAPACITY-CLASS-009: While a signed-in clerk’s upload is still arriving on an instance that works on one request at a time, a reader’s page load is served, and the upload is stored once its body has arrived',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      playwright,
      createAuthenticatedUser,
    }) => {
      // GIVEN: a clerk's note half arrived on an instance working on one request at a time
      // WHEN: a reader opens the orders page
      // THEN: she is shown it, and the note is stored once the rest arrives
      await expectUploadArrivingHoldsNoTurn({
        startServerWithSchema,
        executeQuery,
        request,
        playwright,
        createAuthenticatedUser,
      })
    }
  )

  // DEC-1782 B3: a body of unknown length within the body limit is read
  // before its turn, as one that declares its length.
  test(
    'APP-SERVER-CAPACITY-CLASS-010: While a signed-in clerk’s note sent without a declared length is still arriving on an instance that works on one request at a time, a reader’s page load is served, and the note is stored once its body has arrived',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      playwright,
      createAuthenticatedUser,
    }) => {
      // GIVEN: a clerk's note of unknown length half arrived on an instance working on one request at a time
      // WHEN: a reader opens the orders page
      // THEN: she is shown it, and the note is stored once the rest arrives
      await expectUploadOfUnknownLengthHoldsNoTurn({
        startServerWithSchema,
        executeQuery,
        request,
        playwright,
        createAuthenticatedUser,
      })
    }
  )

  test(
    'APP-SERVER-CAPACITY-CLASS-REGRESSION: a page load is answered busy before the idle guard, a stalled line refuses page loads early but never a fresh server, and a body still arriving holds no turn',
    { tag: ['@regression', '@domain:infrastructure'] },
    async ({
      startServerWithSchema,
      executeQuery,
      request,
      playwright,
      createAuthenticatedUser,
    }) => {
      // A guard shorter than the deadline and a longer line: reboot
      await test.step('APP-SERVER-CAPACITY-CLASS-004: a page load in a full line is answered busy before the idle guard, a write keeps its place', async () => {
        await expectPageBusyBeforeGuardWhileWriteWaits({
          startServerWithSchema,
          executeQuery,
          request,
          playwright,
          createAuthenticatedUser,
        })
      })

      // The database's places, the early refusal and the arriving body: one boot each
      const places: StartPlacesServer = (app, options) =>
        startServerWithSchema(app, { ...options, freshDatabase: true })
      const placesFixtures = {
        startServerWithSchema: places,
        executeQuery,
        request,
        playwright,
        createAuthenticatedUser,
      }

      await test.step('APP-SERVER-CAPACITY-CLASS-007: page loads in a stalled line are refused early, a write keeps its place', async () => {
        await expectStalledLineRefusesPagesEarly(placesFixtures)
      })

      await test.step('APP-SERVER-CAPACITY-CLASS-008: a server that has just started refuses no page load early', async () => {
        await expectFreshInstanceRefusesNobodyEarly(placesFixtures)
      })

      await test.step('APP-SERVER-CAPACITY-CLASS-009: an upload still arriving holds no turn', async () => {
        await expectUploadArrivingHoldsNoTurn(placesFixtures)
      })

      await test.step('APP-SERVER-CAPACITY-CLASS-010: a note of unknown length still arriving holds no turn', async () => {
        await expectUploadOfUnknownLengthHoldsNoTurn(placesFixtures)
      })
    }
  )

  // REGRESSION-SPLIT: red-rollup APP-SERVER-CAPACITY-CLASS-001, APP-SERVER-CAPACITY-CLASS-002, APP-SERVER-CAPACITY-CLASS-003 — drafted while the three are still RED
  test.fixme(
    'APP-SERVER-CAPACITY-CLASS-REGRESSION-2: under a full queue an AI client’s stream and a reader’s page are served before an export, wherever they are mounted, and a calendar feed waits for the next poll',
    { tag: ['@regression', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
      const server = await startServerWithSchema(HARBOUR_APP, { env: BUSY_ENV })
      await createAuthenticatedUser({ name: 'Bruno Costa', email: 'bruno@harbour-shop.test' })
      await seedOrders(executeQuery)
      const feed = await mintDeliveriesFeed(request)

      await test.step('APP-SERVER-CAPACITY-CLASS-001: an MCP stream mounted under the API takes the place of a waiting export', async () => {
        const held = await holdTable(server.databaseUrl!, 'orders')
        try {
          const { admitted } = await occupy(request, held)
          const waitingExport = request.get('/api/tables/orders/export', { timeout: 60_000 })
          const mcpStream = request.get('/api/v2/mcp', MCP_STREAM)
          const first = await firstAnswered({ export: waitingExport, mcp: mcpStream })
          expect(first.who).toBe('export')
          expectBusy(first.response, 'the waiting export')
          await held.release()
          const answered = await mcpStream
          expect(answered.status()).not.toBe(503)
          expect(answered.status()).not.toBe(404)
          expect((await admitted).status()).toBe(200)
        } finally {
          await held.release()
        }
      })

      await test.step('APP-SERVER-CAPACITY-CLASS-002: a page declared under /api/v2 takes the place of a waiting export', async () => {
        const held = await holdTable(server.databaseUrl!, 'orders')
        try {
          const { admitted } = await occupy(request, held)
          const waitingExport = request.get('/api/tables/orders/export', { timeout: 60_000 })
          const pageLoad = request.get('/api/v2/harbour-report', { timeout: 60_000 })
          const first = await firstAnswered({ export: waitingExport, page: pageLoad })
          expect(first.who).toBe('export')
          expectBusy(first.response, 'the waiting export')
          await held.release()
          const served = await pageLoad
          expect(served.status()).toBe(200)
          expect(await served.text()).toContain('Weekly harbour report')
          expect((await admitted).status()).toBe(200)
        } finally {
          await held.release()
        }
      })

      await test.step('APP-SERVER-CAPACITY-CLASS-003: a calendar feed poll is answered busy while a page load keeps its place', async () => {
        const held = await holdTable(server.databaseUrl!, 'orders')
        try {
          const { admitted } = await occupy(request, held)
          const pageLoad = request.get('/orders', { timeout: 60_000 })
          const poll = request.get(feed, { timeout: 60_000 })
          const first = await firstAnswered({ poll, page: pageLoad })
          expect(first.who).toBe('poll')
          expectBusy(first.response, 'the calendar poll')
          await held.release()
          const served = await pageLoad
          expect(served.status()).toBe(200)
          expect(await served.text()).toContain('Harbour orders')
          expect((await admitted).status()).toBe(200)
        } finally {
          await held.release()
        }
      })
    }
  )
})
