/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * E2E specs: one PostgreSQL connection budget per instance.
 *
 * Source story: docs/user-stories/as-developer/infrastructure/default-database-provider.md
 *   (US-INFRASTRUCTURE-DEFAULT-DATABASE-PROVIDER-005)
 * Decision: docs/user-stories/decisions.md DEC-419
 * Schema:
 *   - Pool size — src/domain/models/process-env/database/database-dialect.ts
 *     (`resolveDatabasePoolMax`)
 *
 * What these pin: `DATABASE_POOL_MAX` is the number of PostgreSQL connections
 * ONE instance may hold at any instant — not the size of one pool among
 * several. An operator sizes a role's `CONNECTION LIMIT` (or a shared server's
 * `max_connections`) from that number, so a process that opens more than it
 * says cannot be restarted under a limit it fits in steady state.
 *
 * What the number has to cover:
 * - The bytea storage check queries the database BEFORE migrations run the
 *   runtime-settings probe, so a main pool built then and rebuilt afterwards must not
 *   leave the first one open: Bun's driver opens every `max` connection on the first
 *   query.
 * - The migration and schema-initialisation clients take the driver's default of 10 unless
 *   they are built with a size.
 *
 * How connections are counted. Each spec boots against a database it creates itself
 * (`createEmptyDatabase`) through `rawDatabaseUrl`, so no fixture opens a connection
 * there: every `pg_stat_activity` row for that database (or for the dedicated role, in
 * -041) belongs to the server under test. The sampler runs from a superuser connection to
 * the `postgres` maintenance database, so it never counts itself. Storage is the bytea
 * default (`useStorage: false`) — the one whose early database read builds the first pool.
 */

import { Pool } from 'pg'
import { test, expect } from '@/specs/fixtures'
import { createEmptyDatabase, dropReleasedBaseline } from '@/specs/helpers/released-baseline'
import type { APIRequestContext, APIResponse } from '@playwright/test'

/** The smallest app that boots a full instance: one table, no auth. */
const budgetApp = {
  name: 'connection-budget',
  tables: [
    {
      id: 1,
      name: 'invoices',
      fields: [
        { id: 1, name: 'reference', type: 'single-line-text', required: true },
        { id: 2, name: 'amount', type: 'decimal' },
      ],
      permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
    },
  ],
} as const

/** A superuser pool on the container's maintenance database. */
const maintenancePool = (databaseUrl: string): Pool => {
  const adminUrl = new URL(databaseUrl)
  adminUrl.pathname = '/postgres'
  return new Pool({ connectionString: adminUrl.toString(), max: 1 })
}

/**
 * Sample the connection count every 20 ms until `stop()` is called, and keep
 * the highest value seen. `where` is a `pg_stat_activity` predicate over `$1`.
 */
const startSampler = (
  admin: Pool,
  where: string,
  value: string
): { readonly stop: () => Promise<number>; readonly current: () => Promise<number> } => {
  const count = async (): Promise<number> => {
    const result = await admin.query<{ n: number }>(
      `SELECT count(*)::int AS n FROM pg_stat_activity WHERE backend_type = 'client backend' AND ${where}`,
      [value]
    )
    return Number(result.rows[0]?.n ?? 0)
  }
  let peak = 0
  let running = true
  const loop = (async () => {
    while (running) {
      peak = Math.max(peak, await count())
      await new Promise((resolve) => setTimeout(resolve, 20))
    }
  })()
  return {
    current: count,
    stop: async () => {
      running = false
      await loop
      return peak
    },
  }
}

/**
 * How many of the instance's connections listen for other processes' writes: a
 * backend whose last statement subscribed to `sovrium_writes` (its heartbeat
 * channel shares the prefix).
 */
const listening = async (admin: Pool, databaseName: string): Promise<number> => {
  const result = await admin.query<{ n: number }>(
    `SELECT count(*)::int AS n FROM pg_stat_activity
      WHERE backend_type = 'client backend' AND datname = $1
        AND query ILIKE 'LISTEN%sovrium_writes%'`,
    [databaseName]
  )
  return Number(result.rows[0]?.n ?? 0)
}

/** The budget app with sign-in: the slow-write criteria send one beside the writes. */
const ledgerApp = {
  ...budgetApp,
  name: 'slow-write-ledger',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
} as const

/** An invoice whose reference starts with this is slowed down by the database itself. */
const SLOW_REFERENCE = 'SLOW-INV'

/** How long the database holds each slow invoice's insert, in milliseconds. */
const SLOW_INSERT_MS = 1500

const BOOKKEEPER = {
  email: 'margaux.lefevre@ledger.example',
  password: 'Ledger-Pass-2026!',
  name: 'Margaux Lefèvre',
}

/**
 * Make the database hold every insert of a slow invoice for 1.5 s, inside the
 * write's own transaction: a `before insert` trigger running `pg_sleep`.
 * Installed after the boot, once the instance has created the table.
 */
const slowDownSlowInvoices = async (databaseUrl: string): Promise<void> => {
  const owner = new Pool({ connectionString: databaseUrl, max: 1 })
  try {
    await owner.query(`CREATE FUNCTION hold_slow_invoice() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        IF NEW.reference LIKE '${SLOW_REFERENCE}%' THEN PERFORM pg_sleep(${SLOW_INSERT_MS / 1000}); END IF;
        RETURN NEW;
      END $$`)
    await owner.query(
      'CREATE TRIGGER hold_slow_invoice BEFORE INSERT ON invoices FOR EACH ROW EXECUTE FUNCTION hold_slow_invoice()'
    )
  } finally {
    await owner.end()
  }
}

/** How many slow invoices the database holds. */
const slowInvoicesStored = async (databaseUrl: string): Promise<number> => {
  const owner = new Pool({ connectionString: databaseUrl, max: 1 })
  try {
    const result = await owner.query<{ n: number }>(
      'SELECT count(*)::int AS n FROM invoices WHERE reference LIKE $1',
      [`${SLOW_REFERENCE}%`]
    )
    return Number(result.rows[0]?.n ?? 0)
  } finally {
    await owner.end()
  }
}

/** One request's answer and how long it took; `dropped` when no answer came back. */
interface Timed {
  readonly status: number | 'dropped'
  readonly ms: number
  readonly retryAfter?: string | undefined
}

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

const timed = async (send: () => Promise<APIResponse>): Promise<Timed> => {
  const started = Date.now()
  try {
    const response = await send()
    return {
      status: response.status(),
      ms: Date.now() - started,
      retryAfter: response.headers()['retry-after'],
    }
  } catch {
    return { status: 'dropped', ms: Date.now() - started }
  }
}

/** Long enough that a request the server stalls on is measured, not cut. */
const ANSWER_TIMEOUT_MS = 20_000

interface SlowWriteDay {
  readonly slow: readonly Timed[]
  readonly fast: readonly Timed[]
  readonly read: Timed
  readonly signIn: Timed
  readonly background: readonly Timed[]
}

/**
 * A bookkeeper's morning on an instance whose database is slow for some
 * invoices: reads keep arriving 100 ms apart; `slowCount` slow invoices are
 * filed at once, 100 ms later twenty ordinary ones, and 600 ms after those a
 * list of the invoices and a sign-in. Every answer is timed.
 */
const fileSlowInvoicesBesideTraffic = async (
  request: APIRequestContext,
  signIn: (data: { email: string; password: string }) => Promise<unknown>,
  slowCount: number
): Promise<SlowWriteDay> => {
  const listInvoices = () => request.get('/api/tables/1/records', { timeout: ANSWER_TIMEOUT_MS })
  const fileInvoice = (reference: string) => () =>
    request.post('/api/tables/1/records', {
      data: { fields: { reference, amount: 120.5 } },
      timeout: ANSWER_TIMEOUT_MS,
    })

  const background: Promise<Timed>[] = []
  const reading = { on: true }
  const ticker = (async () => {
    while (reading.on) {
      background.push(timed(listInvoices))
      await pause(100)
    }
  })()
  await pause(300)

  const slow = Array.from({ length: slowCount }, (_, index) =>
    timed(fileInvoice(`${SLOW_REFERENCE}-${index + 1}`))
  )
  await pause(100)
  const fast = Array.from({ length: 20 }, (_, index) =>
    timed(fileInvoice(`INV-2026-${index + 101}`))
  )
  await pause(600)
  const read = timed(listInvoices)
  const signedIn = (async (): Promise<Timed> => {
    const started = Date.now()
    try {
      await signIn({ email: BOOKKEEPER.email, password: BOOKKEEPER.password })
      return { status: 200, ms: Date.now() - started }
    } catch {
      return { status: 'dropped', ms: Date.now() - started }
    }
  })()

  const day = {
    slow: await Promise.all(slow),
    fast: await Promise.all(fast),
    read: await read,
    signIn: await signedIn,
  }
  reading.on = false
  await ticker
  return { ...day, background: await Promise.all(background) }
}

interface LedgerBootFixtures {
  readonly startServerWithSchema: (
    app: typeof ledgerApp,
    options: {
      rawDatabaseUrl: string
      useStorage: boolean
      env: Record<string, string>
      stopPreviousFirst: boolean
    }
  ) => Promise<unknown>
  readonly signUp: (data: typeof BOOKKEEPER) => Promise<unknown>
  readonly request: APIRequestContext
}

/**
 * Boot the ledger on its own empty database with `env`, sign the bookkeeper
 * up, wait until an ordinary invoice is taken (a server takes its first write
 * only once the others have had time to hear it), then slow the database down.
 */
const bootSlowLedger = async (
  { startServerWithSchema, signUp, request }: LedgerBootFixtures,
  databaseUrl: string,
  env: Record<string, string>
): Promise<void> => {
  await startServerWithSchema(ledgerApp, {
    rawDatabaseUrl: databaseUrl,
    useStorage: false,
    env,
    stopPreviousFirst: true,
  })
  await signUp(BOOKKEEPER)
  await expect
    .poll(
      async () =>
        (
          await request.post('/api/tables/1/records', {
            data: { fields: { reference: 'INV-2026-100', amount: 80 } },
          })
        ).status(),
      { timeout: 10_000 }
    )
    .toBe(201)
  await slowDownSlowInvoices(databaseUrl)
}

const statuses = (answers: readonly Timed[]): readonly (number | 'dropped')[] =>
  answers.map((answer) => answer.status)

/** At the default budget: eight slow invoices stall nothing. */
const expectSlowWritesStallNothing = (day: SlowWriteDay): void => {
  // THEN: every slow invoice is filed, within two of the database's holds and a margin
  expect(statuses(day.slow)).toEqual(Array(day.slow.length).fill(201))
  for (const answer of day.slow) expect(answer.ms).toBeLessThan(2 * SLOW_INSERT_MS + 2000)
  // AND: the ordinary invoices are filed and the list and the sign-in answer,
  // within that and one more hold
  expect(statuses(day.fast)).toEqual(Array(20).fill(201))
  expect(day.read.status).toBe(200)
  expect(day.signIn.status).toBe(200)
  for (const answer of [...day.fast, day.read, day.signIn]) {
    expect(answer.ms).toBeLessThan(3 * SLOW_INSERT_MS + 2000)
  }
  // AND: no read of the morning failed or was dropped
  expect(day.background.length).toBeGreaterThan(10)
  expect(statuses(day.background)).toEqual(Array(day.background.length).fill(200))
}

/** With a single request connection: the slow invoice is refused early, the rest answers. */
const expectSlowWriteRefusedEarly = async (
  day: SlowWriteDay,
  databaseUrl: string
): Promise<void> => {
  // THEN: the slow invoice is refused about when the database lets it go, not after a long wait
  const [refused] = day.slow
  expect(refused?.status).not.toBe(201)
  expect(refused?.status).not.toBe('dropped')
  expect(refused?.ms ?? Number.POSITIVE_INFINITY).toBeLessThan(SLOW_INSERT_MS + 1500)
  // AND: it is not stored
  expect(await slowInvoicesStored(databaseUrl)).toBe(0)
  // AND: the ordinary invoices, the list and the sign-in answer as usual
  expect(statuses(day.fast)).toEqual(Array(20).fill(201))
  expect(day.read.status).toBe(200)
  expect(day.signIn.status).toBe(200)
  expect(statuses(day.background)).not.toContain('dropped')
}

/** The refusal says what it is: 503 and when to try again. */
const expectSlowWriteRefusalIsHonest = (day: SlowWriteDay): void => {
  // THEN: the refused invoice is answered 503, with a Retry-After of whole seconds
  const [refused] = day.slow
  expect(refused?.status).toBe(503)
  expect(refused?.retryAfter ?? '').toMatch(/^[1-9][0-9]*$/)
}

test.describe('US-INFRASTRUCTURE-DEFAULT-DATABASE-PROVIDER-005: One PostgreSQL connection budget per instance', () => {
  test(
    'API-DB-PROVIDER-040: on PostgreSQL, an instance never holds more connections than DATABASE_POOL_MAX, through boot, warm-up and a burst of requests',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: an empty PostgreSQL database nobody else connects to, and an
      // operator who budgets the instance at 3 connections
      const databaseUrl = await createEmptyDatabase()
      const databaseName = new URL(databaseUrl).pathname.slice(1)
      const admin = maintenancePool(databaseUrl)
      const sampler = startSampler(admin, 'datname = $1', databaseName)

      try {
        // WHEN: the instance boots (migrations, schema initialisation, the
        // storage check), then serves 40 concurrent database-backed requests
        await startServerWithSchema(budgetApp, {
          rawDatabaseUrl: databaseUrl,
          useStorage: false,
          env: { DATABASE_POOL_MAX: '3' },
        })
        const burst = await Promise.all(
          Array.from({ length: 40 }, () => request.get('/api/health?probe=db'))
        )
        const duringBurst = await sampler.current()
        const peak = await sampler.stop()

        // THEN: every request was served from the database
        expect(burst.map((response) => response.status())).toEqual(Array(40).fill(200))
        // AND: the sampler watched the instance's own database — the pool was
        // open right after the burst (a control: a sampler pointed at the wrong
        // database reads 0 and would make the bound below vacuous)
        expect(duringBurst).toBeGreaterThan(0)
        // AND: at no instant did the instance hold more than its budget
        expect(peak).toBeLessThanOrEqual(3)
      } finally {
        await sampler.stop()
        await admin.end()
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'API-DB-PROVIDER-041: on PostgreSQL, an instance boots and restarts under a role whose CONNECTION LIMIT equals DATABASE_POOL_MAX',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: a dedicated login role limited to 4 connections, owning an
      // empty database — the shape a hosting operator provisions per app
      const superuserUrl = await createEmptyDatabase()
      const databaseName = new URL(superuserUrl).pathname.slice(1)
      const role = `sovrium_test_pool_${Math.random().toString(36).slice(2, 10)}`
      const password = 'budget-role-pw-4c9d'
      const admin = maintenancePool(superuserUrl)
      await admin.query(`CREATE ROLE "${role}" LOGIN PASSWORD '${password}' CONNECTION LIMIT 4`)
      await admin.query(`ALTER DATABASE "${databaseName}" OWNER TO "${role}"`)
      const roleUrl = new URL(superuserUrl)
      roleUrl.username = role
      roleUrl.password = password
      const sampler = startSampler(admin, 'usename = $1', role)

      try {
        // WHEN: the instance boots with DATABASE_POOL_MAX equal to that limit
        await startServerWithSchema(budgetApp, {
          rawDatabaseUrl: roleUrl.toString(),
          useStorage: false,
          env: { DATABASE_POOL_MAX: '4' },
        })
        // THEN: it serves from the database
        expect((await request.get('/api/health?probe=db')).status()).toBe(200)

        // WHEN: it is restarted over the database it just migrated — a restart that
        // opened more than the role's limit would be refused with « too many
        // connections ». A restart stops the running instance first: two instances
        // side by side would need twice the limit, whatever either one holds.
        await startServerWithSchema(budgetApp, {
          rawDatabaseUrl: roleUrl.toString(),
          useStorage: false,
          env: { DATABASE_POOL_MAX: '4' },
          stopPreviousFirst: true,
        })

        // THEN: the restarted instance serves from the database too
        expect((await request.get('/api/health?probe=db')).status()).toBe(200)
        // AND: the role never needed more than its limit
        expect(await sampler.stop()).toBeLessThanOrEqual(4)
      } finally {
        await sampler.stop()
        await dropReleasedBaseline(superuserUrl)
        await admin.query(`DROP ROLE IF EXISTS "${role}"`).catch(() => undefined)
        await admin.end()
      }
    }
  )

  test(
    'API-DB-PROVIDER-042: on PostgreSQL, a DATABASE_POOL_MAX too small to serve requests and run migrations stops the start with a message naming the minimum',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema }) => {
      // GIVEN: an empty PostgreSQL database, and an operator who budgets the
      // instance at a single connection — one fewer than serving requests
      // plus running migrations needs
      const databaseUrl = await createEmptyDatabase()

      try {
        // WHEN: the instance starts
        // THEN: the start is refused, naming the value it read and the minimum
        // it needs — rather than booting into a pool its own migrations starve
        await expect(
          startServerWithSchema(budgetApp, {
            rawDatabaseUrl: databaseUrl,
            useStorage: false,
            env: { DATABASE_POOL_MAX: '1' },
          })
        ).rejects.toThrow(/DATABASE_POOL_MAX=1[\s\S]*at least 2/)
      } finally {
        await dropReleasedBaseline(databaseUrl)
      }
    }
  )

  test(
    'API-DB-PROVIDER-043: on PostgreSQL, the listener that hears other processes’ writes counts against DATABASE_POOL_MAX: at 3 an instance holds it and never more than 3, at 2 it starts without it, never above 2, and says why',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request, serverOutput }) => {
      // GIVEN: an empty PostgreSQL database, and an operator who budgets the
      // instance at 3 connections: one to serve requests, one for migrations,
      // one for the listener
      const roomyUrl = await createEmptyDatabase()
      const roomyName = new URL(roomyUrl).pathname.slice(1)
      const roomyAdmin = maintenancePool(roomyUrl)
      const roomySampler = startSampler(roomyAdmin, 'datname = $1', roomyName)

      try {
        // WHEN: the instance boots and serves a burst of database reads
        await startServerWithSchema(budgetApp, {
          rawDatabaseUrl: roomyUrl,
          useStorage: false,
          env: { DATABASE_POOL_MAX: '3' },
        })
        const burst = await Promise.all(
          Array.from({ length: 20 }, () => request.get('/api/health?probe=db'))
        )
        expect(burst.map((response) => response.status())).toEqual(Array(20).fill(200))

        // THEN: one of its connections listens for other processes' writes
        await expect.poll(() => listening(roomyAdmin, roomyName), { timeout: 5000 }).toBe(1)
        // AND: at no instant did it hold more than the 3 it was given
        expect(await roomySampler.stop()).toBeLessThanOrEqual(3)
      } finally {
        await roomySampler.stop()
        await roomyAdmin.end()
        await dropReleasedBaseline(roomyUrl)
      }

      // GIVEN: another empty database, and a budget of 2, the smallest this
      // app accepts, with no room left for the listener
      const tightUrl = await createEmptyDatabase()
      const tightName = new URL(tightUrl).pathname.slice(1)
      const tightAdmin = maintenancePool(tightUrl)
      const tightSampler = startSampler(tightAdmin, 'datname = $1', tightName)

      try {
        // WHEN: the instance boots on it
        await startServerWithSchema(budgetApp, {
          rawDatabaseUrl: tightUrl,
          useStorage: false,
          env: { DATABASE_POOL_MAX: '2' },
        })

        // THEN: it starts and serves reads from the database
        const health = await request.get('/api/health?probe=db')
        expect(health.status()).toBe(200)
        // AND: none of its connections listens, and it never held more than 2
        // (a control: the sampler sees the instance's own connections)
        expect(await tightSampler.current()).toBeGreaterThan(0)
        expect(await listening(tightAdmin, tightName)).toBe(0)
        expect(await tightSampler.stop()).toBeLessThanOrEqual(2)
        // AND: its start says why, naming the value it read and the one that
        // would open the listener
        expect(serverOutput()).toMatch(/DATABASE_POOL_MAX=2 leaves no connection[\s\S]*3 or more/)
      } finally {
        await tightSampler.stop()
        await tightAdmin.end()
        await dropReleasedBaseline(tightUrl)
      }
    }
  )

  test(
    'API-DB-PROVIDER-044: on PostgreSQL, writes the database holds 1.5 s stall nothing: at the default budget eight at once are all filed while ordinary writes, reads and a sign-in answer; with a single request connection the slow write is refused within about its hold and everything else answers',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, signUp, signIn, request }) => {
      // GIVEN: a ledger at the default budget, whose database holds every
      // insert of a slow invoice for 1.5 s, and a bookkeeper who can sign in
      const roomyUrl = await createEmptyDatabase()
      try {
        await bootSlowLedger({ startServerWithSchema, signUp, request }, roomyUrl, {})

        // WHEN: reads arrive 100 ms apart, eight slow invoices are filed at once,
        // then twenty ordinary ones, then a list and a sign-in
        const day = await fileSlowInvoicesBesideTraffic(request, signIn, 8)

        // THEN: every answer comes, in time, and none fails
        expectSlowWritesStallNothing(day)
      } finally {
        await dropReleasedBaseline(roomyUrl)
      }

      // GIVEN: the same ledger with DATABASE_POOL_MAX=3: one connection to
      // serve requests, one for migrations, one for the listener
      const tightUrl = await createEmptyDatabase()
      try {
        await bootSlowLedger({ startServerWithSchema, signUp, request }, tightUrl, {
          DATABASE_POOL_MAX: '3',
        })

        // WHEN: the same morning, with one slow invoice
        const day = await fileSlowInvoicesBesideTraffic(request, signIn, 1)

        // THEN: the slow invoice is refused early, and the rest answers as usual
        await expectSlowWriteRefusedEarly(day, tightUrl)
      } finally {
        await dropReleasedBaseline(tightUrl)
      }
    }
  )

  // RED: a write refused for want of a connection reaches the client as a
  // generic 500 today (DEC-1676 amendment A6).
  test.fixme(
    'API-DB-PROVIDER-045: on PostgreSQL with a single request connection, a write refused because it stayed open too long is answered 503 with a Retry-After, not 500',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, signUp, signIn, request }) => {
      // GIVEN: the ledger with DATABASE_POOL_MAX=3, its database holding every
      // insert of a slow invoice for 1.5 s
      const tightUrl = await createEmptyDatabase()
      try {
        await bootSlowLedger({ startServerWithSchema, signUp, request }, tightUrl, {
          DATABASE_POOL_MAX: '3',
        })

        // WHEN: a slow invoice is filed beside the morning's traffic
        const day = await fileSlowInvoicesBesideTraffic(request, signIn, 1)

        // THEN: its refusal says the server is busy and when to try again
        expectSlowWriteRefusalIsHonest(day)
      } finally {
        await dropReleasedBaseline(tightUrl)
      }
    }
  )

  test(
    'API-DB-PROVIDER-CONNECTION-BUDGET-REGRESSION: an instance stays within DATABASE_POOL_MAX through boot, a burst and a restart under a limited role',
    { tag: ['@regression', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request, serverOutput, signUp, signIn }) => {
      // GIVEN: a dedicated role limited to 4 connections, owning an empty database
      const superuserUrl = await createEmptyDatabase()
      const databaseName = new URL(superuserUrl).pathname.slice(1)
      const role = `sovrium_test_pool_${Math.random().toString(36).slice(2, 10)}`
      const password = 'budget-role-pw-4c9d'
      const admin = maintenancePool(superuserUrl)
      await admin.query(`CREATE ROLE "${role}" LOGIN PASSWORD '${password}' CONNECTION LIMIT 4`)
      await admin.query(`ALTER DATABASE "${databaseName}" OWNER TO "${role}"`)
      const roleUrl = new URL(superuserUrl)
      roleUrl.username = role
      roleUrl.password = password
      const sampler = startSampler(admin, 'usename = $1', role)

      try {
        await test.step('API-DB-PROVIDER-042: on PostgreSQL, a DATABASE_POOL_MAX too small to serve requests and run migrations stops the start with a message naming the minimum', async () => {
          await expect(
            startServerWithSchema(budgetApp, {
              rawDatabaseUrl: roleUrl.toString(),
              useStorage: false,
              env: { DATABASE_POOL_MAX: '1' },
            })
          ).rejects.toThrow(/DATABASE_POOL_MAX=1[\s\S]*at least 2/)
        })

        await test.step('API-DB-PROVIDER-040: on PostgreSQL, an instance never holds more connections than DATABASE_POOL_MAX, through boot, warm-up and a burst of requests', async () => {
          await startServerWithSchema(budgetApp, {
            rawDatabaseUrl: roleUrl.toString(),
            useStorage: false,
            env: { DATABASE_POOL_MAX: '4' },
          })
          const burst = await Promise.all(
            Array.from({ length: 40 }, () => request.get('/api/health?probe=db'))
          )
          expect(burst.map((response) => response.status())).toEqual(Array(40).fill(200))
          expect(await sampler.current()).toBeGreaterThan(0)
        })

        await test.step('API-DB-PROVIDER-041: on PostgreSQL, an instance boots and restarts under a role whose CONNECTION LIMIT equals DATABASE_POOL_MAX', async () => {
          await startServerWithSchema(budgetApp, {
            rawDatabaseUrl: roleUrl.toString(),
            useStorage: false,
            env: { DATABASE_POOL_MAX: '4' },
            stopPreviousFirst: true,
          })
          expect((await request.get('/api/health?probe=db')).status()).toBe(200)
          expect(await sampler.stop()).toBeLessThanOrEqual(4)
        })

        await test.step('API-DB-PROVIDER-043: on PostgreSQL, the listener that hears other processes’ writes counts against DATABASE_POOL_MAX: at 3 an instance holds it and never more than 3, at 2 it starts without it, never above 2, and says why', async () => {
          const roomyUrl = await createEmptyDatabase()
          const roomyName = new URL(roomyUrl).pathname.slice(1)
          const roomySampler = startSampler(admin, 'datname = $1', roomyName)
          try {
            await startServerWithSchema(budgetApp, {
              rawDatabaseUrl: roomyUrl,
              useStorage: false,
              env: { DATABASE_POOL_MAX: '3' },
              stopPreviousFirst: true,
            })
            const burst = await Promise.all(
              Array.from({ length: 20 }, () => request.get('/api/health?probe=db'))
            )
            expect(burst.map((response) => response.status())).toEqual(Array(20).fill(200))
            await expect.poll(() => listening(admin, roomyName), { timeout: 5000 }).toBe(1)
            expect(await roomySampler.stop()).toBeLessThanOrEqual(3)
          } finally {
            await roomySampler.stop()
          }

          const tightUrl = await createEmptyDatabase()
          const tightName = new URL(tightUrl).pathname.slice(1)
          const tightSampler = startSampler(admin, 'datname = $1', tightName)
          try {
            await startServerWithSchema(budgetApp, {
              rawDatabaseUrl: tightUrl,
              useStorage: false,
              env: { DATABASE_POOL_MAX: '2' },
              stopPreviousFirst: true,
            })
            expect((await request.get('/api/health?probe=db')).status()).toBe(200)
            expect(await tightSampler.current()).toBeGreaterThan(0)
            expect(await listening(admin, tightName)).toBe(0)
            expect(await tightSampler.stop()).toBeLessThanOrEqual(2)
            expect(serverOutput()).toMatch(
              /DATABASE_POOL_MAX=2 leaves no connection[\s\S]*3 or more/
            )
          } finally {
            await tightSampler.stop()
            await dropReleasedBaseline(roomyUrl)
            await dropReleasedBaseline(tightUrl)
          }
        })

        await test.step('API-DB-PROVIDER-044: on PostgreSQL, writes the database holds 1.5 s stall nothing: at the default budget eight at once are all filed while ordinary writes, reads and a sign-in answer; with a single request connection the slow write is refused within about its hold and everything else answers', async () => {
          const roomyUrl = await createEmptyDatabase()
          try {
            await bootSlowLedger({ startServerWithSchema, signUp, request }, roomyUrl, {})
            expectSlowWritesStallNothing(await fileSlowInvoicesBesideTraffic(request, signIn, 8))
          } finally {
            await dropReleasedBaseline(roomyUrl)
          }
          const tightUrl = await createEmptyDatabase()
          try {
            await bootSlowLedger({ startServerWithSchema, signUp, request }, tightUrl, {
              DATABASE_POOL_MAX: '3',
            })
            await expectSlowWriteRefusedEarly(
              await fileSlowInvoicesBesideTraffic(request, signIn, 1),
              tightUrl
            )
          } finally {
            await dropReleasedBaseline(tightUrl)
          }
        })
      } finally {
        await sampler.stop()
        await dropReleasedBaseline(superuserUrl)
        await admin.query(`DROP ROLE IF EXISTS "${role}"`).catch(() => undefined)
        await admin.end()
      }
    }
  )
})
