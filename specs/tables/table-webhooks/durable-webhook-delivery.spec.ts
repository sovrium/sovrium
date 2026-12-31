/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createServer, type Server } from 'node:http'
import { test, expect } from '@/specs/fixtures'
import { INTERNAL_SCHEDULER_HEADERS } from '@/specs/fixtures/automation-alerts'
import type { ExecuteQueryFn } from '@/specs/fixtures/types'
import type { APIRequestContext, Page } from '@playwright/test'

test.use({ serverMode: 'inprocess' })

/**
 * E2E Tests for durable webhook delivery (US-TABLES-TABLE-WEBHOOKS-008).
 *
 * Source: src/domain/models/app/tables/webhooks/
 *
 * Every webhook delivery is written to an outbox in the same transaction as
 * the record it is about (`system.webhook_outbox`), attempted in the
 * background right after the commit (the write answers without waiting for
 * the receiver, unless it asks to with `X-Sovrium-Await-Deliveries`), and —
 * when the receiver fails and the next retry is not due within seconds —
 * parked until a sweeper attempts it again. So a delivery outlives a
 * receiver outage and a restart, carries one id on every attempt
 * (`X-Sovrium-Delivery-Id`), waits what a busy receiver asks, stops at
 * `1 + maxAttempts` attempts (`dead`), and disappears with the person an
 * erasure removes.
 *
 * Every spec forwards paid orders to a fulfilment partner whose receiver runs
 * inside the test, so it can be down (it answers 503 with `Retry-After: 600`)
 * and come back. Ten minutes is far longer than a retry is waited in the
 * server, so each refused delivery parks; a spec then moves the stored
 * `next_attempt_at` into the past — the row a real wait leaves behind — and runs
 * the sweep on demand through the token-gated
 * `POST /api/internal/webhooks/deliver-due`. The same sweep also runs every
 * minute on its own, so assertions read the receiver and the database, never
 * which sweep got there first.
 */

/** One request the fulfilment partner's receiver got. */
interface ReceivedAttempt {
  readonly deliveryId: string | undefined
  readonly event: string | undefined
  readonly reference: string | undefined
  readonly answered: number
}

/**
 * A receiver the test can take down and bring back. While down it answers 503
 * with a `Retry-After` of ten minutes, unless told to ask for another wait.
 */
interface FulfilmentReceiver {
  readonly url: string
  readonly attempts: () => readonly ReceivedAttempt[]
  readonly goDown: () => void
  readonly comeBack: () => void
  /** The `Retry-After`, in seconds, the receiver sends with its next 503s. */
  readonly askToWait: (seconds: number) => void
  readonly stop: () => Promise<void>
}

/** Ten minutes: far beyond the seconds a retry is waited in the server, so a refused delivery parks. */
const PARKING_WAIT_SECONDS = 10 * 60

/** Start a fulfilment receiver on a free loopback port, down until told otherwise. */
async function startFulfilmentReceiver(): Promise<FulfilmentReceiver> {
  const received: ReceivedAttempt[] = []
  const state = { up: false, retryAfterSeconds: PARKING_WAIT_SECONDS }
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const body = (() => {
        try {
          return JSON.parse(Buffer.concat(chunks).toString('utf-8')) as {
            readonly event?: string
            readonly data?: { readonly record?: { readonly reference?: string } }
          }
        } catch {
          return {}
        }
      })()
      const answered = state.up ? 200 : 503
      const header = req.headers['x-sovrium-delivery-id']
      received.push({
        deliveryId: typeof header === 'string' ? header : undefined,
        event: body.event,
        reference: body.data?.record?.reference,
        answered,
      })
      res.writeHead(
        answered,
        state.up
          ? { 'Content-Type': 'application/json' }
          : {
              'Content-Type': 'application/json',
              'Retry-After': String(state.retryAfterSeconds),
            }
      )
      res.end(JSON.stringify(state.up ? { received: true } : { error: 'maintenance' }))
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('receiver did not bind')
  return {
    url: `http://127.0.0.1:${String(address.port)}/fulfilment/orders`,
    attempts: () => [...received],
    goDown: () => {
      state.up = false
    },
    comeBack: () => {
      state.up = true
    },
    askToWait: (seconds) => {
      state.retryAfterSeconds = seconds
    },
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  }
}

/** The requests the receiver got about one order, in arrival order. */
const attemptsFor = (receiver: FulfilmentReceiver, reference: string): readonly ReceivedAttempt[] =>
  receiver.attempts().filter((attempt) => attempt.reference === reference)

/** How many deliveries about one order the receiver accepted. */
const acceptedFor = (receiver: FulfilmentReceiver, reference: string): number =>
  attemptsFor(receiver, reference).filter((attempt) => attempt.answered === 200).length

/** The shop: paid orders, forwarded to the fulfilment partner on create. */
const fulfilmentShopApp = (receiverUrl: string, retry: { readonly maxAttempts: number }) => ({
  name: 'fulfilment-shop',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'customer', type: 'single-line-text' as const },
        { id: 3, name: 'total', type: 'decimal' as const },
        { id: 4, name: 'created_by', type: 'created-by' as const },
      ],
      webhooks: [
        {
          name: 'fulfilment',
          url: receiverUrl,
          events: ['create' as const],
          enabled: true,
          retry,
        },
      ],
    },
  ],
})

/** Three retries after the first attempt. */
const THREE_RETRIES = { maxAttempts: 3 }

/**
 * Record one paid order through the records API, then wait for the first
 * series of its delivery to end: the write answers once it has committed and
 * attempts the delivery in the background, so a criterion that reads the
 * attempt (or takes the receiver up or down next) waits for it first. The
 * series has ended once the delivery is parked for a later retry (pending,
 * attempted at least once) or settled and logged. Resolves the order's id.
 */
async function placeOrder(
  request: APIRequestContext,
  executeQuery: ExecuteQueryFn,
  order: { readonly reference: string; readonly customer: string; readonly total: number }
): Promise<string> {
  const response = await request.post('/api/tables/orders/records', { data: { fields: order } })
  expect(response.status()).toBe(201)
  await expect
    .poll(async () => firstSeriesEnded(executeQuery, order.reference), { timeout: 15_000 })
    .toBe(true)
  return String(((await response.json()) as { id: number | string }).id)
}

/** A partner whose server takes every delivery and never answers it. */
interface HangingReceiver {
  readonly url: string
  /** The `X-Sovrium-Delivery-Id` of every request it took, in arrival order. */
  readonly deliveryIds: () => readonly string[]
  readonly stop: () => Promise<void>
}

/** Start a receiver that reads each request and leaves it unanswered. */
async function startHangingReceiver(): Promise<HangingReceiver> {
  const seen: string[] = []
  const server: Server = createServer((req) => {
    const header = req.headers['x-sovrium-delivery-id']
    if (typeof header === 'string') seen.push(header)
    req.resume()
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('receiver did not bind')
  return {
    url: `http://127.0.0.1:${String(address.port)}/partner/returns`,
    deliveryIds: () => [...seen],
    stop: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

/** A partner that answers every delivery `200`, but only after `delayMs`. */
interface SlowReceiver {
  readonly url: string
  /** The delivery ids it has answered, in the order it answered them. */
  readonly answeredIds: () => readonly string[]
  readonly stop: () => Promise<void>
}

async function startSlowReceiver(delayMs: number): Promise<SlowReceiver> {
  const answered: string[] = []
  const server: Server = createServer((req, res) => {
    req.resume()
    req.on('end', () => {
      setTimeout(() => {
        const header = req.headers['x-sovrium-delivery-id']
        if (typeof header === 'string') answered.push(header)
        res.writeHead(200, { 'Content-Type': 'application/json' })
        res.end(JSON.stringify({ received: true }))
      }, delayMs)
    })
  })
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('receiver did not bind')
  return {
    url: `http://127.0.0.1:${String(address.port)}/fulfilment/orders`,
    answeredIds: () => [...answered],
    stop: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections()
        server.close(() => resolve())
      }),
  }
}

/**
 * The returns desk: paid orders forwarded to a fulfilment partner, returns
 * forwarded to a returns partner, both with the default retry policy (three
 * retries, the first after one second, each attempt waiting up to three
 * seconds for an answer), and a customers table no webhook watches.
 */
const returnsDeskApp = (ordersUrl: string, returnsUrl: string) => ({
  name: 'returns-desk',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'orders',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'customer', type: 'single-line-text' as const },
        { id: 3, name: 'total', type: 'decimal' as const },
      ],
      webhooks: [
        { name: 'fulfilment', url: ordersUrl, events: ['create' as const], enabled: true },
      ],
    },
    {
      id: 2,
      name: 'returns',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
        { id: 2, name: 'reason', type: 'single-line-text' as const },
      ],
      webhooks: [
        { name: 'returns-partner', url: returnsUrl, events: ['create' as const], enabled: true },
      ],
    },
    {
      id: 3,
      name: 'customers',
      fields: [{ id: 1, name: 'name', type: 'single-line-text' as const, required: true }],
    },
  ],
})

/** The header a record write answers with: the ids of the deliveries it recorded. */
const DELIVERY_IDS_HEADER = 'x-sovrium-delivery-ids'

/** The header a record write sends to wait (for a bounded time) for its deliveries. */
const AWAIT_DELIVERIES_HEADER = 'X-Sovrium-Await-Deliveries'

/** The outbox ids the webhook `webhookName` owes, whatever their state. */
async function outboxIdsOf(executeQuery: ExecuteQueryFn, webhookName: string): Promise<string[]> {
  const result = await executeQuery(
    'SELECT id FROM system.webhook_outbox WHERE webhook_name = $1',
    [webhookName]
  )
  return (result.rows as ReadonlyArray<{ readonly id: string }>).map((row) => row.id)
}

/** The session cookies the browser context holds, as one `Cookie` header. */
const sessionCookieOf = async (page: Page): Promise<string> =>
  (await page.context().cookies()).map(({ name, value }) => `${name}=${value}`).join('; ')

/** The outbox row owed for one order, as stored. */
interface OutboxRow {
  readonly id: string
  readonly status: string
  readonly attempt_count: number | string
  readonly next_attempt_at: string | Date
}

/** The outbox rows the fulfilment webhook owes for the order `reference`. */
async function outboxRowsFor(
  executeQuery: ExecuteQueryFn,
  reference: string
): Promise<readonly OutboxRow[]> {
  const result = await executeQuery(
    `SELECT o.id, o.status, o.attempt_count, o.next_attempt_at
       FROM system.webhook_outbox o
       JOIN orders r ON o.record_id = CAST(r.id AS TEXT)
      WHERE o.table_name = 'orders' AND o.webhook_name = 'fulfilment' AND r.reference = $1`,
    [reference]
  )
  return result.rows as readonly OutboxRow[]
}

/** The one outbox row owed for the order `reference`. */
async function outboxRowFor(executeQuery: ExecuteQueryFn, reference: string): Promise<OutboxRow> {
  const rows = await outboxRowsFor(executeQuery, reference)
  expect(rows).toHaveLength(1)
  return rows[0] as OutboxRow
}

/** Has the first series of the delivery owed for the order `reference` ended (parked, or settled and logged)? */
async function firstSeriesEnded(executeQuery: ExecuteQueryFn, reference: string): Promise<boolean> {
  const [row] = await outboxRowsFor(executeQuery, reference)
  if (row === undefined) return false
  if (row.status === 'pending') return Number(row.attempt_count) >= 1
  const logged = await executeQuery('SELECT id FROM _webhook_deliveries WHERE delivery_id = $1', [
    row.id,
  ])
  return logged.rows.length > 0
}

/** Move a parked delivery's next attempt one hour into the past — what a real wait leaves behind. */
async function makeDue(executeQuery: ExecuteQueryFn, deliveryId: string): Promise<void> {
  await executeQuery('UPDATE system.webhook_outbox SET next_attempt_at = $1 WHERE id = $2', [
    new Date(Date.now() - 60 * 60 * 1000).toISOString(),
    deliveryId,
  ])
}

/** What one sweep reports having done. */
interface SweepReport {
  readonly delivered: readonly string[]
  readonly retrying: readonly string[]
  readonly dead: readonly string[]
}

/**
 * Run the outbox sweep on demand. The route never names a delivery it did not
 * attempt; the minute tick may have attempted one first, so callers judge the
 * outcome by the receiver and the database.
 */
async function sweepOutbox(request: APIRequestContext): Promise<SweepReport> {
  const response = await request.post('/api/internal/webhooks/deliver-due', {
    headers: INTERNAL_SCHEDULER_HEADERS,
  })
  expect(response.status()).toBe(200)
  const report = (await response.json()) as SweepReport
  expect(Array.isArray(report.delivered)).toBe(true)
  expect(Array.isArray(report.retrying)).toBe(true)
  expect(Array.isArray(report.dead)).toBe(true)
  return report
}

/** Epoch milliseconds of a stored instant, whichever shape the driver hands back. */
const epochMs = (value: string | Date): number => new Date(value).getTime()

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * Move a settled delivery `days` into the past — its outbox row and its
 * delivery-log row alike, the rows a real wait of that length leaves behind.
 */
async function settledDaysAgo(
  executeQuery: ExecuteQueryFn,
  deliveryId: string,
  days: number
): Promise<void> {
  const at = new Date(Date.now() - days * DAY_MS).toISOString()
  await executeQuery(
    'UPDATE system.webhook_outbox SET created_at = $1, settled_at = $1 WHERE id = $2',
    [at, deliveryId]
  )
  await executeQuery(
    `UPDATE _webhook_deliveries SET requested_at = $1, completed_at = $1, created_at = $1
      WHERE delivery_id = $2`,
    [at, deliveryId]
  )
}

/** The delivery-log rows that settle the delivery `deliveryId`. */
async function logRowsOf(
  executeQuery: ExecuteQueryFn,
  deliveryId: string
): Promise<readonly unknown[]> {
  const result = await executeQuery('SELECT id FROM _webhook_deliveries WHERE delivery_id = $1', [
    deliveryId,
  ])
  return result.rows
}

/**
 * A delivery-log row written before the outbox existed: no `delivery_id`, no
 * outbox row behind it, written `days` ago about the order `reference`.
 */
async function insertPreOutboxLogRow(
  executeQuery: ExecuteQueryFn,
  input: { readonly reference: string; readonly receiverUrl: string; readonly days: number }
): Promise<void> {
  const at = new Date(Date.now() - input.days * DAY_MS).toISOString()
  await executeQuery(
    `INSERT INTO _webhook_deliveries
       (webhook_name, table_name, event, url, payload, status, http_status, attempt_count,
        requested_at, completed_at, created_at)
     VALUES ('fulfilment', 'orders', 'record.create', $1, $2, 'success', 200, 1, $3, $3, $3)`,
    [
      input.receiverUrl,
      JSON.stringify({
        event: 'record.create',
        table: 'orders',
        timestamp: at,
        data: { record: { reference: input.reference, customer: 'Quincaillerie Roux' } },
      }),
      at,
    ]
  )
}

/** The delivery-log rows whose stored payload contains `needle`. */
async function logRowsNaming(
  executeQuery: ExecuteQueryFn,
  needle: string
): Promise<readonly unknown[]> {
  const result = await executeQuery(
    "SELECT id FROM _webhook_deliveries WHERE payload::text LIKE '%' || $1 || '%'",
    [needle]
  )
  return result.rows
}

test.describe('US-TABLES-TABLE-WEBHOOKS-008: Durable webhook delivery', () => {
  test(
    'APP-TABLES-WEBHOOKS-060: a delivery that fails while the receiver is down is delivered exactly once by the sweep when the receiver is back',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, executeQuery }) => {
      const receiver = await startFulfilmentReceiver()
      try {
        // GIVEN: the shop forwarding orders to a fulfilment partner that is down for maintenance
        await startServerWithSchema(fulfilmentShopApp(receiver.url, THREE_RETRIES))
        await createAuthenticatedUser({
          email: 'camille@fulfilment-shop.example',
          password: 'Pass123!',
        })

        // WHEN: an order is paid while the partner is down
        await placeOrder(request, executeQuery, {
          reference: 'ORD-1042',
          customer: 'Atelier Moreau',
          total: 249,
        })

        // THEN (control): the delivery was attempted once, refused, and parked in the outbox
        expect(attemptsFor(receiver, 'ORD-1042').map((attempt) => attempt.answered)).toEqual([503])
        const parked = await outboxRowFor(executeQuery, 'ORD-1042')
        expect(parked.status).toBe('pending')
        expect(Number(parked.attempt_count)).toBe(1)
        expect(epochMs(parked.next_attempt_at)).toBeGreaterThan(Date.now())

        // WHEN: the partner is back and the retry falls due
        receiver.comeBack()
        await makeDue(executeQuery, parked.id)
        const report = await sweepOutbox(request)
        for (const id of report.delivered) expect(id).toBe(parked.id)

        // THEN: the order reaches the partner once and the outbox marks it delivered
        await expect.poll(() => acceptedFor(receiver, 'ORD-1042')).toBe(1)
        const delivered = await outboxRowFor(executeQuery, 'ORD-1042')
        expect(delivered.status).toBe('delivered')
        expect(Number(delivered.attempt_count)).toBe(2)
        // AND: the delivery log holds one settled row for it
        const logged = await executeQuery(
          'SELECT status, attempt_count FROM _webhook_deliveries WHERE delivery_id = $1',
          [parked.id]
        )
        expect(logged.rows).toHaveLength(1)
        expect(logged.rows[0]?.status).toBe('success')
        expect(Number(logged.rows[0]?.attempt_count)).toBe(2)

        // AND: sweeping again, even with the instant moved back, never sends it a second time
        await makeDue(executeQuery, parked.id)
        await sweepOutbox(request)
        expect(acceptedFor(receiver, 'ORD-1042')).toBe(1)
      } finally {
        await receiver.stop()
      }
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-061: a delivery parked before a restart is delivered exactly once after it',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, executeQuery }) => {
      const receiver = await startFulfilmentReceiver()
      try {
        // GIVEN: an order paid while the fulfilment partner is down, its delivery parked
        const app = fulfilmentShopApp(receiver.url, THREE_RETRIES)
        await startServerWithSchema(app)
        await createAuthenticatedUser({
          email: 'camille@fulfilment-shop.example',
          password: 'Pass123!',
        })
        await placeOrder(request, executeQuery, {
          reference: 'ORD-2077',
          customer: 'Garage Lemaire',
          total: 1180,
        })
        const parked = await outboxRowFor(executeQuery, 'ORD-2077')
        expect(parked.status).toBe('pending')

        // WHEN: the server restarts against the same database
        await startServerWithSchema(app)

        // THEN (control): the parked delivery is still owed, untouched by the stop
        const survived = await outboxRowFor(executeQuery, 'ORD-2077')
        expect(survived.id).toBe(parked.id)
        expect(survived.status).toBe('pending')

        // WHEN: the partner is back and the retry falls due
        receiver.comeBack()
        await makeDue(executeQuery, parked.id)
        await sweepOutbox(request)

        // THEN: the order reaches the partner exactly once, under the id it was enqueued with
        await expect.poll(() => acceptedFor(receiver, 'ORD-2077')).toBe(1)
        const accepted = attemptsFor(receiver, 'ORD-2077').filter((a) => a.answered === 200)
        expect(accepted[0]?.deliveryId).toBe(parked.id)
        expect((await outboxRowFor(executeQuery, 'ORD-2077')).status).toBe('delivered')
        await makeDue(executeQuery, parked.id)
        await sweepOutbox(request)
        expect(acceptedFor(receiver, 'ORD-2077')).toBe(1)
      } finally {
        await receiver.stop()
      }
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-062: every attempt of a delivery carries the same delivery id header, and no two deliveries share one',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, executeQuery }) => {
      const receiver = await startFulfilmentReceiver()
      try {
        // GIVEN: the shop, and an order paid while the fulfilment partner is down
        await startServerWithSchema(fulfilmentShopApp(receiver.url, THREE_RETRIES))
        await createAuthenticatedUser({
          email: 'camille@fulfilment-shop.example',
          password: 'Pass123!',
        })
        await placeOrder(request, executeQuery, {
          reference: 'ORD-3105',
          customer: 'Fleurs Garnier',
          total: 86,
        })
        const first = await outboxRowFor(executeQuery, 'ORD-3105')

        // WHEN: the partner comes back, the retry is swept, and a second order is paid
        receiver.comeBack()
        await makeDue(executeQuery, first.id)
        await sweepOutbox(request)
        await expect.poll(() => acceptedFor(receiver, 'ORD-3105')).toBe(1)
        await placeOrder(request, executeQuery, {
          reference: 'ORD-3106',
          customer: 'Librairie Collet',
          total: 42,
        })
        await expect.poll(() => acceptedFor(receiver, 'ORD-3106')).toBe(1)

        // THEN: both attempts of the first delivery carried its outbox id
        const retried = attemptsFor(receiver, 'ORD-3105')
        expect(retried.map((attempt) => attempt.answered)).toEqual([503, 200])
        expect(retried.map((attempt) => attempt.deliveryId)).toEqual([first.id, first.id])
        // AND: the second delivery carries an id of its own
        const second = attemptsFor(receiver, 'ORD-3106')
        expect(second).toHaveLength(1)
        expect(second[0]?.deliveryId).toBe((await outboxRowFor(executeQuery, 'ORD-3106')).id)
        expect(second[0]?.deliveryId).not.toBe(first.id)
      } finally {
        await receiver.stop()
      }
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-063: a parked retry waits as long as the receiver last asked, and a sweep before it falls due attempts nothing',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, executeQuery }) => {
      const receiver = await startFulfilmentReceiver()
      try {
        // GIVEN: the shop, and a fulfilment partner that stays down, asking
        // first for ten minutes, then for twenty
        await startServerWithSchema(fulfilmentShopApp(receiver.url, THREE_RETRIES))
        await createAuthenticatedUser({
          email: 'camille@fulfilment-shop.example',
          password: 'Pass123!',
        })

        // WHEN: an order is paid
        const placedAt = Date.now()
        await placeOrder(request, executeQuery, {
          reference: 'ORD-4410',
          customer: 'Traiteur Diallo',
          total: 512,
        })

        // THEN: its first retry is set the ten minutes the partner asked for
        const parked = await outboxRowFor(executeQuery, 'ORD-4410')
        expect(Number(parked.attempt_count)).toBe(1)
        const firstWait = epochMs(parked.next_attempt_at) - placedAt
        expect(firstWait).toBeGreaterThan(9 * 60 * 1000)
        expect(firstWait).toBeLessThan(11 * 60 * 1000)

        // AND: a sweep before it falls due attempts nothing
        await sweepOutbox(request)
        expect(attemptsFor(receiver, 'ORD-4410')).toHaveLength(1)
        expect(Number((await outboxRowFor(executeQuery, 'ORD-4410')).attempt_count)).toBe(1)

        // WHEN: the partner now asks for twenty minutes, and the retry falls due and is swept
        receiver.askToWait(20 * 60)
        await makeDue(executeQuery, parked.id)
        const sweptAt = Date.now()
        await sweepOutbox(request)
        await expect.poll(() => attemptsFor(receiver, 'ORD-4410').length).toBe(2)

        // THEN: the second retry is set the twenty minutes it asked for the second time
        const rescheduled = await outboxRowFor(executeQuery, 'ORD-4410')
        expect(rescheduled.status).toBe('pending')
        expect(Number(rescheduled.attempt_count)).toBe(2)
        const secondWait = epochMs(rescheduled.next_attempt_at) - sweptAt
        expect(secondWait).toBeGreaterThan(19 * 60 * 1000)
        expect(secondWait).toBeLessThan(21 * 60 * 1000)
      } finally {
        await receiver.stop()
      }
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-064: a delivery that fails 1 + maxAttempts times is dead, never attempted again, and logged once as failed',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, executeQuery }) => {
      const receiver = await startFulfilmentReceiver()
      try {
        // GIVEN: the shop allowing two retries, and a fulfilment partner that stays down
        await startServerWithSchema(fulfilmentShopApp(receiver.url, { maxAttempts: 2 }))
        await createAuthenticatedUser({
          email: 'camille@fulfilment-shop.example',
          password: 'Pass123!',
        })
        await placeOrder(request, executeQuery, {
          reference: 'ORD-5003',
          customer: 'Patisserie Leroy',
          total: 64,
        })
        const parked = await outboxRowFor(executeQuery, 'ORD-5003')

        // WHEN: the first retry falls due and fails
        await makeDue(executeQuery, parked.id)
        await sweepOutbox(request)
        await expect.poll(() => attemptsFor(receiver, 'ORD-5003').length).toBe(2)

        // THEN (control): it is still pending, with one retry left
        expect((await outboxRowFor(executeQuery, 'ORD-5003')).status).toBe('pending')

        // WHEN: the last retry falls due and fails
        await makeDue(executeQuery, parked.id)
        await sweepOutbox(request)
        await expect.poll(() => attemptsFor(receiver, 'ORD-5003').length).toBe(3)

        // THEN: the delivery is dead after three attempts
        await expect
          .poll(async () => (await outboxRowFor(executeQuery, 'ORD-5003')).status)
          .toBe('dead')
        expect(Number((await outboxRowFor(executeQuery, 'ORD-5003')).attempt_count)).toBe(3)
        // AND: the delivery log holds one failed row for it, counting the three attempts
        const logged = await executeQuery(
          'SELECT status, attempt_count, http_status FROM _webhook_deliveries WHERE delivery_id = $1',
          [parked.id]
        )
        expect(logged.rows).toHaveLength(1)
        expect(logged.rows[0]?.status).toBe('failed')
        expect(Number(logged.rows[0]?.attempt_count)).toBe(3)
        expect(Number(logged.rows[0]?.http_status)).toBe(503)

        // AND: once the partner is back, sweeping with the instant moved back sends nothing more
        receiver.comeBack()
        await makeDue(executeQuery, parked.id)
        const report = await sweepOutbox(request)
        expect(report.delivered).not.toContain(parked.id)
        expect(attemptsFor(receiver, 'ORD-5003')).toHaveLength(3)
        expect(acceptedFor(receiver, 'ORD-5003')).toBe(0)
      } finally {
        await receiver.stop()
      }
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-065: erasing a user removes her pending deliveries, which are never sent, while a bystander delivery still is',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      request,
      executeQuery,
    }) => {
      const receiver = await startFulfilmentReceiver()
      try {
        // GIVEN: the shop, a fulfilment partner that is down, and two parked
        // deliveries — one for the operator's order, one for Zoé's
        await startServerWithSchema(fulfilmentShopApp(receiver.url, THREE_RETRIES))
        await createAuthenticatedAdmin({
          email: 'operator@fulfilment-shop.example',
          password: 'Operator123!',
        })
        await placeOrder(request, executeQuery, {
          reference: 'ORD-6001',
          customer: 'Garage Lemaire',
          total: 310,
        })
        const zoe = await createAuthenticatedUser({
          email: 'zoe@fulfilment-shop.example',
          password: 'DeletePassword123!',
          name: 'Zoé Subject',
        })
        await placeOrder(request, executeQuery, {
          reference: 'ORD-6002',
          customer: 'Zoé Subject',
          total: 75,
        })
        const bystander = await outboxRowFor(executeQuery, 'ORD-6001')
        // (control) her delivery is owed before the erasure
        const hers = await outboxRowFor(executeQuery, 'ORD-6002')

        // WHEN: Zoé deletes her account, its grace window collapsed, and the erasure runs
        expect(
          (await request.post('/api/account/delete', { data: { confirm: true } })).status()
        ).toBe(202)
        await executeQuery(
          `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = $1`,
          [zoe.user.id]
        )
        const purge = await request.post('/api/account/purge-due', {
          headers: INTERNAL_SCHEDULER_HEADERS,
        })
        expect(purge.status()).toBe(200)

        // THEN: her pending delivery is gone from the outbox, with its payload
        const remaining = await executeQuery('SELECT id FROM system.webhook_outbox WHERE id = $1', [
          hers.id,
        ])
        expect(remaining.rows).toEqual([])

        // WHEN: the partner is back and every parked delivery falls due
        receiver.comeBack()
        await makeDue(executeQuery, bystander.id)
        await sweepOutbox(request)

        // THEN: the operator's order is delivered once
        await expect.poll(() => acceptedFor(receiver, 'ORD-6001')).toBe(1)
        // AND: Zoé's order never reaches the partner, and no log row carries it
        expect(acceptedFor(receiver, 'ORD-6002')).toBe(0)
        const logged = await executeQuery(
          'SELECT payload FROM _webhook_deliveries WHERE delivery_id = $1',
          [hers.id]
        )
        expect(logged.rows).toEqual([])
      } finally {
        await receiver.stop()
      }
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-066: the retention sweep deletes a delivery settled more than seven days ago together with its delivery-log row, and log rows older than seven days that no delivery stands behind',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, executeQuery }) => {
      const receiver = await startFulfilmentReceiver()
      try {
        // GIVEN: the shop, its fulfilment partner up, and two orders delivered
        receiver.comeBack()
        await startServerWithSchema(fulfilmentShopApp(receiver.url, THREE_RETRIES))
        await createAuthenticatedUser({
          email: 'camille@fulfilment-shop.example',
          password: 'Pass123!',
        })
        await placeOrder(request, executeQuery, {
          reference: 'ORD-7001',
          customer: 'Atelier Moreau',
          total: 129,
        })
        await placeOrder(request, executeQuery, {
          reference: 'ORD-7002',
          customer: 'Garage Lemaire',
          total: 58,
        })
        const old = await outboxRowFor(executeQuery, 'ORD-7001')
        const recent = await outboxRowFor(executeQuery, 'ORD-7002')
        expect(old.status).toBe('delivered')
        expect(recent.status).toBe('delivered')

        // AND: one delivered eight days ago, the other six days ago
        await settledDaysAgo(executeQuery, old.id, 8)
        await settledDaysAgo(executeQuery, recent.id, 6)
        // AND: two log rows written before the outbox existed — nine and two days old
        await insertPreOutboxLogRow(executeQuery, {
          reference: 'ORD-0099',
          receiverUrl: receiver.url,
          days: 9,
        })
        await insertPreOutboxLogRow(executeQuery, {
          reference: 'ORD-0100',
          receiverUrl: receiver.url,
          days: 2,
        })

        // THEN (control): every one of them is in the delivery log before the sweep
        expect(await logRowsOf(executeQuery, old.id)).toHaveLength(1)
        expect(await logRowsOf(executeQuery, recent.id)).toHaveLength(1)
        expect(await logRowsNaming(executeQuery, 'ORD-0099')).toHaveLength(1)
        expect(await logRowsNaming(executeQuery, 'ORD-0100')).toHaveLength(1)

        // WHEN: the sweep runs
        await sweepOutbox(request)

        // THEN: the eight-day-old delivery's log row is gone, with its outbox row
        expect(await logRowsOf(executeQuery, old.id)).toEqual([])
        const oldOutbox = await executeQuery('SELECT id FROM system.webhook_outbox WHERE id = $1', [
          old.id,
        ])
        expect(oldOutbox.rows).toEqual([])
        // AND: the nine-day-old row no delivery stands behind is gone
        expect(await logRowsNaming(executeQuery, 'ORD-0099')).toEqual([])

        // AND: what is younger than seven days stays, outbox and log alike
        expect((await outboxRowFor(executeQuery, 'ORD-7002')).id).toBe(recent.id)
        expect(await logRowsOf(executeQuery, recent.id)).toHaveLength(1)
        expect(await logRowsNaming(executeQuery, 'ORD-0100')).toHaveLength(1)
      } finally {
        await receiver.stop()
      }
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-067: erasing a user after her deliveries settled more than seven days ago leaves no delivery-log row naming her',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      request,
      executeQuery,
    }) => {
      const receiver = await startFulfilmentReceiver()
      try {
        // GIVEN: the shop, its fulfilment partner up, and two delivered orders —
        // the operator's, and one Zoé placed
        receiver.comeBack()
        const app = fulfilmentShopApp(receiver.url, THREE_RETRIES)
        await startServerWithSchema(app)
        await createAuthenticatedAdmin({
          email: 'operator@fulfilment-shop.example',
          password: 'Operator123!',
        })
        await placeOrder(request, executeQuery, {
          reference: 'ORD-8001',
          customer: 'Garage Lemaire',
          total: 410,
        })
        const zoe = await createAuthenticatedUser({
          email: 'zoe@fulfilment-shop.example',
          password: 'DeletePassword123!',
          name: 'Zoé Subject',
        })
        await placeOrder(request, executeQuery, {
          reference: 'ORD-8002',
          customer: 'Zoé Subject',
          total: 95,
        })
        const bystander = await outboxRowFor(executeQuery, 'ORD-8001')
        const hers = await outboxRowFor(executeQuery, 'ORD-8002')
        expect(hers.status).toBe('delivered')
        // (control) the delivery log holds her order — one row, carrying her name
        expect(await logRowsOf(executeQuery, hers.id)).toHaveLength(1)
        expect(await logRowsNaming(executeQuery, 'Zoé Subject')).toHaveLength(1)

        // AND: she asks for her account to be deleted
        expect(
          (await request.post('/api/account/delete', { data: { confirm: true } })).status()
        ).toBe(202)

        // WHEN: both deliveries settled eight days ago, and the server restarts —
        // its start-up sweep runs the seven-day retention
        await settledDaysAgo(executeQuery, bystander.id, 8)
        await settledDaysAgo(executeQuery, hers.id, 8)
        await startServerWithSchema(app)

        // THEN (control): the retention ran — her settled delivery left the outbox
        await expect
          .poll(
            async () =>
              (await executeQuery('SELECT id FROM system.webhook_outbox WHERE id = $1', [hers.id]))
                .rows.length
          )
          .toBe(0)

        // WHEN: her grace window collapses and the erasure runs
        await executeQuery(
          `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = $1`,
          [zoe.user.id]
        )
        const purge = await request.post('/api/account/purge-due', {
          headers: INTERNAL_SCHEDULER_HEADERS,
        })
        expect(purge.status()).toBe(200)

        // THEN: no delivery-log row of her delivery is left, and none carries her name
        expect(await logRowsOf(executeQuery, hers.id)).toEqual([])
        expect(await logRowsNaming(executeQuery, 'Zoé Subject')).toEqual([])
      } finally {
        await receiver.stop()
      }
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-073: a return recorded while the returns partner hangs answers at once with the record saved and names its delivery, whose id the partner then receives',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, executeQuery }) => {
      const fulfilment = await startFulfilmentReceiver()
      const returnsPartner = await startHangingReceiver()
      try {
        // GIVEN: the returns desk, its returns partner's server hanging on every
        // request, and the default retry policy (one attempt waits up to three
        // seconds for an answer, then three retries follow)
        await startServerWithSchema(returnsDeskApp(fulfilment.url, returnsPartner.url))
        await createAuthenticatedUser({
          email: 'nadia@returns-desk.example',
          password: 'ReturnsDesk123!',
        })

        // WHEN: a return is recorded
        const startedAt = Date.now()
        const response = await request.post('/api/tables/returns/records', {
          data: { fields: { reference: 'RET-2208', reason: 'Wrong size' } },
        })
        const elapsed = Date.now() - startedAt

        // THEN: the write answers as soon as it is saved, without waiting for
        // even one attempt at the hanging partner
        expect(response.status()).toBe(201)
        expect(elapsed).toBeLessThan(1500)
        const saved = await executeQuery('SELECT reason FROM returns WHERE reference = $1', [
          'RET-2208',
        ])
        expect(saved.rows).toEqual([{ reason: 'Wrong size' }])

        // AND: it names the one delivery it recorded, the outbox row owed for it
        const owed = await outboxIdsOf(executeQuery, 'returns-partner')
        expect(owed).toHaveLength(1)
        expect(response.headers()[DELIVERY_IDS_HEADER]).toBe(owed[0])

        // AND: the partner receives that delivery afterwards, under the same id
        await expect.poll(() => returnsPartner.deliveryIds()[0]).toBe(owed[0])

        // AND (control): a write no webhook watches names no delivery
        const customer = await request.post('/api/tables/customers/records', {
          data: { fields: { name: 'Hélène Vasseur' } },
        })
        expect(customer.status()).toBe(201)
        expect(customer.headers()[DELIVERY_IDS_HEADER]).toBeUndefined()
      } finally {
        await returnsPartner.stop()
        await fulfilment.stop()
      }
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-074: a write sent with X-Sovrium-Await-Deliveries waits for its deliveries to be answered, and against a partner that never answers it still answers once one attempt has timed out, the delivery going on in the background',
    { tag: ['@spec', '@domain:tables'] },
    async ({ page, startServerWithSchema, createAuthenticatedUser, request, executeQuery }) => {
      const fulfilment = await startSlowReceiver(800)
      const returnsPartner = await startHangingReceiver()
      try {
        // GIVEN: the returns desk, a fulfilment partner that answers each order
        // after 800 ms, and a returns partner whose server hangs
        await startServerWithSchema(returnsDeskApp(fulfilment.url, returnsPartner.url))
        await createAuthenticatedUser({
          email: 'nadia@returns-desk.example',
          password: 'ReturnsDesk123!',
        })
        const cookie = await sessionCookieOf(page)

        // WHEN: an order is recorded by a client that asks to wait for its deliveries
        const order = await request.post('/api/tables/orders/records', {
          headers: { cookie, [AWAIT_DELIVERIES_HEADER]: 'true' },
          data: { fields: { reference: 'ORD-9310', customer: 'Atelier Moreau', total: 212 } },
        })

        // THEN: by the time it answers, the partner has answered the delivery it
        // names, and the outbox already holds it delivered
        expect(order.status()).toBe(201)
        const orderDelivery = order.headers()[DELIVERY_IDS_HEADER]
        expect(orderDelivery).toBeDefined()
        expect(fulfilment.answeredIds()).toEqual([orderDelivery])
        const delivered = await executeQuery(
          'SELECT status FROM system.webhook_outbox WHERE id = $1',
          [orderDelivery]
        )
        expect(delivered.rows).toEqual([{ status: 'delivered' }])

        // WHEN: a return is recorded the same way, its partner hanging
        const startedAt = Date.now()
        const back = await request.post('/api/tables/returns/records', {
          headers: { cookie, [AWAIT_DELIVERIES_HEADER]: 'true' },
          data: { fields: { reference: 'RET-2209', reason: 'Arrived damaged' } },
        })
        const elapsed = Date.now() - startedAt

        // THEN: it waits no longer than one attempt's timeout, not the whole
        // series of retries, and the return is saved
        expect(back.status()).toBe(201)
        expect(elapsed).toBeLessThan(6000)
        const saved = await executeQuery('SELECT reason FROM returns WHERE reference = $1', [
          'RET-2209',
        ])
        expect(saved.rows).toEqual([{ reason: 'Arrived damaged' }])

        // AND: the delivery it names is still owed, and is attempted again in the background
        const returnDelivery = back.headers()[DELIVERY_IDS_HEADER]
        expect(returnDelivery).toBeDefined()
        const owed = await executeQuery('SELECT status FROM system.webhook_outbox WHERE id = $1', [
          returnDelivery,
        ])
        expect(owed.rows).toEqual([{ status: 'pending' }])
        await expect
          .poll(() => returnsPartner.deliveryIds().filter((id) => id === returnDelivery).length, {
            timeout: 15_000,
          })
          .toBeGreaterThanOrEqual(2)
      } finally {
        await returnsPartner.stop()
        await fulfilment.stop()
      }
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-075: one sweep attempts at most 25 deliveries of one webhook, so a backlog of 110 orders owed to a partner that is down leaves room for another webhook due in the same sweep',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, executeQuery }) => {
      const fulfilment = await startFulfilmentReceiver()
      const accounting = await startFulfilmentReceiver()
      try {
        // GIVEN: a shop forwarding orders to a fulfilment partner that is down,
        // and refunds to its accounting system, each asking ten minutes when refused
        await startServerWithSchema({
          name: 'fulfilment-shop',
          auth: { strategies: [{ type: 'emailAndPassword' as const }] },
          tables: [
            {
              id: 1,
              name: 'orders',
              fields: [
                { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
                { id: 2, name: 'total', type: 'decimal' as const },
              ],
              webhooks: [
                {
                  name: 'fulfilment',
                  url: fulfilment.url,
                  events: ['create' as const],
                  enabled: true,
                  retry: THREE_RETRIES,
                },
              ],
            },
            {
              id: 2,
              name: 'refunds',
              fields: [
                { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
                { id: 2, name: 'amount', type: 'decimal' as const },
              ],
              webhooks: [
                {
                  name: 'accounting',
                  url: accounting.url,
                  events: ['create' as const],
                  enabled: true,
                  retry: THREE_RETRIES,
                },
              ],
            },
          ],
        })
        await createAuthenticatedUser({
          email: 'camille@fulfilment-shop.example',
          password: 'Pass123!',
        })

        // AND: a day of sales imported while the partner was down: 110 orders,
        // each delivery attempted once and kept for later
        const imported = await request.post('/api/tables/orders/records/batch', {
          data: {
            records: Array.from({ length: 110 }, (_, index) => ({
              reference: `ORD-${String(20_000 + index)}`,
              total: 40 + index,
            })),
          },
        })
        expect(imported.ok()).toBe(true)
        // AND: one refund whose delivery failed during a brief accounting outage
        const refund = await request.post('/api/tables/refunds/records', {
          data: { fields: { reference: 'REF-0412', amount: 58 } },
        })
        expect(refund.status()).toBe(201)
        // The write queues at most 100 deliveries of one webhook in the server; the
        // rest are taken from the outbox as the queue drains, with no sweep
        await expect
          .poll(
            async () =>
              (
                await executeQuery(
                  `SELECT id FROM system.webhook_outbox
                    WHERE status = 'pending' AND attempt_count >= 1`
                )
              ).rows.length,
            { timeout: 30_000 }
          )
          .toBe(111)
        const backlog = new Set(await outboxIdsOf(executeQuery, 'fulfilment'))
        const [refundDelivery] = await outboxIdsOf(executeQuery, 'accounting')
        expect(backlog.size).toBe(110)

        // AND: accounting is back, and every kept delivery is due, the orders
        // owed for longer than the refund
        accounting.comeBack()
        await executeQuery(
          'UPDATE system.webhook_outbox SET next_attempt_at = $1 WHERE webhook_name = $2',
          [new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(), 'fulfilment']
        )
        await executeQuery(
          'UPDATE system.webhook_outbox SET next_attempt_at = $1 WHERE webhook_name = $2',
          [new Date(Date.now() - 60 * 60 * 1000).toISOString(), 'accounting']
        )

        // WHEN: one sweep runs
        const report = await sweepOutbox(request)

        // THEN: the refund is delivered in that very sweep
        expect(report.delivered).toContain(refundDelivery)
        await expect.poll(() => acceptedFor(accounting, 'REF-0412')).toBe(1)

        // AND: the fulfilment backlog took no more than 25 of its attempts, and still got some
        const attemptedOrders = [...report.delivered, ...report.retrying, ...report.dead].filter(
          (id) => backlog.has(id)
        )
        expect(attemptedOrders.length).toBeGreaterThanOrEqual(1)
        expect(attemptedOrders.length).toBeLessThanOrEqual(25)
      } finally {
        await accounting.stop()
        await fulfilment.stop()
      }
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-076: a burst of 110 deliveries to one webhook keeps at most 100 of them waiting in the server, logs the webhook, its table and how many it left in the outbox, and every one is then delivered exactly once',
    { tag: ['@spec', '@domain:tables'] },
    async ({
      startServerWithSchema,
      createAuthenticatedUser,
      request,
      executeQuery,
      serverOutput,
    }) => {
      const receiver = await startFulfilmentReceiver()
      try {
        // GIVEN: A shop forwarding orders to a fulfilment partner that is down,
        // on a server whose log the test reads (a spawned one)
        await startServerWithSchema(fulfilmentShopApp(receiver.url, THREE_RETRIES), {
          mode: 'spawn',
        })
        await createAuthenticatedUser({
          email: 'camille@fulfilment-shop.example',
          password: 'Pass123!',
        })
        const references = Array.from({ length: 110 }, (_, index) =>
          String(30_000 + index).padStart(5, '0')
        ).map((suffix) => `ORD-${suffix}`)

        // WHEN: A day of sales lands in one write: 110 orders, one delivery each
        const imported = await request.post('/api/tables/orders/records/batch', {
          data: {
            records: references.map((reference, index) => ({
              reference,
              customer: 'Quincaillerie Roux',
              total: 40 + index,
            })),
          },
        })
        expect(imported.ok()).toBe(true)

        // THEN: The server says the webhook's queue was full and how many it left in the outbox
        const queueFull =
          /\[webhooks\] delivery queue full for webhook "fulfilment" on table "orders": 100 deliveries queued, (\d+) left in the outbox/
        await expect.poll(() => serverOutput(), { timeout: 15_000 }).toMatch(queueFull)
        const leftInOutbox = Number(queueFull.exec(serverOutput())?.[1])
        expect(leftInOutbox).toBeGreaterThanOrEqual(1)
        expect(leftInOutbox).toBeLessThanOrEqual(10)

        // AND: Every delivery is still owed: one recorded delivery per order, none lost
        expect(await outboxIdsOf(executeQuery, 'fulfilment')).toHaveLength(110)

        // WHEN: The partner is back, every owed delivery is due, and the sweep runs until it has nothing left
        await expect
          .poll(
            async () =>
              (
                await executeQuery(
                  `SELECT id FROM system.webhook_outbox
                    WHERE webhook_name = 'fulfilment' AND attempt_count >= 1`
                )
              ).rows.length,
            { timeout: 30_000 }
          )
          .toBeGreaterThanOrEqual(100)
        receiver.comeBack()
        await executeQuery(
          "UPDATE system.webhook_outbox SET next_attempt_at = $1 WHERE webhook_name = 'fulfilment' AND status = 'pending'",
          [new Date(Date.now() - 60 * 60 * 1000).toISOString()]
        )
        await expect
          .poll(
            async () => {
              await sweepOutbox(request)
              return references.filter((reference) => acceptedFor(receiver, reference) >= 1).length
            },
            { timeout: 60_000, intervals: [500] }
          )
          .toBe(110)

        // THEN: The partner accepted every order exactly once
        for (const reference of references) {
          expect(acceptedFor(receiver, reference), reference).toBe(1)
        }
      } finally {
        await receiver.stop()
      }
    }
  )

  test(
    'APP-TABLES-WEBHOOKS-077: a burst of 300 deliveries to one webhook whose receiver answers at once is delivered in full, each exactly once, within 20 seconds and without waiting for the sweep',
    { tag: ['@spec', '@domain:tables'] },
    async ({ startServerWithSchema, createAuthenticatedUser, request, executeQuery }) => {
      const carrier = await startFulfilmentReceiver()
      carrier.comeBack()
      try {
        // GIVEN: A warehouse that books a carrier pickup for every parcel it registers,
        // the carrier answering every booking at once
        await startServerWithSchema({
          name: 'warehouse',
          auth: { strategies: [{ type: 'emailAndPassword' as const }] },
          tables: [
            {
              id: 1,
              name: 'parcels',
              fields: [
                { id: 1, name: 'reference', type: 'single-line-text' as const, required: true },
                { id: 2, name: 'weight', type: 'decimal' as const },
              ],
              webhooks: [
                {
                  name: 'carrier',
                  url: carrier.url,
                  events: ['create' as const],
                  enabled: true,
                },
              ],
            },
          ],
        })
        await createAuthenticatedUser({
          email: 'ines@warehouse.example',
          password: 'Pass123!',
        })
        const references = Array.from(
          { length: 300 },
          (_, index) => `PCL-${String(70_000 + index)}`
        )

        // WHEN: A morning's 300 parcels land in one write, three times the server's queue
        const imported = await request.post('/api/tables/parcels/records/batch', {
          data: {
            records: references.map((reference, index) => ({
              reference,
              weight: 1 + (index % 20),
            })),
          },
        })
        expect(imported.ok()).toBe(true)

        // THEN: The carrier has accepted every parcel within 20 seconds, a third of the
        // one-minute sweep interval, and the test never runs the sweep
        await expect
          .poll(
            () => references.filter((reference) => acceptedFor(carrier, reference) >= 1).length,
            { timeout: 20_000, intervals: [250] }
          )
          .toBe(300)

        // AND: Each parcel was booked exactly once
        for (const reference of references) {
          expect(acceptedFor(carrier, reference), reference).toBe(1)
        }

        // AND: Nothing is still owed to the carrier
        const owed = await executeQuery(
          `SELECT id FROM system.webhook_outbox
            WHERE webhook_name = 'carrier' AND status = 'pending'`
        )
        expect(owed.rows).toHaveLength(0)
      } finally {
        await carrier.stop()
      }
    }
  )

  // ============================================================================
  // REGRESSION TEST (@regression)
  // ONE test walking the outbox end to end on one in-test fulfilment receiver:
  // each story boots its own shop on a fresh database (a clean outbox and
  // account), so it reboots with `freshDatabase`; each step's orders carry their own references.
  // Generated from 13 @spec tests (APP-TABLES-WEBHOOKS-060 to -067, -073 to -077).
  // ============================================================================

  test(
    'APP-TABLES-WEBHOOKS-REGRESSION-7: a delivery outlives an outage and a restart, keeps one id, waits what the receiver asks, dies after its retries, and leaves with an erased user',
    { tag: ['@regression', '@domain:tables'] },
    async ({
      page,
      startServerWithSchema,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
      request,
      executeQuery,
      serverOutput,
    }) => {
      const receiver = await startFulfilmentReceiver()
      try {
        // ── Story 1: the partner asks for ten minutes — outage, delivery id, restart
        {
          const app = fulfilmentShopApp(receiver.url, THREE_RETRIES)

          await test.step('Setup: boot the shop with its fulfilment partner down', async () => {
            await startServerWithSchema(app)
            await createAuthenticatedUser({
              email: 'camille@fulfilment-shop.example',
              password: 'Pass123!',
            })
          })

          await test.step('APP-TABLES-WEBHOOKS-060: a delivery failed during an outage is swept once the receiver is back', async () => {
            await placeOrder(request, executeQuery, {
              reference: 'ORD-1042',
              customer: 'Atelier Moreau',
              total: 249,
            })
            expect(attemptsFor(receiver, 'ORD-1042').map((attempt) => attempt.answered)).toEqual([
              503,
            ])
            const parked = await outboxRowFor(executeQuery, 'ORD-1042')
            expect(parked.status).toBe('pending')
            expect(Number(parked.attempt_count)).toBe(1)
            receiver.comeBack()
            await makeDue(executeQuery, parked.id)
            await sweepOutbox(request)
            await expect.poll(() => acceptedFor(receiver, 'ORD-1042')).toBe(1)
            expect((await outboxRowFor(executeQuery, 'ORD-1042')).status).toBe('delivered')
            const logged = await executeQuery(
              'SELECT status, attempt_count FROM _webhook_deliveries WHERE delivery_id = $1',
              [parked.id]
            )
            expect(logged.rows).toHaveLength(1)
            expect(logged.rows[0]?.status).toBe('success')
            await makeDue(executeQuery, parked.id)
            await sweepOutbox(request)
            expect(acceptedFor(receiver, 'ORD-1042')).toBe(1)
          })

          await test.step('APP-TABLES-WEBHOOKS-062: every attempt of a delivery carries its one delivery id', async () => {
            receiver.goDown()
            await placeOrder(request, executeQuery, {
              reference: 'ORD-3105',
              customer: 'Fleurs Garnier',
              total: 86,
            })
            const first = await outboxRowFor(executeQuery, 'ORD-3105')
            receiver.comeBack()
            await makeDue(executeQuery, first.id)
            await sweepOutbox(request)
            await expect.poll(() => acceptedFor(receiver, 'ORD-3105')).toBe(1)
            await placeOrder(request, executeQuery, {
              reference: 'ORD-3106',
              customer: 'Librairie Collet',
              total: 42,
            })
            await expect.poll(() => acceptedFor(receiver, 'ORD-3106')).toBe(1)
            const retried = attemptsFor(receiver, 'ORD-3105')
            expect(retried.map((attempt) => attempt.deliveryId)).toEqual([first.id, first.id])
            const second = attemptsFor(receiver, 'ORD-3106')
            expect(second[0]?.deliveryId).toBe((await outboxRowFor(executeQuery, 'ORD-3106')).id)
            expect(second[0]?.deliveryId).not.toBe(first.id)
          })

          await test.step('APP-TABLES-WEBHOOKS-061: a delivery parked before a restart is delivered once after it', async () => {
            receiver.goDown()
            await placeOrder(request, executeQuery, {
              reference: 'ORD-2077',
              customer: 'Garage Lemaire',
              total: 1180,
            })
            const parked = await outboxRowFor(executeQuery, 'ORD-2077')
            // Re-boot: the parked delivery is redelivered after a restart
            await startServerWithSchema(app)
            const survived = await outboxRowFor(executeQuery, 'ORD-2077')
            expect(survived.id).toBe(parked.id)
            expect(survived.status).toBe('pending')
            receiver.comeBack()
            await makeDue(executeQuery, parked.id)
            await sweepOutbox(request)
            await expect.poll(() => acceptedFor(receiver, 'ORD-2077')).toBe(1)
            await makeDue(executeQuery, parked.id)
            await sweepOutbox(request)
            expect(acceptedFor(receiver, 'ORD-2077')).toBe(1)
          })
        }

        // ── Story 2: the partner asks for ten, then twenty minutes
        {
          await test.step('APP-TABLES-WEBHOOKS-063: a parked retry waits as long as the receiver last asked', async () => {
            receiver.goDown()
            // Re-boot on a fresh database: the same shop, a clean outbox and account
            await startServerWithSchema(fulfilmentShopApp(receiver.url, THREE_RETRIES), {
              freshDatabase: true,
            })
            await createAuthenticatedUser({
              email: 'camille@fulfilment-shop.example',
              password: 'Pass123!',
            })
            const placedAt = Date.now()
            await placeOrder(request, executeQuery, {
              reference: 'ORD-4410',
              customer: 'Traiteur Diallo',
              total: 512,
            })
            const parked = await outboxRowFor(executeQuery, 'ORD-4410')
            const firstWait = epochMs(parked.next_attempt_at) - placedAt
            expect(firstWait).toBeGreaterThan(9 * 60 * 1000)
            expect(firstWait).toBeLessThan(11 * 60 * 1000)
            await sweepOutbox(request)
            expect(attemptsFor(receiver, 'ORD-4410')).toHaveLength(1)
            receiver.askToWait(20 * 60)
            await makeDue(executeQuery, parked.id)
            const sweptAt = Date.now()
            await sweepOutbox(request)
            await expect.poll(() => attemptsFor(receiver, 'ORD-4410').length).toBe(2)
            receiver.askToWait(PARKING_WAIT_SECONDS)
            const rescheduled = await outboxRowFor(executeQuery, 'ORD-4410')
            expect(Number(rescheduled.attempt_count)).toBe(2)
            const secondWait = epochMs(rescheduled.next_attempt_at) - sweptAt
            expect(secondWait).toBeGreaterThan(19 * 60 * 1000)
            expect(secondWait).toBeLessThan(21 * 60 * 1000)
          })
        }

        // ── Story 3: two retries, then dead
        {
          await test.step('APP-TABLES-WEBHOOKS-064: a delivery failing 1 + maxAttempts times is dead and logged once', async () => {
            receiver.goDown()
            await startServerWithSchema(fulfilmentShopApp(receiver.url, { maxAttempts: 2 }), {
              freshDatabase: true,
            })
            await createAuthenticatedUser({
              email: 'camille@fulfilment-shop.example',
              password: 'Pass123!',
            })
            await placeOrder(request, executeQuery, {
              reference: 'ORD-5003',
              customer: 'Patisserie Leroy',
              total: 64,
            })
            const parked = await outboxRowFor(executeQuery, 'ORD-5003')
            await makeDue(executeQuery, parked.id)
            await sweepOutbox(request)
            await expect.poll(() => attemptsFor(receiver, 'ORD-5003').length).toBe(2)
            expect((await outboxRowFor(executeQuery, 'ORD-5003')).status).toBe('pending')
            await makeDue(executeQuery, parked.id)
            await sweepOutbox(request)
            await expect
              .poll(async () => (await outboxRowFor(executeQuery, 'ORD-5003')).status)
              .toBe('dead')
            const logged = await executeQuery(
              'SELECT status, attempt_count FROM _webhook_deliveries WHERE delivery_id = $1',
              [parked.id]
            )
            expect(logged.rows).toHaveLength(1)
            expect(logged.rows[0]?.status).toBe('failed')
            expect(Number(logged.rows[0]?.attempt_count)).toBe(3)
            receiver.comeBack()
            await makeDue(executeQuery, parked.id)
            await sweepOutbox(request)
            expect(attemptsFor(receiver, 'ORD-5003')).toHaveLength(3)
            expect(acceptedFor(receiver, 'ORD-5003')).toBe(0)
          })
        }

        // ── Story 4: erasure takes her pending deliveries with her
        {
          await test.step('APP-TABLES-WEBHOOKS-065: erasing a user removes her pending deliveries, a bystander one is still sent', async () => {
            receiver.goDown()
            await startServerWithSchema(fulfilmentShopApp(receiver.url, THREE_RETRIES), {
              freshDatabase: true,
            })
            await createAuthenticatedAdmin({
              email: 'operator@fulfilment-shop.example',
              password: 'Operator123!',
            })
            await placeOrder(request, executeQuery, {
              reference: 'ORD-6001',
              customer: 'Garage Lemaire',
              total: 310,
            })
            const zoe = await createAuthenticatedUser({
              email: 'zoe@fulfilment-shop.example',
              password: 'DeletePassword123!',
              name: 'Zoé Subject',
            })
            await placeOrder(request, executeQuery, {
              reference: 'ORD-6002',
              customer: 'Zoé Subject',
              total: 75,
            })
            const bystander = await outboxRowFor(executeQuery, 'ORD-6001')
            const hers = await outboxRowFor(executeQuery, 'ORD-6002')
            expect(
              (await request.post('/api/account/delete', { data: { confirm: true } })).status()
            ).toBe(202)
            await executeQuery(
              `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = $1`,
              [zoe.user.id]
            )
            const purge = await request.post('/api/account/purge-due', {
              headers: INTERNAL_SCHEDULER_HEADERS,
            })
            expect(purge.status()).toBe(200)
            const remaining = await executeQuery(
              'SELECT id FROM system.webhook_outbox WHERE id = $1',
              [hers.id]
            )
            expect(remaining.rows).toEqual([])
            receiver.comeBack()
            await makeDue(executeQuery, bystander.id)
            await sweepOutbox(request)
            await expect.poll(() => acceptedFor(receiver, 'ORD-6001')).toBe(1)
            expect(acceptedFor(receiver, 'ORD-6002')).toBe(0)
          })
        }

        // ── Story 5: seven days of retention, the delivery log included
        {
          const app = fulfilmentShopApp(receiver.url, THREE_RETRIES)

          await test.step('APP-TABLES-WEBHOOKS-066: the retention sweep deletes a week-old delivery with its log row, and orphan log rows older than a week', async () => {
            receiver.comeBack()
            await startServerWithSchema(app, { freshDatabase: true })
            await createAuthenticatedUser({
              email: 'camille@fulfilment-shop.example',
              password: 'Pass123!',
            })
            await placeOrder(request, executeQuery, {
              reference: 'ORD-7001',
              customer: 'Atelier Moreau',
              total: 129,
            })
            await placeOrder(request, executeQuery, {
              reference: 'ORD-7002',
              customer: 'Garage Lemaire',
              total: 58,
            })
            const old = await outboxRowFor(executeQuery, 'ORD-7001')
            const recent = await outboxRowFor(executeQuery, 'ORD-7002')
            await settledDaysAgo(executeQuery, old.id, 8)
            await settledDaysAgo(executeQuery, recent.id, 6)
            await insertPreOutboxLogRow(executeQuery, {
              reference: 'ORD-0099',
              receiverUrl: receiver.url,
              days: 9,
            })
            await insertPreOutboxLogRow(executeQuery, {
              reference: 'ORD-0100',
              receiverUrl: receiver.url,
              days: 2,
            })
            expect(await logRowsOf(executeQuery, old.id)).toHaveLength(1)
            await sweepOutbox(request)
            expect(await logRowsOf(executeQuery, old.id)).toEqual([])
            expect(await logRowsNaming(executeQuery, 'ORD-0099')).toEqual([])
            expect(await logRowsOf(executeQuery, recent.id)).toHaveLength(1)
            expect(await logRowsNaming(executeQuery, 'ORD-0100')).toHaveLength(1)
          })

          await test.step('APP-TABLES-WEBHOOKS-067: erasing a user after her deliveries settled more than seven days ago leaves no log row naming her', async () => {
            await startServerWithSchema(app, { freshDatabase: true })
            await createAuthenticatedAdmin({
              email: 'operator@fulfilment-shop.example',
              password: 'Operator123!',
            })
            const zoe = await createAuthenticatedUser({
              email: 'zoe@fulfilment-shop.example',
              password: 'DeletePassword123!',
              name: 'Zoé Subject',
            })
            await placeOrder(request, executeQuery, {
              reference: 'ORD-8002',
              customer: 'Zoé Subject',
              total: 95,
            })
            const hers = await outboxRowFor(executeQuery, 'ORD-8002')
            expect(await logRowsNaming(executeQuery, 'Zoé Subject')).toHaveLength(1)
            expect(
              (await request.post('/api/account/delete', { data: { confirm: true } })).status()
            ).toBe(202)
            await settledDaysAgo(executeQuery, hers.id, 8)
            // Re-boot: the outbox retention sweep runs at boot
            await startServerWithSchema(app)
            await expect
              .poll(
                async () =>
                  (
                    await executeQuery('SELECT id FROM system.webhook_outbox WHERE id = $1', [
                      hers.id,
                    ])
                  ).rows.length
              )
              .toBe(0)
            await executeQuery(
              `UPDATE auth.user SET "scheduledErasureAt" = now() - INTERVAL '1 day' WHERE id = $1`,
              [zoe.user.id]
            )
            const purge = await request.post('/api/account/purge-due', {
              headers: INTERNAL_SCHEDULER_HEADERS,
            })
            expect(purge.status()).toBe(200)
            expect(await logRowsOf(executeQuery, hers.id)).toEqual([])
            expect(await logRowsNaming(executeQuery, 'Zoé Subject')).toEqual([])
          })
        }

        // ── Story 6: the write answers before its deliveries (each step reboots fresh)
        {
          await test.step('APP-TABLES-WEBHOOKS-073: a return recorded while the returns partner hangs answers at once with the record saved and names its delivery, whose id the partner then receives', async () => {
            const fulfilment = await startFulfilmentReceiver()
            const returnsPartner = await startHangingReceiver()
            try {
              // GIVEN: the returns desk, its returns partner's server hanging on every
              // request, and the default retry policy (one attempt waits up to three
              // seconds for an answer, then three retries follow)
              await startServerWithSchema(returnsDeskApp(fulfilment.url, returnsPartner.url), {
                freshDatabase: true,
              })
              await createAuthenticatedUser({
                email: 'nadia@returns-desk.example',
                password: 'ReturnsDesk123!',
              })

              // WHEN: a return is recorded
              const startedAt = Date.now()
              const response = await request.post('/api/tables/returns/records', {
                data: { fields: { reference: 'RET-2208', reason: 'Wrong size' } },
              })
              const elapsed = Date.now() - startedAt

              // THEN: the write answers as soon as it is saved, without waiting for
              // even one attempt at the hanging partner
              expect(response.status()).toBe(201)
              expect(elapsed).toBeLessThan(1500)
              const saved = await executeQuery('SELECT reason FROM returns WHERE reference = $1', [
                'RET-2208',
              ])
              expect(saved.rows).toEqual([{ reason: 'Wrong size' }])

              // AND: it names the one delivery it recorded, the outbox row owed for it
              const owed = await outboxIdsOf(executeQuery, 'returns-partner')
              expect(owed).toHaveLength(1)
              expect(response.headers()[DELIVERY_IDS_HEADER]).toBe(owed[0])

              // AND: the partner receives that delivery afterwards, under the same id
              await expect.poll(() => returnsPartner.deliveryIds()[0]).toBe(owed[0])

              // AND (control): a write no webhook watches names no delivery
              const customer = await request.post('/api/tables/customers/records', {
                data: { fields: { name: 'Hélène Vasseur' } },
              })
              expect(customer.status()).toBe(201)
              expect(customer.headers()[DELIVERY_IDS_HEADER]).toBeUndefined()
            } finally {
              await returnsPartner.stop()
              await fulfilment.stop()
            }
          })

          await test.step('APP-TABLES-WEBHOOKS-074: a write sent with X-Sovrium-Await-Deliveries waits for its deliveries to be answered, and against a partner that never answers it still answers once one attempt has timed out, the delivery going on in the background', async () => {
            const fulfilment = await startSlowReceiver(800)
            const returnsPartner = await startHangingReceiver()
            try {
              // GIVEN: the returns desk, a fulfilment partner that answers each order
              // after 800 ms, and a returns partner whose server hangs
              await startServerWithSchema(returnsDeskApp(fulfilment.url, returnsPartner.url), {
                freshDatabase: true,
              })
              await createAuthenticatedUser({
                email: 'nadia@returns-desk.example',
                password: 'ReturnsDesk123!',
              })
              const cookie = await sessionCookieOf(page)

              // WHEN: an order is recorded by a client that asks to wait for its deliveries
              const order = await request.post('/api/tables/orders/records', {
                headers: { cookie, [AWAIT_DELIVERIES_HEADER]: 'true' },
                data: { fields: { reference: 'ORD-9310', customer: 'Atelier Moreau', total: 212 } },
              })

              // THEN: by the time it answers, the partner has answered the delivery it
              // names, and the outbox already holds it delivered
              expect(order.status()).toBe(201)
              const orderDelivery = order.headers()[DELIVERY_IDS_HEADER]
              expect(orderDelivery).toBeDefined()
              expect(fulfilment.answeredIds()).toEqual([orderDelivery])
              const delivered = await executeQuery(
                'SELECT status FROM system.webhook_outbox WHERE id = $1',
                [orderDelivery]
              )
              expect(delivered.rows).toEqual([{ status: 'delivered' }])

              // WHEN: a return is recorded the same way, its partner hanging
              const startedAt = Date.now()
              const back = await request.post('/api/tables/returns/records', {
                headers: { cookie, [AWAIT_DELIVERIES_HEADER]: 'true' },
                data: { fields: { reference: 'RET-2209', reason: 'Arrived damaged' } },
              })
              const elapsed = Date.now() - startedAt

              // THEN: it waits no longer than one attempt's timeout, not the whole
              // series of retries, and the return is saved
              expect(back.status()).toBe(201)
              expect(elapsed).toBeLessThan(6000)
              const saved = await executeQuery('SELECT reason FROM returns WHERE reference = $1', [
                'RET-2209',
              ])
              expect(saved.rows).toEqual([{ reason: 'Arrived damaged' }])

              // AND: the delivery it names is still owed, and is attempted again in the background
              const returnDelivery = back.headers()[DELIVERY_IDS_HEADER]
              expect(returnDelivery).toBeDefined()
              const owed = await executeQuery(
                'SELECT status FROM system.webhook_outbox WHERE id = $1',
                [returnDelivery]
              )
              expect(owed.rows).toEqual([{ status: 'pending' }])
              await expect
                .poll(
                  () => returnsPartner.deliveryIds().filter((id) => id === returnDelivery).length,
                  {
                    timeout: 15_000,
                  }
                )
                .toBeGreaterThanOrEqual(2)
            } finally {
              await returnsPartner.stop()
              await fulfilment.stop()
            }
          })

          await test.step('APP-TABLES-WEBHOOKS-075: one sweep attempts at most 25 deliveries of one webhook, so a backlog of 110 orders owed to a partner that is down leaves room for another webhook due in the same sweep', async () => {
            const fulfilment = await startFulfilmentReceiver()
            const accounting = await startFulfilmentReceiver()
            try {
              // GIVEN: a shop forwarding orders to a fulfilment partner that is down,
              // and refunds to its accounting system, each asking ten minutes when refused
              await startServerWithSchema(
                {
                  name: 'fulfilment-shop',
                  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
                  tables: [
                    {
                      id: 1,
                      name: 'orders',
                      fields: [
                        {
                          id: 1,
                          name: 'reference',
                          type: 'single-line-text' as const,
                          required: true,
                        },
                        { id: 2, name: 'total', type: 'decimal' as const },
                      ],
                      webhooks: [
                        {
                          name: 'fulfilment',
                          url: fulfilment.url,
                          events: ['create' as const],
                          enabled: true,
                          retry: THREE_RETRIES,
                        },
                      ],
                    },
                    {
                      id: 2,
                      name: 'refunds',
                      fields: [
                        {
                          id: 1,
                          name: 'reference',
                          type: 'single-line-text' as const,
                          required: true,
                        },
                        { id: 2, name: 'amount', type: 'decimal' as const },
                      ],
                      webhooks: [
                        {
                          name: 'accounting',
                          url: accounting.url,
                          events: ['create' as const],
                          enabled: true,
                          retry: THREE_RETRIES,
                        },
                      ],
                    },
                  ],
                },
                { freshDatabase: true }
              )
              await createAuthenticatedUser({
                email: 'camille@fulfilment-shop.example',
                password: 'Pass123!',
              })

              // AND: a day of sales imported while the partner was down: 110 orders,
              // each delivery attempted once and kept for later
              const imported = await request.post('/api/tables/orders/records/batch', {
                data: {
                  records: Array.from({ length: 110 }, (_, index) => ({
                    reference: `ORD-${String(20_000 + index)}`,
                    total: 40 + index,
                  })),
                },
              })
              expect(imported.ok()).toBe(true)
              // AND: one refund whose delivery failed during a brief accounting outage
              const refund = await request.post('/api/tables/refunds/records', {
                data: { fields: { reference: 'REF-0412', amount: 58 } },
              })
              expect(refund.status()).toBe(201)
              // The write queues at most 100 deliveries of one webhook in the server; the
              // rest are taken from the outbox as the queue drains, with no sweep
              await expect
                .poll(
                  async () =>
                    (
                      await executeQuery(
                        `SELECT id FROM system.webhook_outbox
                          WHERE status = 'pending' AND attempt_count >= 1`
                      )
                    ).rows.length,
                  { timeout: 30_000 }
                )
                .toBe(111)
              const backlog = new Set(await outboxIdsOf(executeQuery, 'fulfilment'))
              const [refundDelivery] = await outboxIdsOf(executeQuery, 'accounting')
              expect(backlog.size).toBe(110)

              // AND: accounting is back, and every kept delivery is due, the orders
              // owed for longer than the refund
              accounting.comeBack()
              await executeQuery(
                'UPDATE system.webhook_outbox SET next_attempt_at = $1 WHERE webhook_name = $2',
                [new Date(Date.now() - 2 * 60 * 60 * 1000).toISOString(), 'fulfilment']
              )
              await executeQuery(
                'UPDATE system.webhook_outbox SET next_attempt_at = $1 WHERE webhook_name = $2',
                [new Date(Date.now() - 60 * 60 * 1000).toISOString(), 'accounting']
              )

              // WHEN: one sweep runs
              const report = await sweepOutbox(request)

              // THEN: the refund is delivered in that very sweep
              expect(report.delivered).toContain(refundDelivery)
              await expect.poll(() => acceptedFor(accounting, 'REF-0412')).toBe(1)

              // AND: the fulfilment backlog took no more than 25 of its attempts, and still got some
              const attemptedOrders = [
                ...report.delivered,
                ...report.retrying,
                ...report.dead,
              ].filter((id) => backlog.has(id))
              expect(attemptedOrders.length).toBeGreaterThanOrEqual(1)
              expect(attemptedOrders.length).toBeLessThanOrEqual(25)
            } finally {
              await accounting.stop()
              await fulfilment.stop()
            }
          })

          await test.step('APP-TABLES-WEBHOOKS-076: a burst of 110 deliveries to one webhook keeps at most 100 waiting in the server, logs how many it left in the outbox, and every one is then delivered exactly once', async () => {
            const partner = await startFulfilmentReceiver()
            try {
              // GIVEN: a shop whose fulfilment partner is down, on a server whose log the step reads
              await startServerWithSchema(fulfilmentShopApp(partner.url, THREE_RETRIES), {
                freshDatabase: true,
                mode: 'spawn',
              })
              await createAuthenticatedUser({
                email: 'camille@fulfilment-shop.example',
                password: 'Pass123!',
              })
              const references = Array.from(
                { length: 110 },
                (_, index) => `ORD-${String(40_000 + index)}`
              )

              // WHEN: 110 orders land in one write
              const imported = await request.post('/api/tables/orders/records/batch', {
                data: {
                  records: references.map((reference, index) => ({
                    reference,
                    customer: 'Quincaillerie Roux',
                    total: 40 + index,
                  })),
                },
              })
              expect(imported.ok()).toBe(true)

              // THEN: the server logs the full queue and how many it left in the outbox
              const queueFull =
                /\[webhooks\] delivery queue full for webhook "fulfilment" on table "orders": 100 deliveries queued, (\d+) left in the outbox/
              await expect.poll(() => serverOutput(), { timeout: 15_000 }).toMatch(queueFull)
              expect(await outboxIdsOf(executeQuery, 'fulfilment')).toHaveLength(110)

              // AND: once the partner is back and every delivery is due, the sweep delivers each once
              await expect
                .poll(
                  async () =>
                    (
                      await executeQuery(
                        `SELECT id FROM system.webhook_outbox
                          WHERE webhook_name = 'fulfilment' AND attempt_count >= 1`
                      )
                    ).rows.length,
                  { timeout: 30_000 }
                )
                .toBeGreaterThanOrEqual(100)
              partner.comeBack()
              await executeQuery(
                "UPDATE system.webhook_outbox SET next_attempt_at = $1 WHERE webhook_name = 'fulfilment' AND status = 'pending'",
                [new Date(Date.now() - 60 * 60 * 1000).toISOString()]
              )
              await expect
                .poll(
                  async () => {
                    await sweepOutbox(request)
                    return references.filter((reference) => acceptedFor(partner, reference) >= 1)
                      .length
                  },
                  { timeout: 60_000, intervals: [500] }
                )
                .toBe(110)
              for (const reference of references) {
                expect(acceptedFor(partner, reference), reference).toBe(1)
              }
            } finally {
              await partner.stop()
            }
          })

          await test.step('APP-TABLES-WEBHOOKS-077: a burst of 300 deliveries to one webhook whose receiver answers at once is delivered in full, each exactly once, within 20 seconds and without waiting for the sweep', async () => {
            const carrier = await startFulfilmentReceiver()
            carrier.comeBack()
            try {
              // GIVEN: a warehouse that books a carrier pickup for every parcel, the carrier answering at once
              await startServerWithSchema(
                {
                  name: 'warehouse',
                  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
                  tables: [
                    {
                      id: 1,
                      name: 'parcels',
                      fields: [
                        {
                          id: 1,
                          name: 'reference',
                          type: 'single-line-text' as const,
                          required: true,
                        },
                        { id: 2, name: 'weight', type: 'decimal' as const },
                      ],
                      webhooks: [
                        {
                          name: 'carrier',
                          url: carrier.url,
                          events: ['create' as const],
                          enabled: true,
                        },
                      ],
                    },
                  ],
                },
                { freshDatabase: true }
              )
              await createAuthenticatedUser({
                email: 'ines@warehouse.example',
                password: 'Pass123!',
              })
              const references = Array.from(
                { length: 300 },
                (_, index) => `PCL-${String(70_000 + index)}`
              )

              // WHEN: 300 parcels land in one write, three times the server's queue
              const imported = await request.post('/api/tables/parcels/records/batch', {
                data: {
                  records: references.map((reference, index) => ({
                    reference,
                    weight: 1 + (index % 20),
                  })),
                },
              })
              expect(imported.ok()).toBe(true)

              // THEN: the carrier accepted every parcel within 20 seconds, with no sweep run
              await expect
                .poll(
                  () =>
                    references.filter((reference) => acceptedFor(carrier, reference) >= 1).length,
                  { timeout: 20_000, intervals: [250] }
                )
                .toBe(300)
              for (const reference of references) {
                expect(acceptedFor(carrier, reference), reference).toBe(1)
              }
              const owed = await executeQuery(
                `SELECT id FROM system.webhook_outbox
                  WHERE webhook_name = 'carrier' AND status = 'pending'`
              )
              expect(owed.rows).toHaveLength(0)
            } finally {
              await carrier.stop()
            }
          })
        }
      } finally {
        await receiver.stop()
      }
    }
  )
})
