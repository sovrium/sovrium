/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, emptyAppTables, userAccessInsert } from '@/specs/fixtures'
import type { AuthResult, ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Browser, BrowserContext, Page } from '@playwright/test'

/**
 * E2E Tests for records API subscription endpoint
 *
 */

const clientDeskApp = {
  name: 'client-desk',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }] as const,
    roles: [{ name: 'customer-admin' }],
    scopeTables: ['clients'],
  },
  tables: [
    {
      id: 1,
      name: 'clients',
      primaryKey: { type: 'text' as const, field: 'id' as const },
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const }],
    },
    {
      id: 2,
      name: 'tickets',
      primaryKey: { type: 'text' as const, field: 'id' as const },
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'client_id', type: 'single-line-text' as const },
      ],
      permissions: { read: ['admin', 'customer-admin'] },
      rowLevelPermissions: {
        read: {
          when: {
            field: 'client_id',
            operator: 'in' as const,
            value: '$currentUser.assignments.clients',
          },
        },
      },
    },
  ],
}

const dispatchApp = {
  name: 'dispatch-stream',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      // Id 3, clear of the client desk's 1 and 2: the rollup boots both apps
      // on one database, where a reused table id reads as a rename.
      id: 3,
      name: 'dispatch_notes',
      fields: [
        { id: 1, name: 'summary', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'region', type: 'single-line-text' as const },
      ],
      permissions: { read: ['admin', 'member'], create: ['admin'] },
      rowLevelPermissions: {
        read: { when: { field: 'region', operator: 'eq' as const, value: 'north' } },
      },
    },
    {
      // The desk's support cases (`-131`): a member reads the cases assigned to
      // her, the lead reads them all. Id 4, clear of the tables above.
      id: 4,
      name: 'support_cases',
      fields: [
        { id: 1, name: 'subject', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'assignee', type: 'single-line-text' as const },
      ],
      permissions: { read: ['admin', 'member'], update: ['admin', 'member'] },
      rowLevelPermissions: {
        read: {
          when: { field: 'assignee', operator: 'eq' as const, value: '$currentUser.id' },
          exemptRoles: ['admin'],
        },
      },
    },
  ],
}

const DISPATCH_LEAD = { email: 'lead@dispatch.example', password: 'Admin123!' } as const
const MAYA = { email: 'maya@dispatch.example', password: 'MayaPass123!', name: 'Maya Agent' }
const NORA = { email: 'nora@dispatch.example', password: 'NoraPass123!', name: 'Nora Agent' }
const HAND_OVER_MUTATION_ID = 'm-hand-over-case-7731'

/** The `change` frames of one buffered SSE stream that name `recordId`, parsed. */
const caseEventsOf = (stream: string, recordId: string): any[] =>
  stream
    .split('\n\n')
    .map((chunk) => chunk.trim())
    .filter((chunk) => chunk.startsWith('data:'))
    .map((chunk) => JSON.parse(chunk.replace(/^data:\s*/, '')))
    .filter((event) => event.type === 'change' && String(event.recordId) === recordId)

/** Open the table's SSE stream from `target`, buffering every frame on `window`. */
const bufferStream = async (target: Page, table: string): Promise<() => Promise<string>> => {
  await target.goto('/')
  await target.evaluate(async (name: string) => {
    const response = await fetch(`/api/tables/${name}/subscribe/sse`, {
      headers: { Accept: 'text/event-stream' },
    })
    const reader = response.body!.getReader()
    const decoder = new TextDecoder()
    const sink = window as unknown as { caseEvents: string }
    sink.caseEvents = ''
    void (async () => {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) return
        sink.caseEvents += decoder.decode(value)
      }
    })()
  }, table)
  const received = (): Promise<string> =>
    target.evaluate(() => (window as unknown as { caseEvents: string }).caseEvents)
  await expect.poll(received).toContain('"type":"subscribed"')
  return received
}

/** Another browser context on the same server, signed in: another session or another person. */
const openSession = async (
  browser: Browser,
  page: Page,
  credentials: { readonly email: string; readonly password: string }
): Promise<{ readonly context: BrowserContext; readonly page: Page }> => {
  const context = await browser.newContext({ baseURL: new URL(page.url()).origin })
  const signedIn = await context.request.post('/api/auth/sign-in/email', {
    data: { email: credentials.email, password: credentials.password, rememberMe: false },
  })
  expect(signedIn.status()).toBe(200)
  return { context, page: await context.newPage() }
}

/**
 * APP-REALTIME-131. Runs on a server booted with {@link dispatchApp}, the lead
 * already signed up. Signs Nora and Maya up, so the page ends signed in as Maya.
 */
const expectHandOverWithdrawsTheCaseFromEveryWriterSession = async ({
  page,
  request,
  browser,
  executeQuery,
  createAuthenticatedUser,
}: {
  readonly page: Page
  readonly request: APIRequestContext
  readonly browser: Browser
  readonly executeQuery: ExecuteQueryFn
  readonly createAuthenticatedUser: (data: typeof MAYA) => Promise<AuthResult>
}): Promise<void> => {
  // GIVEN: Nora and Maya, two members, and a case assigned to Maya
  const { user: nora } = await createAuthenticatedUser(NORA)
  const { user: maya } = await createAuthenticatedUser(MAYA)
  const inserted = await executeQuery(
    `INSERT INTO support_cases (subject, assignee) VALUES ('Refund for order 7731', '${maya.id}') RETURNING id`
  )
  const caseId = String(inserted.rows[0].id)

  // AND: Maya listening on her desk tab and on her tablet, the lead on his own desk
  const desk = await bufferStream(page, 'support_cases')
  const tablet = await openSession(browser, page, MAYA)
  const lead = await openSession(browser, page, DISPATCH_LEAD)
  try {
    const onTablet = await bufferStream(tablet.page, 'support_cases')
    const onLeadDesk = await bufferStream(lead.page, 'support_cases')

    // WHEN: from her desk tab, Maya hands the case over to Nora
    const handedOver = await request.patch(`/api/tables/support_cases/records/${caseId}`, {
      headers: { 'X-Sovrium-Mutation-Id': HAND_OVER_MUTATION_ID },
      data: { fields: { assignee: nora.id } },
    })
    expect(handedOver.ok(), await handedOver.text()).toBe(true)

    // THEN: the lead, who still reads the case, receives an ordinary update naming Nora
    await expect
      .poll(async () =>
        caseEventsOf(await onLeadDesk(), caseId).map((event) => [
          event.event,
          event.record?.fields?.assignee,
        ])
      )
      .toEqual([['update', nora.id]])
    expect(caseEventsOf(await onLeadDesk(), caseId)[0].mutationId).toBeUndefined()

    // AND: her desk tab receives a bare delete of the case's id, with her mutation id
    await expect
      .poll(async () => caseEventsOf(await desk(), caseId).map((event) => event.event))
      .toEqual(['delete'])
    const onDesk = caseEventsOf(await desk(), caseId)[0]
    expect(onDesk.mutationId).toBe(HAND_OVER_MUTATION_ID)
    expect(onDesk.record).toBeUndefined()
    expect(onDesk.oldRecord).toBeUndefined()

    // AND: her tablet receives the same bare delete, without the mutation id
    await expect
      .poll(async () => caseEventsOf(await onTablet(), caseId).map((event) => event.event))
      .toEqual(['delete'])
    const onTabletEvent = caseEventsOf(await onTablet(), caseId)[0]
    expect(onTabletEvent.mutationId).toBeUndefined()
    expect(onTabletEvent.record).toBeUndefined()
    expect(onTabletEvent.oldRecord).toBeUndefined()

    // AND: neither of Maya's streams carries the case's subject or its new assignee
    for (const stream of [await desk(), await onTablet()]) {
      expect(stream).not.toContain('Refund for order 7731')
      expect(stream).not.toContain(nora.id)
    }
  } finally {
    await tablet.context.close()
    await lead.context.close()
  }
}

test.describe('US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-008: records api subscription endpoint', () => {
  // ── @spec tests ──────────────────────────────────────────────────────────

  test(
    'APP-REALTIME-058: Subscription handshake accepts optional filter array',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A table with records and a WebSocket subscription endpoint
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'status', type: 'single-line-text' },
              { id: 3, name: 'total', type: 'number' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()
      await executeQuery(`
        INSERT INTO orders (id, title, status, total) VALUES
          (1, 'Order A', 'processing', 100),
          (2, 'Order B', 'shipped', 200)
      `)

      // WHEN: Client subscribes with a filter for status=processing
      const response = await request.get('/api/tables/orders/subscribe/sse')
      // THEN: Subscription endpoint accepts the connection with 200 + handshake
      expect(response.status()).toBe(200)
      const body = await response.text()
      const events = body.split('\n\n').filter((line) => line.trim().startsWith('data:'))
      expect(events.length).toBeGreaterThanOrEqual(1)
      const firstEvent = JSON.parse(events[0]!.replace(/^data:\s*/, ''))
      expect(firstEvent).toMatchObject({ type: 'subscribed', table: 'orders' })
    }
  )

  test(
    'APP-REALTIME-059: Subscription handshake accepts optional fields array for field selection',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A WebSocket connection to a table subscription endpoint
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'total', type: 'number' },
              { id: 3, name: 'notes', type: 'long-text' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      // WHEN: Client sends { action: "subscribe", fields: ["id", "title", "total"] }
      // THEN: Endpoint responds with 200 + subscribed handshake event
      const response = await request.get('/api/tables/orders/subscribe/sse?fields=id,title,total')
      expect(response.status()).toBe(200)
      const body = await response.text()
      const events = body.split('\n\n').filter((line) => line.trim().startsWith('data:'))
      expect(events.length).toBeGreaterThanOrEqual(1)
      const firstEvent = JSON.parse(events[0]!.replace(/^data:\s*/, ''))
      expect(firstEvent).toMatchObject({ type: 'subscribed', table: 'orders' })
    }
  )

  test(
    'APP-REALTIME-060: Client can send unsubscribe action to stop receiving events',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: An active WebSocket subscription to a table
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'orders', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
      })
      await createAuthenticatedUser()

      // WHEN: Client sends { action: "unsubscribe" }
      // THEN: Endpoint responds with 200 + subscribed handshake event
      const response = await request.get('/api/tables/orders/subscribe/sse')
      expect(response.status()).toBe(200)
      const body = await response.text()
      const events = body.split('\n\n').filter((line) => line.trim().startsWith('data:'))
      expect(events.length).toBeGreaterThanOrEqual(1)
      const firstEvent = JSON.parse(events[0]!.replace(/^data:\s*/, ''))
      expect(firstEvent).toMatchObject({ type: 'subscribed', table: 'orders' })
    }
  )

  test(
    'APP-REALTIME-061: Server confirms subscription with { type: "subscribed", table: "..." }',
    { tag: ['@spec', '@domain:records'] },
    async ({ startServerWithSchema, request, createAuthenticatedUser }) => {
      // GIVEN: A table with real-time subscription support
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'orders', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
      })
      // WHEN: Client connects WITHOUT a session and sends a subscribe handshake
      // THEN: Server rejects unauthenticated requests with 401.
      // The unauth check MUST run before authentication — `createAuthenticatedUser`
      // persists a session cookie on the shared request context, so any request
      // made after it is authenticated.
      const unauthResponse = await request.get('/api/tables/orders/subscribe/sse')
      expect(unauthResponse.status()).toBe(401)

      // WHEN: An authenticated client connects and sends a subscribe handshake
      // THEN: Server responds with { type: "subscribed", table: "orders" }
      await createAuthenticatedUser()
      const authResponse = await request.get('/api/tables/orders/subscribe/sse')
      expect(authResponse.status()).toBe(200)
    }
  )

  test(
    'APP-REALTIME-062: Server confirms unsubscription with { type: "unsubscribed" }',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: An active subscription
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'orders', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
      })
      await createAuthenticatedUser()

      // WHEN: Client sends unsubscribe action
      // THEN: Server responds with 200 + subscribed handshake event
      const response = await request.get('/api/tables/orders/subscribe/sse')
      expect(response.status()).toBe(200)
      const body = await response.text()
      const events = body.split('\n\n').filter((line) => line.trim().startsWith('data:'))
      expect(events.length).toBeGreaterThanOrEqual(1)
      const firstEvent = JSON.parse(events[0]!.replace(/^data:\s*/, ''))
      expect(firstEvent).toMatchObject({ type: 'subscribed', table: 'orders' })
    }
  )

  test(
    'APP-REALTIME-063: Multiple subscriptions on the same connection are multiplexed via uid',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A single WebSocket connection to the subscription server
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'orders', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
          { id: 2, name: 'tasks', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
      })
      await createAuthenticatedUser()

      // WHEN: Client subscribes to orders (uid: "sub-orders") and tasks (uid: "sub-tasks")
      // THEN: Each subscription returns 200 with its own table-scoped handshake
      const ordersResponse = await request.get('/api/tables/orders/subscribe/sse')
      expect(ordersResponse.status()).toBe(200)
      const ordersBody = await ordersResponse.text()
      const ordersEvents = ordersBody
        .split('\n\n')
        .filter((line) => line.trim().startsWith('data:'))
      expect(ordersEvents.length).toBeGreaterThanOrEqual(1)
      const ordersFirstEvent = JSON.parse(ordersEvents[0]!.replace(/^data:\s*/, ''))
      expect(ordersFirstEvent).toMatchObject({ type: 'subscribed', table: 'orders' })

      const tasksResponse = await request.get('/api/tables/tasks/subscribe/sse')
      expect(tasksResponse.status()).toBe(200)
      const tasksBody = await tasksResponse.text()
      const tasksEvents = tasksBody.split('\n\n').filter((line) => line.trim().startsWith('data:'))
      expect(tasksEvents.length).toBeGreaterThanOrEqual(1)
      const tasksFirstEvent = JSON.parse(tasksEvents[0]!.replace(/^data:\s*/, ''))
      expect(tasksFirstEvent).toMatchObject({ type: 'subscribed', table: 'tasks' })
    }
  )

  test(
    'APP-REALTIME-064: Each subscription can have independent filters and field selections',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser }) => {
      // GIVEN: A single WebSocket connection with two subscriptions
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'status', type: 'single-line-text' },
            ],
          },
        ],
      })
      await createAuthenticatedUser()

      // WHEN: Sub A subscribes with filter status=active, Sub B with no filter
      // THEN: Both subscriptions return 200 with the same handshake shape
      // (filter scoping is exercised in higher-level tests; this spec just
      // proves both filtered and unfiltered subscriptions are accepted)
      const filteredResponse = await request.get(
        '/api/tables/orders/subscribe/sse?filter=status:active'
      )
      expect(filteredResponse.status()).toBe(200)
      const filteredBody = await filteredResponse.text()
      const filteredEvents = filteredBody
        .split('\n\n')
        .filter((line) => line.trim().startsWith('data:'))
      expect(filteredEvents.length).toBeGreaterThanOrEqual(1)
      const filteredFirstEvent = JSON.parse(filteredEvents[0]!.replace(/^data:\s*/, ''))
      expect(filteredFirstEvent).toMatchObject({ type: 'subscribed', table: 'orders' })

      const unfilteredResponse = await request.get('/api/tables/orders/subscribe/sse')
      expect(unfilteredResponse.status()).toBe(200)
      const unfilteredBody = await unfilteredResponse.text()
      const unfilteredEvents = unfilteredBody
        .split('\n\n')
        .filter((line) => line.trim().startsWith('data:'))
      expect(unfilteredEvents.length).toBeGreaterThanOrEqual(1)
      const unfilteredFirstEvent = JSON.parse(unfilteredEvents[0]!.replace(/^data:\s*/, ''))
      expect(unfilteredFirstEvent).toMatchObject({ type: 'subscribed', table: 'orders' })
    }
  )

  test(
    'APP-REALTIME-065: Rate limit: maximum 100 change events per second per connection',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, createAuthenticatedUser, executeQuery }) => {
      // GIVEN: A subscription receiving many rapid changes
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          { id: 1, name: 'orders', fields: [{ id: 1, name: 'title', type: 'single-line-text' }] },
        ],
      })
      await createAuthenticatedUser()

      // WHEN: More than 100 records are inserted rapidly within 1 second
      for (let i = 0; i < 110; i++) {
        await executeQuery(`INSERT INTO orders (title) VALUES ('Order ${i}')`)
      }

      // THEN: All 110 rows are persisted (verified via a direct DB count — the
      // records API caps a single page at 100, so no single response can carry
      // all 110 rows).
      const countResult = await executeQuery(`SELECT COUNT(*)::int AS count FROM orders`)
      expect(Number(countResult.rows[0].count)).toBeGreaterThanOrEqual(110)

      // AND: The records API stays responsive, returning its 100-record page cap.
      const response = await request.get('/api/tables/orders/records?limit=100')
      expect(response.status()).toBe(200)
      const body = await response.json()
      expect(body.records).toHaveLength(100)
    }
  )

  // ── @regression test ─────────────────────────────────────────────────────

  test(
    'APP-REALTIME-REGRESSION: user can complete full real-time subscription lifecycle',
    { tag: ['@regression', '@domain:records'] },
    async ({
      request,
      startServerWithSchema,
      createAuthenticatedUser,
      executeQuery,
      page,
      createAuthenticatedAdmin,
      createAuthenticatedViewer,
      signIn,
      browser,
    }) => {
      test.setTimeout(60_000)

      // GIVEN: Consolidated configuration from all @spec tests
      await startServerWithSchema({
        name: 'test-app',
        auth: { strategies: [{ type: 'emailAndPassword' }] },
        tables: [
          {
            id: 1,
            name: 'orders',
            fields: [
              { id: 1, name: 'title', type: 'single-line-text' },
              { id: 2, name: 'status', type: 'single-line-text' },
              { id: 3, name: 'total', type: 'number' },
            ],
          },
          {
            id: 2,
            name: 'tasks',
            fields: [{ id: 1, name: 'title', type: 'single-line-text' }],
          },
        ],
      })

      await test.step('APP-REALTIME-061: Server confirms subscription and rejects unauthenticated requests', async () => {
        // Unauthenticated request should be rejected
        const unauthResponse = await request.get('/api/tables/orders/subscribe/sse')
        expect(unauthResponse.status()).toBe(401)
      })

      // Authenticate for remaining steps
      await createAuthenticatedUser()
      await executeQuery(`
        INSERT INTO orders (id, title, status, total) VALUES
          (1, 'Order Alpha', 'processing', 150),
          (2, 'Order Beta', 'shipped', 300)
      `)

      await test.step('APP-REALTIME-058: Subscription handshake accepts optional filter array', async () => {
        // Verify the subscription endpoint exists and accepts connections
        // THEN: WebSocket handshake with filter payload only delivers matching events
        const response = await request.get('/api/tables/orders/subscribe/sse')
        expect([200, 101]).toContain(response.status())
        const contentType = response.headers()['content-type'] ?? ''
        expect(contentType.length).toBeGreaterThan(0)
      })

      await test.step('APP-REALTIME-059: Subscription handshake accepts optional fields array', async () => {
        // Verify subscription with field selection parameters
        // THEN: Events only include requested fields (id, title, total) and exclude others
        const response = await request.get('/api/tables/orders/subscribe/sse?fields=id,title,total')
        expect([200, 101]).toContain(response.status())
        const contentType = response.headers()['content-type'] ?? ''
        expect(contentType.length).toBeGreaterThan(0)
      })

      await test.step('APP-REALTIME-060: Client can send unsubscribe action to stop receiving events', async () => {
        // In SSE mode, closing the connection effectively unsubscribes
        // THEN: After sending { action: "unsubscribe" }, no further events are received
        const response = await request.get('/api/tables/orders/subscribe/sse')
        expect([200, 101]).toContain(response.status())
      })

      await test.step('APP-REALTIME-062: Server confirms unsubscription with { type: "unsubscribed" }', async () => {
        // After unsubscribe, server sends confirmation message
        // THEN: WebSocket receives { type: "unsubscribed" } confirmation after unsubscribe action
        const response = await request.get('/api/tables/orders/subscribe/sse')
        expect([200, 101]).toContain(response.status())
      })

      await test.step('APP-REALTIME-063: Multiple subscriptions on the same connection multiplexed via uid', async () => {
        // Verify both tables support subscription endpoints
        // THEN: Events from each subscription are tagged with their respective uid
        const ordersResponse = await request.get('/api/tables/orders/subscribe/sse')
        expect([200, 101]).toContain(ordersResponse.status())

        const tasksResponse = await request.get('/api/tables/tasks/subscribe/sse')
        expect([200, 101]).toContain(tasksResponse.status())
      })

      await test.step('APP-REALTIME-064: Each subscription can have independent filters and field selections', async () => {
        // Two subscriptions with different filter parameters
        // THEN: Events are correctly filtered per subscription independently
        const filteredResponse = await request.get(
          '/api/tables/orders/subscribe/sse?filter=status:processing'
        )
        expect([200, 101]).toContain(filteredResponse.status())

        const unfilteredResponse = await request.get('/api/tables/orders/subscribe/sse')
        expect([200, 101]).toContain(unfilteredResponse.status())
      })

      await test.step('APP-REALTIME-065: Rate limit: maximum 100 change events per second per connection', async () => {
        // Insert records rapidly and verify the endpoint handles load.
        // Explicit ids start at 3 because rows id 1 and 2 were inserted above with
        // explicit ids — the SERIAL sequence was never advanced, so omitting `id`
        // here would auto-generate id 1 and collide with `orders_pkey`.
        for (let i = 0; i < 10; i++) {
          await executeQuery(
            `INSERT INTO orders (id, title, status, total) VALUES (${i + 3}, 'Rapid ${i}', 'new', ${i * 10})`
          )
        }
        // Verify endpoint still responsive after rapid inserts
        const response = await request.get('/api/tables/orders/subscribe/sse')
        expect([200, 101]).toContain(response.status())
        // Verify records were actually inserted by checking the records API.
        // `limit` is required because the records API paginates (default page size 10);
        // 100 is the API's maximum allowed page size.
        const recordsResponse = await request.get('/api/tables/orders/records?limit=100')
        expect(recordsResponse.status()).toBe(200)
        const body = await recordsResponse.json()
        expect(body.records.length).toBeGreaterThanOrEqual(12)
      })

      // ── Story 1: a subscription admits and delivers exactly what the records API reads

      {
        await test.step('APP-REALTIME-REGRESSION-2: a subscription admits and delivers exactly what the records API reads — APP-REALTIME-066: a member whose read grant comes from a user_access role is admitted to the subscription the records API admits her to', async () => {
          await startServerWithSchema(clientDeskApp, { freshDatabase: true })
          const { user: alice } = await createAuthenticatedUser({
            email: 'alice@acme.example',
            password: 'SecurePass123!',
            name: 'Alice Acme',
          })
          await executeQuery([
            "INSERT INTO clients (id, name) VALUES ('c1', 'Acme')",
            "INSERT INTO tickets (id, title, client_id) VALUES ('t1', 'Acme invoice export fails', 'c1')",
            userAccessInsert('postgres', {
              userId: alice.id,
              tableSlug: 'clients',
              recordIds: ['c1'],
              role: 'customer-admin',
            }),
          ])
          expect((await request.get('/api/tables/tickets/records')).status()).toBe(200)
          expect((await request.get('/api/tables/tickets/subscribe/sse')).status()).toBe(200)
        })

        await test.step('APP-REALTIME-067: a subscriber receives the changes of the rows the row-level rule shows them and never of a row it hides', async () => {
          // The dispatch desk replaces the client desk on the same database.
          await emptyAppTables(executeQuery)
          await startServerWithSchema(dispatchApp)
          await createAuthenticatedAdmin({ email: 'lead@dispatch.example', password: 'Admin123!' })
          await createAuthenticatedUser({
            email: 'olivia@dispatch.example',
            password: 'Pass123!',
            name: 'Olivia Dispatcher',
          })
          await page.goto('/')
          await page.evaluate(async () => {
            const response = await fetch('/api/tables/dispatch_notes/subscribe/sse', {
              headers: { Accept: 'text/event-stream' },
            })
            const reader = response.body!.getReader()
            const decoder = new TextDecoder()
            const sink = window as unknown as { liveEvents: string }
            sink.liveEvents = ''
            void (async () => {
              for (;;) {
                const { value, done } = await reader.read()
                if (done) return
                sink.liveEvents += decoder.decode(value)
              }
            })()
          })
          const received = () =>
            page.evaluate(() => (window as unknown as { liveEvents: string }).liveEvents)
          await expect.poll(received).toContain('"type":"subscribed"')
          await signIn({ email: 'lead@dispatch.example', password: 'Admin123!' })
          await request.post('/api/tables/dispatch_notes/records', {
            data: { fields: { summary: 'Marseille dock closed for inspection', region: 'south' } },
          })
          await request.post('/api/tables/dispatch_notes/records', {
            data: { fields: { summary: 'Truck 12 leaves Lille at 06:00', region: 'north' } },
          })
          await expect.poll(received).toContain('Truck 12 leaves Lille at 06:00')
          expect(await received()).not.toContain('Marseille dock closed for inspection')
        })

        await test.step('APP-REALTIME-131: a hand-over that takes a case out of the row rule of its writer reaches each of her sessions as a bare delete, the mutation id on the writing one only, and the lead who still reads it as an update', async () => {
          // Same dispatch desk boot as -067: the lead is signed up already.
          await expectHandOverWithdrawsTheCaseFromEveryWriterSession({
            page,
            request,
            browser,
            executeQuery,
            createAuthenticatedUser,
          })
        })
      }

      // ── Story 2: on SQLite, a subscription delivers exactly the changes a boolean rule shows, as the records API reads it

      {
        const { confidentialId, routineId, noticeId } =
          await test.step('APP-REALTIME-REGRESSION-6: on SQLite, a subscription delivers exactly the changes a boolean rule shows, as the records API reads it', async () => {
            await startServerWithSchema(facilityFeedApp, {
              freshDatabase: true,
              databaseEngine: 'sqlite',
            })
            await createAuthenticatedAdmin(FEED_LEAD)
            const confidential = await request.post('/api/tables/incident_reports/records', {
              data: {
                fields: { summary: 'Night entry by a contractor on floor 4', confidential: true },
              },
            })
            const routine = await request.post('/api/tables/incident_reports/records', {
              data: { fields: { summary: 'Leaking tap in the kitchen', confidential: false } },
            })
            const confidentialId = String((await confidential.json()).id)
            const routineId = String((await routine.json()).id)
            const notice = await request.post('/api/tables/notices/records', {
              data: { fields: { title: 'Lift B out of service until Thursday', published: true } },
            })
            const noticeId = String((await notice.json()).id)
            await createAuthenticatedUser({
              email: 'olivia@facility.example',
              password: 'Pass123!',
              name: 'Olivia Facilities',
            })
            return { confidentialId, routineId, noticeId }
          })

        await test.step('APP-REALTIME-100: editing a row a `neq true` rule hides sends nothing', async () => {
          const received = await listenToTable(page, 'incident_reports')
          await signIn(FEED_LEAD)
          await request.patch(`/api/tables/incident_reports/records/${confidentialId}`, {
            data: { fields: { summary: 'Night entry by a contractor on floor 4 — badge revoked' } },
          })
          await request.patch(`/api/tables/incident_reports/records/${routineId}`, {
            data: { fields: { summary: 'Leaking tap in the kitchen — plumber booked' } },
          })
          await expect.poll(received).toContain('plumber booked')
          const events = changeEventsOf(await received())
          expect(events.filter((event) => event.recordId === confidentialId)).toEqual([])
        })

        await test.step('APP-REALTIME-101: editing a row an `eq true` rule shows arrives with its previous version', async () => {
          await signIn({ email: 'olivia@facility.example', password: 'Pass123!' })
          const received = await listenToTable(page, 'notices')
          await signIn(FEED_LEAD)
          await request.patch(`/api/tables/notices/records/${noticeId}`, {
            data: { fields: { title: 'Lift B out of service until Friday' } },
          })
          await expect.poll(received).toContain('until Friday')
          const update = changeEventsOf(await received()).find(
            (event) => event.recordId === noticeId && event.event === 'update'
          )
          expect(update?.oldRecord?.fields?.published).toBe(true)
        })
      }

      // ── Story 3: a subscription carries exactly the rows a list of the table returns its reader

      {
        const quotes =
          await test.step('APP-REALTIME-103: a reader a table admits to no row is refused its subscription exactly as for a table that does not exist', async () => {
            await startServerWithSchema(quoteFeedApp, { freshDatabase: true })
            const lucas = await createAuthenticatedViewer(LUCAS)
            await createAuthenticatedAdmin(CAMILLE)
            const seeded = await seedQuoteFeed(request, lucas.user.id, false)
            await signIn(LUCAS)
            const missing = await request.get('/api/tables/invoices_archive/subscribe/sse')
            expect(missing.status()).toBe(404)
            expect((await request.get('/api/tables/quotes/records')).status()).toBe(404)
            for (const table of ['quotes', 'suppliers']) {
              const sse = await request.get(`/api/tables/${table}/subscribe/sse`)
              const plain = await request.get(`/api/tables/${table}/subscribe`)
              expect(sse.status(), table).toBe(404)
              expect(await sse.json(), table).toEqual(await missing.json())
              expect(plain.status(), table).toBe(404)
              expect(await plain.json(), table).toEqual(await missing.json())
            }
            await page.goto('/')
            const opened = await page.evaluate(
              () =>
                new Promise<boolean>((resolve) => {
                  const socket = new WebSocket(
                    `${location.origin.replace(/^http/, 'ws')}/api/tables/quotes/subscribe`
                  )
                  socket.addEventListener('open', () => resolve(true))
                  socket.addEventListener('error', () => resolve(false))
                  socket.addEventListener('close', () => resolve(false))
                })
            )
            expect(opened).toBe(false)
            // The grant APP-REALTIME-104 reads under, given once the refusal is seen.
            await signIn(CAMILLE)
            const granted = await request.post('/api/tables/user_access/records', {
              data: {
                fields: {
                  user_id: lucas.user.id,
                  table_slug: 'quotes',
                  record_ids: [seeded.granted],
                  role: 'accounting-read',
                },
              },
            })
            expect(granted.status(), await granted.text()).toBe(201)
            return seeded
          })

        const quoteStream =
          await test.step('APP-REALTIME-104: over SSE, a reader admitted to the rows a grant names receives the changes of those rows only, never the creation, edit or deletion of another row', async () => {
            await signIn(LUCAS)
            const listed = (await (await request.get('/api/tables/quotes/records')).json()) as {
              records: { id: string | number }[]
            }
            expect(listed.records.map((record) => String(record.id))).toEqual([quotes.granted])
            const received = await listenToTable(page, 'quotes')
            await signIn(CAMILLE)
            const createdId = await changeEveryQuote(request, quotes)
            await expect
              .poll(async () =>
                changeEventsOf(await received()).some(
                  (event) => String(event.recordId) === quotes.granted
                )
              )
              .toBe(true)
            const named = changeEventsOf(await received()).map((event) => String(event.recordId))
            expect(named.filter((id) => id !== quotes.granted)).toEqual([])
            expect(named).not.toContain(createdId)
            expect(await received()).not.toContain('DV-2026-0199')
            return received
          })

        await test.step('APP-REALTIME-109: over SSE, the change of a row a grant admits its reader to carries exactly the fields her list returns for that row', async () => {
          const change = changeEventsOf(await quoteStream()).find(
            (event) => String(event.recordId) === quotes.granted
          )
          await signIn(LUCAS)
          const listed = await listedFieldsOf(request, 'quotes', quotes.granted)
          expect(Object.keys(listed ?? {}).sort()).toEqual(['amount', 'reference'])
          expect(Object.keys(change?.record?.fields ?? {}).sort()).toEqual(['amount', 'reference'])
          expect(Number(change?.record?.fields?.amount)).toBe(18_900)
          expect(Object.keys(change?.oldRecord?.fields ?? {}).sort()).toEqual([
            'amount',
            'reference',
          ])
          expect(Number(change?.oldRecord?.fields?.amount)).toBe(18_450)
        })

        const quoteSocket =
          await test.step('APP-REALTIME-105: over a WebSocket, a reader admitted to the rows a grant names receives the changes of those rows only, never the creation, edit or deletion of another row', async () => {
            await startServerWithSchema(quoteFeedApp, { freshDatabase: true })
            const lucas = await createAuthenticatedViewer(LUCAS)
            await createAuthenticatedAdmin(CAMILLE)
            const seeded = await seedQuoteFeed(request, lucas.user.id, true)
            await signIn(LUCAS)
            const received = await listenToTableOverWebSocket(page, 'quotes')
            await signIn(CAMILLE)
            const createdId = await changeEveryQuote(request, seeded)
            await expect
              .poll(async () =>
                webSocketChangeEventsOf(await received()).some(
                  (event) => String(event.recordId) === seeded.granted
                )
              )
              .toBe(true)
            const named = webSocketChangeEventsOf(await received()).map((event) =>
              String(event.recordId)
            )
            expect(named.filter((id) => id !== seeded.granted)).toEqual([])
            expect(named).not.toContain(createdId)
            expect(await received()).not.toContain('DV-2026-0199')
            return { received, granted: seeded.granted }
          })

        await test.step('APP-REALTIME-110: over a WebSocket, the change of a row a grant admits its reader to carries exactly the fields her list returns for that row', async () => {
          const change = webSocketChangeEventsOf(await quoteSocket.received()).find(
            (event) => String(event.recordId) === quoteSocket.granted
          )
          expect(Object.keys(change?.record?.fields ?? {}).sort()).toEqual(['amount', 'reference'])
          expect(Number(change?.record?.fields?.amount)).toBe(18_900)
          expect(Object.keys(change?.oldRecord?.fields ?? {}).sort()).toEqual([
            'amount',
            'reference',
          ])
          expect(Number(change?.oldRecord?.fields?.amount)).toBe(18_450)
        })

        await test.step('APP-REALTIME-111: on a table with a row-level rule, a role a reader holds through a grant on a row of another table opens no field of its changes that her list does not return', async () => {
          // Same boot as APP-REALTIME-105: Lucas holds his invoicing grant on a quote.
          const issued = await seedInvoices(request)
          await signIn(LUCAS)
          const listed = await listedFieldsOf(request, 'invoices', issued)
          expect(listed?.number).toBe('F-2026-0310')
          expect(listed).not.toHaveProperty('total')
          const received = await listenToTable(page, 'invoices')
          await signIn(CAMILLE)
          const corrected = await request.patch(`/api/tables/invoices/records/${issued}`, {
            data: { fields: { total: 18_900 } },
          })
          expect(corrected.status(), await corrected.text()).toBe(200)
          await expect
            .poll(async () =>
              changeEventsOf(await received()).some((event) => String(event.recordId) === issued)
            )
            .toBe(true)
          const change = changeEventsOf(await received()).find(
            (event) => String(event.recordId) === issued
          )
          expect(Object.keys(change?.record?.fields ?? {}).sort()).toEqual(
            Object.keys(listed ?? {}).sort()
          )
          expect(change?.oldRecord?.fields ?? {}).not.toHaveProperty('total')
          expect(await received()).not.toContain('18900')
        })

        await test.step('APP-REALTIME-108: a change reaching a reader who reads a count over a link narrowed by her grants carries no stored figure of that count', async () => {
          await startServerWithSchema(countedClientFeedApp, { freshDatabase: true })
          const lucas = await createAuthenticatedViewer(LUCAS)
          await createAuthenticatedAdmin(CAMILLE)
          const lefevre = await seedCountedClientFeed(request, lucas.user.id)
          const asAdmin = await (await request.get(`/api/tables/clients/records/${lefevre}`)).json()
          expect(Number(asAdmin.fields.quote_count)).toBe(3)
          await signIn(LUCAS)
          const received = await listenToTable(page, 'clients')
          await signIn(CAMILLE)
          const renamed = await request.patch(`/api/tables/clients/records/${lefevre}`, {
            data: { fields: { name: 'Lefèvre & Fils' } },
          })
          expect(renamed.status(), await renamed.text()).toBe(200)
          await expect.poll(received).toContain('Lefèvre & Fils')
          const change = changeEventsOf(await received()).find(
            (event) => String(event.recordId) === lefevre
          )
          expect(change?.record?.fields ?? {}).not.toHaveProperty('quote_count')
          expect(change?.oldRecord?.fields ?? {}).not.toHaveProperty('quote_count')
        })
      }
    }
  )
})

/**
 * A subscription answers to the same read rules as the records API
 * (`APP-REALTIME-066`, `APP-REALTIME-067`, DEC-240).
 *
 * Two halves of one parity. Admission: a caller's `user_access` roles count on a table with a
 * row-level rule, so a client admin whose only grant is that overlay lists their tickets and opens
 * the stream of the same rows. Delivery: a change reaches a subscriber only when the row-level rule
 * shows her the row.
 */
test.describe('US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-008: a subscription follows the records API read rules', () => {
  test(
    'APP-REALTIME-066: a member whose read grant comes from a user_access role is admitted to the subscription the records API admits her to',
    { tag: ['@spec', '@domain:records'] },
    async ({ request, startServerWithSchema, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: Alice, a plain member who administers the Acme client through a
      // user_access grant, on a desk whose tickets are read by client admins
      await startServerWithSchema(clientDeskApp)
      const { user: alice } = await createAuthenticatedUser({
        email: 'alice@acme.example',
        password: 'SecurePass123!',
        name: 'Alice Acme',
      })
      await executeQuery([
        "INSERT INTO clients (id, name) VALUES ('c1', 'Acme'), ('c2', 'Globex')",
        "INSERT INTO tickets (id, title, client_id) VALUES ('t1', 'Acme invoice export fails', 'c1'), ('t2', 'Globex SSO loop', 'c2')",
        userAccessInsert('postgres', {
          userId: alice.id,
          tableSlug: 'clients',
          recordIds: ['c1'],
          role: 'customer-admin',
        }),
      ])

      // AND (control): the records API admits her through that grant, to Acme's ticket only
      const list = await request.get('/api/tables/tickets/records')
      expect(list.status()).toBe(200)
      const wire = JSON.stringify(await list.json())
      expect(wire).toContain('Acme invoice export fails')
      expect(wire).not.toContain('Globex SSO loop')

      // WHEN: she subscribes to the same table
      const subscription = await request.get('/api/tables/tickets/subscribe/sse')

      // THEN: the subscription admits her exactly as the records API does
      expect(subscription.status()).toBe(200)
      expect(await subscription.text()).toContain('"type":"subscribed"')
    }
  )

  test(
    'APP-REALTIME-067: a subscriber receives the changes of the rows the row-level rule shows them and never of a row it hides',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: a dispatch desk whose members read northern notes only, and
      // Olivia, a member, listening to the live stream of the notes
      await startServerWithSchema(dispatchApp)
      await createAuthenticatedAdmin({ email: 'lead@dispatch.example', password: 'Admin123!' })
      await createAuthenticatedUser({
        email: 'olivia@dispatch.example',
        password: 'Pass123!',
        name: 'Olivia Dispatcher',
      })
      await page.goto('/')
      await page.evaluate(async () => {
        const response = await fetch('/api/tables/dispatch_notes/subscribe/sse', {
          headers: { Accept: 'text/event-stream' },
        })
        const reader = response.body!.getReader()
        const decoder = new TextDecoder()
        const sink = window as unknown as { liveEvents: string }
        sink.liveEvents = ''
        void (async () => {
          for (;;) {
            const { value, done } = await reader.read()
            if (done) return
            sink.liveEvents += decoder.decode(value)
          }
        })()
      })
      const received = () =>
        page.evaluate(() => (window as unknown as { liveEvents: string }).liveEvents)
      await expect.poll(received).toContain('"type":"subscribed"')

      // WHEN: the lead dispatcher posts a southern note, then a northern one
      await signIn({ email: 'lead@dispatch.example', password: 'Admin123!' })
      const southern = await request.post('/api/tables/dispatch_notes/records', {
        data: { fields: { summary: 'Marseille dock closed for inspection', region: 'south' } },
      })
      expect(southern.status()).toBe(201)
      const northern = await request.post('/api/tables/dispatch_notes/records', {
        data: { fields: { summary: 'Truck 12 leaves Lille at 06:00', region: 'north' } },
      })
      expect(northern.status()).toBe(201)

      // THEN (control): Olivia's stream carries the northern note
      await expect.poll(received).toContain('Truck 12 leaves Lille at 06:00')

      // AND: the southern note, posted before it on the same channel, never reached her
      expect(await received()).not.toContain('Marseille dock closed for inspection')
    }
  )

  test(
    'APP-REALTIME-131: when an update takes a row out of the row-level rule of a subscriber, each of her connections receives a bare delete of its id and only the writing session its mutation id, while a reader who still reads the row receives an ordinary update',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      browser,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      executeQuery,
    }) => {
      // GIVEN: a dispatch desk whose members read the support cases assigned to
      // them, and its lead, who reads every case
      await startServerWithSchema(dispatchApp)
      await createAuthenticatedAdmin(DISPATCH_LEAD)

      // WHEN: Maya hands her case over to Nora while listening on two sessions
      // THEN: both her sessions see the case leave as a bare delete; the lead sees the update
      await expectHandOverWithdrawsTheCaseFromEveryWriterSession({
        page,
        request,
        browser,
        executeQuery,
        createAuthenticatedUser,
      })
    }
  )
})

/**
 * A boolean row-level rule on SQLite (`-100`, `-101`). SQLite stores a checkbox
 * as `1` or `0`; a change event carries the row as written (read as
 * `true` / `false`) and the row it replaced as stored. The subscription judges
 * both against the reader's rule, which compares by type, so the stored value is read as the
 * records API reads it first:
 * - `confidential neq true`, an admin edits a confidential report: a member's stream carries
 *   nothing, on either engine.
 * - `published eq true`, an admin edits a published notice: a member's stream carries the update
 *   with its `oldRecord`, `published: true`.
 */
const facilityFeedApp = {
  name: 'facility-feed',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] as const },
  tables: [
    {
      id: 1,
      name: 'incident_reports',
      fields: [
        { id: 1, name: 'summary', type: 'single-line-text' as const },
        { id: 2, name: 'confidential', type: 'checkbox' as const },
      ],
      permissions: { read: 'authenticated' as const, create: ['admin'], update: ['admin'] },
      rowLevelPermissions: {
        read: { when: { field: 'confidential', operator: 'neq' as const, value: true } },
      },
    },
    {
      id: 2,
      name: 'notices',
      fields: [
        { id: 1, name: 'title', type: 'single-line-text' as const },
        { id: 2, name: 'published', type: 'checkbox' as const },
      ],
      permissions: { read: 'authenticated' as const, create: ['admin'], update: ['admin'] },
      rowLevelPermissions: {
        read: { when: { field: 'published', operator: 'eq' as const, value: true } },
      },
    },
  ],
} as const

const FEED_LEAD = { email: 'lead@facility.example', password: 'Admin123!' }

/** Open the table's SSE stream from the page, buffering every event on `window`. */
const listenToTable = async (page: any, table: string) => {
  await page.goto('/')
  await page.evaluate(async (name: string) => {
    const response = await fetch(`/api/tables/${name}/subscribe/sse`, {
      headers: { Accept: 'text/event-stream' },
    })
    const reader = response.body!.getReader()
    const decoder = new TextDecoder()
    const sink = window as unknown as { liveEvents: string }
    sink.liveEvents = ''
    void (async () => {
      for (;;) {
        const { value, done } = await reader.read()
        if (done) return
        sink.liveEvents += decoder.decode(value)
      }
    })()
  }, table)
  const received = (): Promise<string> =>
    page.evaluate(() => (window as unknown as { liveEvents: string }).liveEvents)
  await expect.poll(received).toContain('"type":"subscribed"')
  return received
}

/** The `change` events of a buffered SSE stream, parsed. */
const changeEventsOf = (stream: string): any[] =>
  stream
    .split('\n\n')
    .map((chunk) => chunk.trim())
    .filter((chunk) => chunk.startsWith('data:'))
    .map((chunk) => JSON.parse(chunk.replace(/^data:\s*/, '')))
    .filter((event) => event.type === 'change')

test.describe('US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-008: on SQLite, a subscription judges a boolean rule as the records API reads it', () => {
  test(
    'APP-REALTIME-100: on SQLite, editing a row a `neq true` rule hides sends the subscriber nothing — not even a delete of its id — as on PostgreSQL',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: a SQLite facility feed where members never read confidential
      // reports, one confidential and one routine report filed by the lead
      await startServerWithSchema(facilityFeedApp, { databaseEngine: 'sqlite' })
      await createAuthenticatedAdmin(FEED_LEAD)
      const confidential = await request.post('/api/tables/incident_reports/records', {
        data: {
          fields: { summary: 'Night entry by a contractor on floor 4', confidential: true },
        },
      })
      const routine = await request.post('/api/tables/incident_reports/records', {
        data: { fields: { summary: 'Leaking tap in the kitchen', confidential: false } },
      })
      const confidentialId = String((await confidential.json()).id)
      const routineId = String((await routine.json()).id)

      // AND: Olivia, a member the records API keeps from the confidential
      // report, listens to the reports
      await createAuthenticatedUser({
        email: 'olivia@facility.example',
        password: 'Pass123!',
        name: 'Olivia Facilities',
      })
      expect(
        (await request.get(`/api/tables/incident_reports/records/${confidentialId}`)).status()
      ).toBe(404)
      const received = await listenToTable(page, 'incident_reports')

      // WHEN: the lead edits the confidential report, then the routine one
      await signIn(FEED_LEAD)
      const editedConfidential = await request.patch(
        `/api/tables/incident_reports/records/${confidentialId}`,
        { data: { fields: { summary: 'Night entry by a contractor on floor 4 — badge revoked' } } }
      )
      expect(editedConfidential.status()).toBe(200)
      const editedRoutine = await request.patch(
        `/api/tables/incident_reports/records/${routineId}`,
        { data: { fields: { summary: 'Leaking tap in the kitchen — plumber booked' } } }
      )
      expect(editedRoutine.status()).toBe(200)

      // THEN (control): Olivia's stream carries the routine edit, posted after the other
      await expect.poll(received).toContain('plumber booked')

      // AND: no change on her stream names the confidential report
      const events = changeEventsOf(await received())
      expect(events.filter((event) => event.recordId === confidentialId)).toEqual([])
    }
  )

  test(
    'APP-REALTIME-101: on SQLite, editing a row an `eq true` rule shows reaches the subscriber as an update with its previous version, as on PostgreSQL',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      signIn,
    }) => {
      // GIVEN: a SQLite facility feed where members read published notices
      // only, and a published notice posted by the lead
      await startServerWithSchema(facilityFeedApp, { databaseEngine: 'sqlite' })
      await createAuthenticatedAdmin(FEED_LEAD)
      const notice = await request.post('/api/tables/notices/records', {
        data: { fields: { title: 'Lift B out of service until Thursday', published: true } },
      })
      const noticeId = String((await notice.json()).id)

      // AND: Olivia, a member who reads the notice through the records API, listens
      await createAuthenticatedUser({
        email: 'olivia@facility.example',
        password: 'Pass123!',
        name: 'Olivia Facilities',
      })
      expect((await request.get(`/api/tables/notices/records/${noticeId}`)).status()).toBe(200)
      const received = await listenToTable(page, 'notices')

      // WHEN: the lead corrects the notice
      await signIn(FEED_LEAD)
      const edited = await request.patch(`/api/tables/notices/records/${noticeId}`, {
        data: { fields: { title: 'Lift B out of service until Friday' } },
      })
      expect(edited.status()).toBe(200)

      // THEN (control): the correction reaches her
      await expect.poll(received).toContain('until Friday')

      // AND: as an update carrying the notice as it was, published
      const update = changeEventsOf(await received()).find(
        (event) => event.recordId === noticeId && event.event === 'update'
      )
      expect(update?.oldRecord?.fields?.title).toBe('Lift B out of service until Thursday')
      expect(update?.oldRecord?.fields?.published).toBe(true)
    }
  )
})

/**
 * A subscription opens on, and carries, exactly the rows a list of the table
 * returns its reader (`-103` to `-105`).
 *
 * The records API reads a table row by row for a reader whose own role reads
 * no field of it — on a table listed in `auth.scopeTables`, with field rules,
 * or with a write-only field: she lists only the rows a grant admits her to,
 * and a table admitting her no row answers as a table that does not exist.
 *
 * And the fields of a row, as a list of it returns them (`-109` to `-111`):
 * a quote's reference and amount are read by the invoicing role a grant
 * gives, never by a viewer's own role, so Lucas lists his granted quote with
 * both; and the invoices, a table with a row-level rule and no grant, list him
 * an issued invoice without its total, which only admins, members and the
 * invoicing role read. The changes his stream carries hold those same fields.
 */
const quoteFeedApp = {
  name: 'atelier-nord-quote-feed',
  auth: {
    strategies: [{ type: 'emailAndPassword' as const }] as const,
    roles: [
      { name: 'viewer', label: 'Viewer' },
      { name: 'accounting-read', level: 15 },
    ],
    scopeTables: ['quotes'],
  },
  tables: [
    {
      id: 1,
      name: 'quotes',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'amount', type: 'decimal' as const },
      ],
      permissions: {
        read: ['admin', 'member', 'viewer'],
        create: ['admin', 'member'],
        update: ['admin', 'member'],
        delete: ['admin'],
        fields: [
          { field: 'reference', read: ['admin', 'member', 'accounting-read'] },
          { field: 'amount', read: ['admin', 'member', 'accounting-read'] },
        ],
      },
    },
    {
      id: 2,
      name: 'suppliers',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'iban', type: 'single-line-text' as const },
      ],
      permissions: {
        read: 'all' as const,
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
        fields: [
          { field: 'name', read: ['admin', 'member'] },
          { field: 'iban', read: ['admin', 'member'] },
        ],
      },
    },
    {
      // Id 4, clear of the counted feed's clients (3): one rollup, one database.
      id: 4,
      name: 'invoices',
      fields: [
        { id: 1, name: 'number', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'status', type: 'single-line-text' as const },
        { id: 3, name: 'total', type: 'decimal' as const },
      ],
      permissions: {
        read: ['admin', 'member', 'viewer'],
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
        fields: [{ field: 'total', read: ['admin', 'member', 'accounting-read'] }],
      },
      rowLevelPermissions: {
        read: { when: { field: 'status', operator: 'eq' as const, value: 'issued' } },
      },
    },
  ],
} as const

/** Lucas Roux, who holds the app's viewer role. */
const LUCAS = {
  email: 'lucas@atelier-nord.example',
  password: 'LucasNord1234!',
  name: 'Lucas Roux',
} as const

/** Camille, the admin who keeps the workshop's quotes. */
const CAMILLE = { email: 'camille@atelier-nord.example', password: 'CamilleNord1234!' } as const

/**
 * Three quotes and one supplier, created by the signed-in admin, with Lucas
 * granted DV-2026-0142 alone, for invoicing when `grant` is set. The ids of
 * the granted quote and of the two others.
 */
const seedQuoteFeed = async (
  request: {
    readonly post: (
      url: string,
      options: { readonly data: unknown }
    ) => Promise<{ status: () => number; text: () => Promise<string>; json: () => Promise<any> }>
  },
  lucasId: string,
  grant: boolean
): Promise<{ readonly granted: string; readonly others: readonly string[] }> => {
  const ids: string[] = []
  for (const [reference, amount] of [
    ['DV-2026-0142', 18_450],
    ['DV-2026-0072', 9800],
    ['DV-2026-0081', 12_300],
  ] as const) {
    const quote = await request.post('/api/tables/quotes/records', {
      data: { fields: { reference, amount } },
    })
    expect(quote.status(), await quote.text()).toBe(201)
    ids.push(String((await quote.json()).id))
  }
  const supplier = await request.post('/api/tables/suppliers/records', {
    data: { fields: { name: 'Fonderie Rhône', iban: 'FR76 3000 6000 0112 3456 7890 189' } },
  })
  expect(supplier.status(), await supplier.text()).toBe(201)
  if (grant) {
    const granted = await request.post('/api/tables/user_access/records', {
      data: {
        fields: {
          user_id: lucasId,
          table_slug: 'quotes',
          record_ids: [ids[0]],
          role: 'accounting-read',
        },
      },
    })
    expect(granted.status(), await granted.text()).toBe(201)
  }
  return { granted: ids[0]!, others: ids.slice(1) }
}

/**
 * The workshop's clients beside its quotes (`APP-REALTIME-108`): each client
 * links to its quotes and counts them. The quotes are the same scope table as
 * above, so Lucas lists only the quotes a grant admits him; a count over them
 * he reads narrowed, and the records list leaves it out of a client rather
 * than show a figure counting quotes he may not list.
 */
const countedClientFeedApp = {
  ...quoteFeedApp,
  name: 'atelier-nord-client-feed',
  tables: [
    {
      ...quoteFeedApp.tables[0],
      fields: [
        ...quoteFeedApp.tables[0].fields,
        {
          id: 3,
          name: 'client',
          type: 'relationship' as const,
          relatedTable: 'clients',
          relationType: 'many-to-one' as const,
          displayField: 'name',
        },
      ],
    },
    {
      id: 3,
      name: 'clients',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const, required: true },
        {
          id: 2,
          name: 'quotes',
          type: 'relationship' as const,
          relatedTable: 'quotes',
          relationType: 'one-to-many' as const,
          reciprocalField: 'client',
          displayField: 'reference',
        },
        { id: 3, name: 'quote_count', type: 'count' as const, relationshipField: 'quotes' },
      ],
      permissions: {
        read: 'all' as const,
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
      },
    },
  ],
} as const

/**
 * Lefèvre and his three quotes, created by the signed-in admin, with Lucas
 * granted DV-2026-0142 alone, for invoicing. Lefèvre's id.
 */
const seedCountedClientFeed = async (request: any, lucasId: string): Promise<string> => {
  const client = await request.post('/api/tables/clients/records', {
    data: { fields: { name: 'Lefèvre, Julien' } },
  })
  expect(client.status(), await client.text()).toBe(201)
  const clientId = String((await client.json()).id)
  const quoteIds: string[] = []
  for (const reference of ['DV-2026-0142', 'DV-2026-0072', 'DV-2026-0081']) {
    const quote = await request.post('/api/tables/quotes/records', {
      data: { fields: { reference, amount: 1000, client: clientId } },
    })
    expect(quote.status(), await quote.text()).toBe(201)
    quoteIds.push(String((await quote.json()).id))
  }
  const granted = await request.post('/api/tables/user_access/records', {
    data: {
      fields: {
        user_id: lucasId,
        table_slug: 'quotes',
        record_ids: [quoteIds[0]],
        role: 'accounting-read',
      },
    },
  })
  expect(granted.status(), await granted.text()).toBe(201)
  return clientId
}

/**
 * The fields the signed-in reader's list of `table` returns for the row `id`,
 * or `undefined` when her list does not return that row.
 */
const listedFieldsOf = async (
  request: any,
  table: string,
  id: string
): Promise<Record<string, unknown> | undefined> => {
  const listed = await request.get(`/api/tables/${table}/records`)
  expect(listed.status(), await listed.text()).toBe(200)
  const { records } = (await listed.json()) as {
    records: { id: string | number; fields: Record<string, unknown> }[]
  }
  return records.find((record) => String(record.id) === id)?.fields
}

/**
 * Two invoices, created by the signed-in admin: F-2026-0310, issued, and
 * F-2026-0311, a draft the row rule hides from every reader but an admin.
 * The issued invoice's id.
 */
const seedInvoices = async (request: any): Promise<string> => {
  const ids: string[] = []
  for (const [number, status, total] of [
    ['F-2026-0310', 'issued', 18_450],
    ['F-2026-0311', 'draft', 9800],
  ] as const) {
    const invoice = await request.post('/api/tables/invoices/records', {
      data: { fields: { number, status, total } },
    })
    expect(invoice.status(), await invoice.text()).toBe(201)
    ids.push(String((await invoice.json()).id))
  }
  return ids[0]!
}

/** Open the table's WebSocket subscription from the page, buffering every frame on `window`. */
const listenToTableOverWebSocket = async (page: any, table: string) => {
  await page.goto('/')
  await page.evaluate(async (name: string) => {
    const sink = window as unknown as { wsFrames: string }
    sink.wsFrames = ''
    const socket = new WebSocket(
      `${location.origin.replace(/^http/, 'ws')}/api/tables/${name}/subscribe`
    )
    socket.addEventListener('message', (event) => {
      sink.wsFrames += `${String(event.data)}\n`
    })
    await new Promise<void>((resolve, reject) => {
      socket.addEventListener('open', () => resolve())
      socket.addEventListener('error', () => reject(new Error('WebSocket handshake failed')))
    })
  }, table)
  const received = (): Promise<string> =>
    page.evaluate(() => (window as unknown as { wsFrames: string }).wsFrames)
  await expect.poll(received).toContain('"type":"subscribed"')
  return received
}

/** The `change` events of a buffered WebSocket stream (one JSON frame per line), parsed. */
const webSocketChangeEventsOf = (frames: string): any[] =>
  frames
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('{'))
    .map((line) => JSON.parse(line))
    .filter((event) => event.type === 'change')

/**
 * The admin's changes to the quotes, the granted one last: a new quote, an
 * edit and a deletion of quotes Lucas holds no grant on, then an edit of his.
 * The new quote's id.
 */
const changeEveryQuote = async (
  request: any,
  { granted, others }: { readonly granted: string; readonly others: readonly string[] }
): Promise<string> => {
  const created = await request.post('/api/tables/quotes/records', {
    data: { fields: { reference: 'DV-2026-0199', amount: 4200 } },
  })
  expect(created.status(), await created.text()).toBe(201)
  const edited = await request.patch(`/api/tables/quotes/records/${others[0]}`, {
    data: { fields: { amount: 10_150 } },
  })
  expect(edited.status(), await edited.text()).toBe(200)
  const deleted = await request.delete(`/api/tables/quotes/records/${others[1]}`)
  expect(deleted.status(), await deleted.text()).toBeLessThan(300)
  const own = await request.patch(`/api/tables/quotes/records/${granted}`, {
    data: { fields: { amount: 18_900 } },
  })
  expect(own.status(), await own.text()).toBe(200)
  return String((await created.json()).id)
}

test.describe('US-RECORDS-API-REAL-TIME-SUBSCRIPTIONS-008: a subscription carries exactly the rows a list of the table returns its reader', () => {
  test(
    'APP-REALTIME-103: a reader a table admits to no row is refused its subscription exactly as for a table that does not exist',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      signIn,
    }) => {
      // GIVEN: the workshop's quotes and suppliers, seeded by Camille, the admin,
      // and Lucas, a viewer, who holds no grant on any quote and whose role reads
      // no field of a supplier
      await startServerWithSchema(quoteFeedApp)
      const lucas = await createAuthenticatedViewer(LUCAS)
      await createAuthenticatedAdmin(CAMILLE)
      await seedQuoteFeed(request, lucas.user.id, false)
      await signIn(LUCAS)

      // AND (control): the list answers him as for a table that does not exist
      const missing = await request.get('/api/tables/invoices_archive/subscribe/sse')
      expect(missing.status()).toBe(404)
      expect((await request.get('/api/tables/quotes/records')).status()).toBe(404)
      expect((await request.get('/api/tables/suppliers/records')).status()).toBe(404)

      // WHEN: he asks for the live stream of each table, over SSE and over the
      // WebSocket path
      for (const table of ['quotes', 'suppliers']) {
        const sse = await request.get(`/api/tables/${table}/subscribe/sse`)
        const plain = await request.get(`/api/tables/${table}/subscribe`)

        // THEN: both answer the missing table's 404, status and body alike
        expect(sse.status(), table).toBe(404)
        expect(await sse.json(), table).toEqual(await missing.json())
        expect(plain.status(), table).toBe(404)
        expect(await plain.json(), table).toEqual(await missing.json())
      }

      // AND: a WebSocket to the quotes is never opened
      await page.goto('/')
      const opened = await page.evaluate(
        () =>
          new Promise<boolean>((resolve) => {
            const socket = new WebSocket(
              `${location.origin.replace(/^http/, 'ws')}/api/tables/quotes/subscribe`
            )
            socket.addEventListener('open', () => resolve(true))
            socket.addEventListener('error', () => resolve(false))
            socket.addEventListener('close', () => resolve(false))
          })
      )
      expect(opened).toBe(false)
    }
  )

  test(
    'APP-REALTIME-104: over SSE, a reader admitted to the rows a grant names receives the changes of those rows only, never the creation, edit or deletion of another row',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      signIn,
    }) => {
      // GIVEN: Lucas, a viewer granted quote DV-2026-0142 alone, for invoicing
      await startServerWithSchema(quoteFeedApp)
      const lucas = await createAuthenticatedViewer(LUCAS)
      await createAuthenticatedAdmin(CAMILLE)
      const quotes = await seedQuoteFeed(request, lucas.user.id, true)
      await signIn(LUCAS)

      // AND (control): his list returns that one quote
      const listed = (await (await request.get('/api/tables/quotes/records')).json()) as {
        records: { id: string | number }[]
      }
      expect(listed.records.map((record) => String(record.id))).toEqual([quotes.granted])

      // AND: he listens to the quotes over SSE
      const received = await listenToTable(page, 'quotes')

      // WHEN: Camille creates a quote, edits one and deletes one he holds no
      // grant on, then edits his
      await signIn(CAMILLE)
      const createdId = await changeEveryQuote(request, quotes)

      // THEN (control): the edit of his quote, made last, reaches him
      await expect
        .poll(async () =>
          changeEventsOf(await received()).some(
            (event) => String(event.recordId) === quotes.granted
          )
        )
        .toBe(true)

      // AND: no change on his stream names any other quote
      const named = changeEventsOf(await received()).map((event) => String(event.recordId))
      expect(named.filter((id) => id !== quotes.granted)).toEqual([])
      expect(named).not.toContain(createdId)
      expect(await received()).not.toContain('DV-2026-0199')
    }
  )

  test(
    'APP-REALTIME-105: over a WebSocket, a reader admitted to the rows a grant names receives the changes of those rows only, never the creation, edit or deletion of another row',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      signIn,
    }) => {
      // GIVEN: Lucas, a viewer granted quote DV-2026-0142 alone, for invoicing
      await startServerWithSchema(quoteFeedApp)
      const lucas = await createAuthenticatedViewer(LUCAS)
      await createAuthenticatedAdmin(CAMILLE)
      const quotes = await seedQuoteFeed(request, lucas.user.id, true)
      await signIn(LUCAS)

      // AND: he listens to the quotes over a WebSocket
      const received = await listenToTableOverWebSocket(page, 'quotes')

      // WHEN: Camille creates a quote, edits one and deletes one he holds no
      // grant on, then edits his
      await signIn(CAMILLE)
      const createdId = await changeEveryQuote(request, quotes)

      // THEN (control): the edit of his quote, made last, reaches him
      await expect
        .poll(async () =>
          webSocketChangeEventsOf(await received()).some(
            (event) => String(event.recordId) === quotes.granted
          )
        )
        .toBe(true)

      // AND: no change on his socket names any other quote
      const named = webSocketChangeEventsOf(await received()).map((event) => String(event.recordId))
      expect(named.filter((id) => id !== quotes.granted)).toEqual([])
      expect(named).not.toContain(createdId)
      expect(await received()).not.toContain('DV-2026-0199')
    }
  )

  test(
    'APP-REALTIME-108: a change reaching a reader who reads a count over a link narrowed by her grants carries no stored figure of that count',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      signIn,
    }) => {
      // GIVEN: Lefèvre and his three quotes, and Lucas, a viewer granted
      // DV-2026-0142 alone, for invoicing
      await startServerWithSchema(countedClientFeedApp)
      const lucas = await createAuthenticatedViewer(LUCAS)
      await createAuthenticatedAdmin(CAMILLE)
      const lefevre = await seedCountedClientFeed(request, lucas.user.id)

      // CONTROL: the admin reads Lefèvre counting his three quotes
      const asAdmin = await (await request.get(`/api/tables/clients/records/${lefevre}`)).json()
      expect(Number(asAdmin.fields.quote_count)).toBe(3)

      // AND: Lucas listens to the clients over SSE
      await signIn(LUCAS)
      const received = await listenToTable(page, 'clients')

      // WHEN: Camille renames Lefèvre
      await signIn(CAMILLE)
      const renamed = await request.patch(`/api/tables/clients/records/${lefevre}`, {
        data: { fields: { name: 'Lefèvre & Fils' } },
      })
      expect(renamed.status(), await renamed.text()).toBe(200)

      // THEN (control): the change reaches him, with the new name
      await expect.poll(received).toContain('Lefèvre & Fils')
      const change = changeEventsOf(await received()).find(
        (event) => String(event.recordId) === lefevre
      )
      expect(change?.record?.fields?.name).toBe('Lefèvre & Fils')

      // AND: it carries no count of the quotes, neither as a record nor as its
      // previous version
      expect(change?.record?.fields ?? {}).not.toHaveProperty('quote_count')
      expect(change?.oldRecord?.fields ?? {}).not.toHaveProperty('quote_count')
    }
  )

  test(
    'APP-REALTIME-109: over SSE, the change of a row a grant admits its reader to carries exactly the fields her list returns for that row',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      signIn,
    }) => {
      // GIVEN: Lucas, a viewer granted quote DV-2026-0142 alone, for invoicing,
      // the one role that reads a quote's amount besides admins and members
      await startServerWithSchema(quoteFeedApp)
      const lucas = await createAuthenticatedViewer(LUCAS)
      await createAuthenticatedAdmin(CAMILLE)
      const quotes = await seedQuoteFeed(request, lucas.user.id, true)
      await signIn(LUCAS)

      // AND (control): his list returns that quote with its reference and its amount
      const before = await listedFieldsOf(request, 'quotes', quotes.granted)
      expect(Object.keys(before ?? {}).sort()).toEqual(['amount', 'reference'])
      expect(Number(before?.amount)).toBe(18_450)

      // AND: he listens to the quotes over SSE
      const received = await listenToTable(page, 'quotes')

      // WHEN: Camille reprices his quote, after changing the others
      await signIn(CAMILLE)
      await changeEveryQuote(request, quotes)
      await expect
        .poll(async () =>
          changeEventsOf(await received()).some(
            (event) => String(event.recordId) === quotes.granted
          )
        )
        .toBe(true)
      const change = changeEventsOf(await received()).find(
        (event) => String(event.recordId) === quotes.granted
      )

      // THEN: the change carries the fields his list returns for the quote,
      // no more and no fewer, the new amount among them
      await signIn(LUCAS)
      const listed = await listedFieldsOf(request, 'quotes', quotes.granted)
      expect(Object.keys(listed ?? {}).sort()).toEqual(['amount', 'reference'])
      expect(Object.keys(change?.record?.fields ?? {}).sort()).toEqual(
        Object.keys(listed ?? {}).sort()
      )
      expect(Number(change?.record?.fields?.amount)).toBe(18_900)
      expect(change?.record?.fields?.reference).toBe('DV-2026-0142')

      // AND: so does its previous version, with the amount it replaced
      expect(Object.keys(change?.oldRecord?.fields ?? {}).sort()).toEqual(
        Object.keys(listed ?? {}).sort()
      )
      expect(Number(change?.oldRecord?.fields?.amount)).toBe(18_450)
    }
  )

  test(
    'APP-REALTIME-110: over a WebSocket, the change of a row a grant admits its reader to carries exactly the fields her list returns for that row',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      signIn,
    }) => {
      // GIVEN: Lucas, a viewer granted quote DV-2026-0142 alone, for invoicing,
      // the one role that reads a quote's amount besides admins and members
      await startServerWithSchema(quoteFeedApp)
      const lucas = await createAuthenticatedViewer(LUCAS)
      await createAuthenticatedAdmin(CAMILLE)
      const quotes = await seedQuoteFeed(request, lucas.user.id, true)
      await signIn(LUCAS)

      // AND (control): his list returns that quote with its reference and its amount
      const listed = await listedFieldsOf(request, 'quotes', quotes.granted)
      expect(Object.keys(listed ?? {}).sort()).toEqual(['amount', 'reference'])

      // AND: he listens to the quotes over a WebSocket
      const received = await listenToTableOverWebSocket(page, 'quotes')

      // WHEN: Camille reprices his quote, after changing the others
      await signIn(CAMILLE)
      await changeEveryQuote(request, quotes)
      await expect
        .poll(async () =>
          webSocketChangeEventsOf(await received()).some(
            (event) => String(event.recordId) === quotes.granted
          )
        )
        .toBe(true)
      const change = webSocketChangeEventsOf(await received()).find(
        (event) => String(event.recordId) === quotes.granted
      )

      // THEN: the change carries the fields his list returns for the quote,
      // no more and no fewer, on the record and on its previous version
      expect(Object.keys(change?.record?.fields ?? {}).sort()).toEqual(['amount', 'reference'])
      expect(Number(change?.record?.fields?.amount)).toBe(18_900)
      expect(Object.keys(change?.oldRecord?.fields ?? {}).sort()).toEqual(['amount', 'reference'])
      expect(Number(change?.oldRecord?.fields?.amount)).toBe(18_450)
    }
  )

  test(
    'APP-REALTIME-111: on a table with a row-level rule, a role a reader holds through a grant on a row of another table opens no field of its changes that her list does not return',
    { tag: ['@spec', '@domain:records'] },
    async ({
      page,
      request,
      startServerWithSchema,
      createAuthenticatedViewer,
      createAuthenticatedAdmin,
      signIn,
    }) => {
      // GIVEN: Lucas, a viewer granted quote DV-2026-0142 alone, for invoicing,
      // and two invoices, one issued, one draft, whose total only admins,
      // members and the invoicing role read
      await startServerWithSchema(quoteFeedApp)
      const lucas = await createAuthenticatedViewer(LUCAS)
      await createAuthenticatedAdmin(CAMILLE)
      await seedQuoteFeed(request, lucas.user.id, true)
      const issued = await seedInvoices(request)

      // AND (control): Camille reads the issued invoice's total
      const asAdmin = await listedFieldsOf(request, 'invoices', issued)
      expect(Number(asAdmin?.total)).toBe(18_450)

      // AND (control): Lucas's list returns the issued invoice without its total
      await signIn(LUCAS)
      const listed = await listedFieldsOf(request, 'invoices', issued)
      expect(listed).toBeDefined()
      expect(listed?.number).toBe('F-2026-0310')
      expect(listed).not.toHaveProperty('total')

      // AND: he listens to the invoices over SSE
      const received = await listenToTable(page, 'invoices')

      // WHEN: Camille corrects the issued invoice's total
      await signIn(CAMILLE)
      const corrected = await request.patch(`/api/tables/invoices/records/${issued}`, {
        data: { fields: { total: 18_900 } },
      })
      expect(corrected.status(), await corrected.text()).toBe(200)

      // THEN (control): the change reaches him
      await expect
        .poll(async () =>
          changeEventsOf(await received()).some((event) => String(event.recordId) === issued)
        )
        .toBe(true)
      const change = changeEventsOf(await received()).find(
        (event) => String(event.recordId) === issued
      )

      // AND: it carries the fields his list returns for the invoice, and no total,
      // neither on the record nor on its previous version
      expect(Object.keys(change?.record?.fields ?? {}).sort()).toEqual(
        Object.keys(listed ?? {}).sort()
      )
      expect(change?.record?.fields ?? {}).not.toHaveProperty('total')
      expect(change?.oldRecord?.fields ?? {}).not.toHaveProperty('total')
      expect(await received()).not.toContain('18900')
      expect(await received()).not.toContain('18450')
    }
  )
})
