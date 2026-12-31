/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { availableParallelism } from 'node:os'
import { test, expect } from '@/specs/fixtures'
import type { ServerFixtures } from '@/specs/fixtures'
import type { APIRequestContext, APIResponse } from '@playwright/test'

/**
 * E2E Tests for SQLite reads beside the server: on SQLite, a heavy read leaves
 * every other request alone while it computes, and gives its reader back when
 * its client leaves or its deadline passes; writes stay single, ordered and
 * never lost.
 *
 * Source story: docs/user-stories/as-developer/infrastructure/server-capacity.md
 *   → US-INFRASTRUCTURE-SERVER-CAPACITY-SQLITE-READERS
 * Decisions: DEC-1773 (A1 to A4); ADR-074 D2 as amended; rules SC2, SC3.1 to
 * SC3.3, SC5.1; L7
 * Schema: none (`DATABASE_SQLITE_READERS`, `DATABASE_STATEMENT_TIMEOUT_MS`,
 * `API_TIMEOUT_MS`; no config key)
 *
 * HOW A READ IS MADE HEAVY. A SQLite read cannot be held from outside the
 * server (a lock taken from outside would block every reader at once), so the
 * heavy read is slow by nature: the percentiles of a million sales grouped by
 * customer, two statements on a reader (the total, about 1.5 s on a laptop,
 * and the grouping, about 2 s). Nothing compares against a fixed time:
 * "while it runs" is read as answers arriving while it is still pending, or
 * while the scrape still counts it, and a deadline or a client's patience is
 * a tenth of the time the same read was measured to take.
 *
 * A RUNNING SQLITE READ IS NEVER STOPPED (ADR-074 A1): it runs to its end,
 * but nothing waits for it. Its reader is set aside and replaced, so "its
 * reader is given back" is read as the next read of one record answered,
 * with ONE reader allowed, while the scrape still counts the abandoned read.
 *
 * WHY BOTH ENGINES IN PLACES. The isolation guard (-004) holds on both; the
 * PostgreSQL twin of -001 (-008) proves the outcome is the one PostgreSQL
 * already gives. The cancellation and the gauges are SQLite's alone: the
 * PostgreSQL half of cancellation is `abandoned-reads-stop.spec.ts`.
 *
 * WHY SPAWN. The variables are read once at boot, and leaving must close a
 * real socket.
 *
 * NO SNAPSHOT ASSERTIONS. Statuses, bodies, scrape samples and counts.
 */

test.use({ serverMode: 'spawn' })

const FULL_ACCESS = { read: 'all', create: 'all', update: 'all', delete: 'all' } as const

type ExecuteQuery = (sql: string) => Promise<{ rows: Array<Record<string, unknown>> }>

/**
 * A deadline long enough never to answer first, unless a criterion sets it
 * short. The idle guard is widened with it: a read sent without a body waits
 * under the listener's idle guard (`SOVRIUM_REQUEST_IDLE_TIMEOUT_S`, 10 s by
 * default), which a heavy read of about 3.5 s outlives on a loaded machine and
 * is then cut with a `503`. No criterion here asserts that guard: the `503` of
 * `-009` is admission's busy answer, given before any database work. So every
 * server whose reads must run to their answer widens it past the deadline.
 */
const LONG_DEADLINE = { API_TIMEOUT_MS: '60000', SOVRIUM_REQUEST_IDLE_TIMEOUT_S: '120' }

/** The chandlery's twenty customers, one per group of the heavy read. */
const SALES_CUSTOMERS = [
  'Lena Varga',
  'Omar Haddad',
  'Aiko Tanaka',
  'Bruno Costa',
  'Chloé Martin',
  'Dmitri Volkov',
  'Eva Lindqvist',
  'Farah Rahman',
  'Gustav Berg',
  'Hana Novak',
  'Ines Duarte',
  'Jonas Weber',
  'Kofi Mensah',
  'Lucia Ferrari',
  'Mateo Rossi',
  'Nadia Petrova',
  'Oskar Nilsson',
  'Priya Nair',
  'Quentin Leroy',
  'Rosa Jiménez',
] as const

/** A million sales: enough that one grouped figure over them is a heavy read on SQLite. */
const SALES_ROWS = 1_000_000

const SALES_APP = {
  name: 'chandlery-sales-ledger',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'sales',
      fields: [
        { id: 1, name: 'item', type: 'single-line-text', required: true },
        { id: 2, name: 'customer', type: 'single-line-text' },
        { id: 3, name: 'amount', type: 'integer' },
      ],
      permissions: FULL_ACCESS,
    },
  ],
} as const

/**
 * Seed the million sales in one statement, valid on both engines: sale `n` is
 * `Order n`, sold to customer `n mod 20` for `n mod 997` euros. The rows are
 * inserted in order of `n`, so the sale stored under id `n` is `Order n`:
 * without the `ORDER BY`, SQLite walks the join from the customers and stores
 * `Order 20` first.
 */
const seedSales = async (executeQuery: ExecuteQuery): Promise<void> => {
  const names = SALES_CUSTOMERS.map((name, i) => `(${String(i)}, '${name}')`).join(', ')
  await executeQuery(
    `WITH RECURSIVE n(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM n WHERE x < ${String(SALES_ROWS)}),
      names(i, name) AS (VALUES ${names})
     INSERT INTO sales (item, customer, amount)
     SELECT 'Order ' || x, names.name, x % 997 FROM n JOIN names ON names.i = x % 20
     ORDER BY x`
  )
}

/** The heavy read: each customer's median and 99th-percentile sale. */
const HEAVY_READ = '/api/tables/sales/aggregate?groupBy=customer&aggregate=amount:p50,amount:p99'

/** A second heavy read, not identical to the first, so the two are never shared. */
const OTHER_HEAVY_READ =
  '/api/tables/sales/aggregate?groupBy=customer&aggregate=amount:p90,amount:p95'

/** Long enough for any heavy read here never to be cut by the client. */
const HEAVY_WAIT = { timeout: 120_000 }

/** The scrape token the operator sets, so a criterion can read the gauges. */
const METRICS_TOKEN = 'chandlery-sales-scrape-token-2026'

interface AggregateBody {
  readonly groups?: ReadonlyArray<{ readonly name: string | null; readonly count: number }>
}

/** A request in flight, and whether it is still waiting for its answer. */
const inFlight = (
  answer: Promise<APIResponse>
): { readonly pending: () => boolean; readonly answer: Promise<APIResponse> } => {
  let settled = false
  const watched = answer.finally(() => {
    settled = true
  })
  return { pending: () => !settled, answer: watched }
}

/**
 * Ask the health probe again and again, each time once the last one answered,
 * until `wanted` answers arrived while `pending()` held, or it stopped holding.
 * Returns how many arrived while it held.
 */
const healthAnswersWhile = async (
  request: APIRequestContext,
  pending: () => boolean,
  wanted: number
): Promise<number> => {
  let answered = 0
  while (pending() && answered < wanted) {
    const health = await request.get('/api/health', HEAVY_WAIT)
    expect(health.status()).toBe(200)
    if (pending()) answered += 1
  }
  return answered
}

/** The operator's scrape, as text; empty when it did not answer within `timeout`. */
const scrapeText = (request: APIRequestContext, timeout = 30_000): Promise<string> =>
  request
    .get('/api/metrics', { headers: { Authorization: `Bearer ${METRICS_TOKEN}` }, timeout })
    .then(
      (answer) => answer.text(),
      () => ''
    )

/** The sum of a series' samples in a scrape, or `undefined` when the scrape has none. */
const seriesValue = (scrape: string, name: string): number | undefined => {
  const samples = [
    ...scrape.matchAll(new RegExp(`^${name}(?:\\{[^}]*\\})?\\s+(\\d+(?:\\.\\d+)?)`, 'gm')),
  ]
  return samples.length === 0 ? undefined : samples.reduce((sum, m) => sum + Number(m[1]), 0)
}

/**
 * The pause between two scrapes of a loop. A scrape counts against its
 * address's `API_IP_RATE_LIMIT` budget like any `/api` request, so a loop
 * scraping as fast as it is answered would be answered 429 within seconds,
 * and so would the next read of the criterion. A tenth of a second keeps a
 * two-minute loop far inside the budget and still sees a reader change.
 */
const SCRAPE_PAUSE_MS = 100

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

/**
 * Scrape until `atRest` holds for the scrape, or two minutes have passed,
 * pausing between two scrapes. Returns whether it held: a heavy read nobody
 * waits for ends by itself.
 */
const scrapeUntil = async (
  request: APIRequestContext,
  atRest: (scrape: string) => boolean
): Promise<boolean> => {
  const giveUpAt = Date.now() + 120_000
  while (Date.now() < giveUpAt) {
    if (atRest(await scrapeText(request))) return true
    await pause(SCRAPE_PAUSE_MS)
  }
  return false
}

/**
 * How long the accountant's figures take when she waits for them: the time
 * every "while it still computes" of a criterion is measured against. Below
 * a second the read is too quick to watch, and the criterion says so.
 */
const measureFullRead = async (request: APIRequestContext): Promise<number> => {
  const sent = Date.now()
  await expectEveryCustomerFigured(await request.get(HEAVY_READ, HEAVY_WAIT))
  const fullRead = Date.now() - sent
  expect(fullRead, 'the heavy read is too quick to watch on this machine').toBeGreaterThan(1000)
  return fullRead
}

/** No reader at work, none set aside, no statement running for nobody. */
const readersAtRest = (scrape: string): boolean =>
  seriesValue(scrape, 'db_sqlite_readers_active') === 0 &&
  seriesValue(scrape, 'db_sqlite_readers_set_aside') === 0 &&
  seriesValue(scrape, 'db_statement_abandoned') === 0

/** Sale 1, read by its address and answered. */
const expectOrderOneRead = async (answer: APIResponse): Promise<void> => {
  expect(answer.status(), await answer.text()).toBe(200)
  expect(((await answer.json()) as { fields: { item: string } }).fields.item).toBe('Order 1')
}

/** Every customer once, each with its share of the million sales. */
const expectEveryCustomerFigured = async (answer: APIResponse): Promise<void> => {
  expect(answer.status(), await answer.text()).toBe(200)
  const body = (await answer.json()) as AggregateBody
  expect(new Set((body.groups ?? []).map((group) => group.name))).toEqual(new Set(SALES_CUSTOMERS))
  const counted = (body.groups ?? []).reduce((sum, group) => sum + group.count, 0)
  expect(counted).toBeGreaterThanOrEqual(SALES_ROWS)
}

/** The fixtures a criterion of the second story reads with. */
interface ReadersFixtures {
  readonly startServerWithSchema: ServerFixtures['startServerWithSchema']
  readonly executeQuery: ExecuteQuery
  readonly request: APIRequestContext
  readonly createAuthenticatedUser: ServerFixtures['createAuthenticatedUser']
}

/** How many sales the isolation guard starts from. */
const FIRST_SALES = 12

/** APP-SERVER-CAPACITY-READERS-004, shared by its @spec and the regression step. */
async function expectOwnWritesSeenAndBatchesWhole({
  startServerWithSchema,
  executeQuery,
  request,
  createAuthenticatedUser,
}: ReadersFixtures): Promise<void> {
  const totalSales = async (): Promise<number> => {
    const answer = await request.get('/api/tables/sales/records?limit=1', HEAVY_WAIT)
    expect(answer.status()).toBe(200)
    return ((await answer.json()) as { pagination: { total: number } }).pagination.total
  }
  for (const databaseEngine of ['sqlite', 'postgres'] as const) {
    await test.step(`on ${databaseEngine}`, async () => {
      // GIVEN: the chandlery's first twelve sales, and its clerk signed in
      await startServerWithSchema(SALES_APP, {
        databaseEngine,
        env: LONG_DEADLINE,
        freshDatabase: true,
      })
      await executeQuery(
        `INSERT INTO sales (item, customer, amount) VALUES ${SALES_CUSTOMERS.slice(0, FIRST_SALES)
          .map((customer, i) => `('Order ${String(i + 1)}', '${customer}', ${String(40 + i)})`)
          .join(', ')}`
      )
      await createAuthenticatedUser({ email: `clerk-${databaseEngine}@chandlery.example` })

      // WHEN: the clerk records ten sales, one after another, each read back at once
      for (let n = 1; n <= 10; n++) {
        const item = `Deck brush ${String(n)}`
        const created = await request.post('/api/tables/sales/records', {
          data: { fields: { item, customer: 'Omar Haddad', amount: 35 } },
        })
        expect(created.status()).toBe(201)
        const { id } = (await created.json()) as { id: string | number }

        // THEN: her next read finds the sale she was just answered for
        const readBack = await request.get(`/api/tables/sales/records/${String(id)}`)
        expect(
          readBack.status(),
          `${databaseEngine}: sale ${item} not found after its answer`
        ).toBe(200)
        expect(((await readBack.json()) as { fields: { item: string } }).fields.item).toBe(item)
        // AND: the list she reads next counts it
        expect(await totalSales()).toBe(FIRST_SALES + n)
      }

      // WHEN: a marina's order of forty cleats is stored in one batch,
      // while readers keep counting the sales
      const before = await totalSales()
      const delivery = inFlight(
        request.post('/api/tables/sales/records/batch', {
          data: {
            records: Array.from({ length: 40 }, (_, i) => ({
              fields: { item: `Cleat ${String(i + 1)}`, customer: 'Kofi Mensah', amount: 12 },
            })),
          },
          ...HEAVY_WAIT,
        })
      )
      const counted: number[] = [await totalSales()]
      while (delivery.pending()) counted.push(await totalSales())

      // THEN: every count saw the batch whole or not at all
      expect((await delivery.answer).status()).toBe(201)
      for (const total of counted) expect([before, before + 40]).toContain(total)
      // AND: once stored, the batch is counted whole
      expect(await totalSales()).toBe(before + 40)
    })
  }
}

/** APP-SERVER-CAPACITY-READERS-001, shared by its @spec and the regression step. */
async function expectSqliteAnswersBesideHeavyRead(
  {
    startServerWithSchema,
    executeQuery,
    request,
  }: Omit<ReadersFixtures, 'createAuthenticatedUser'>,
  freshDatabase = false
): Promise<void> {
  // GIVEN: the chandlery's million sales on SQLite
  await startServerWithSchema(SALES_APP, {
    databaseEngine: 'sqlite',
    env: LONG_DEADLINE,
    freshDatabase,
  })
  await seedSales(executeQuery)

  // WHEN: the accountant asks for every customer's median and 99th-percentile sale
  const heavy = inFlight(request.get(HEAVY_READ, HEAVY_WAIT))

  // THEN: the health probe answers five times in a row while her figures compute
  expect(
    await healthAnswersWhile(request, heavy.pending, 5),
    'the health probe waited for the heavy read: it runs on the thread that serves requests'
  ).toBe(5)

  // AND: a clerk's read of one sale answers before the figures do
  const one = await request.get('/api/tables/sales/records/1', HEAVY_WAIT)
  expect(one.status()).toBe(200)
  expect(((await one.json()) as { fields: { item: string } }).fields.item).toBe('Order 1')
  expect(heavy.pending(), 'the read of one sale waited for the heavy read').toBe(true)

  // AND: a clerk's new sale is stored and answered before the figures are
  const sold = await request.post('/api/tables/sales/records', {
    data: { fields: { item: 'Storm lantern', customer: 'Lena Varga', amount: 120 } },
    ...HEAVY_WAIT,
  })
  expect(sold.status()).toBe(201)
  expect(heavy.pending(), 'the write waited for the heavy read').toBe(true)

  // AND: the accountant's figures, once they come, cover every customer
  await expectEveryCustomerFigured(await heavy.answer)
  const stored = await executeQuery("SELECT count(*) AS n FROM sales WHERE item = 'Storm lantern'")
  expect(Number(stored.rows[0]?.n)).toBe(1)
}

/** APP-SERVER-CAPACITY-READERS-005, shared by its @spec and the regression step. */
async function expectWritesStoredBesideHeavyRead(
  { startServerWithSchema, executeQuery, request, createAuthenticatedUser }: ReadersFixtures,
  freshDatabase = false
): Promise<void> {
  // GIVEN: the chandlery's million sales on SQLite, its clerk signed in,
  // and the accountant's figures computing
  await startServerWithSchema(SALES_APP, {
    databaseEngine: 'sqlite',
    env: LONG_DEADLINE,
    freshDatabase,
  })
  await seedSales(executeQuery)
  await createAuthenticatedUser({ email: 'clerk@chandlery.example' })
  const heavy = inFlight(request.get(HEAVY_READ, HEAVY_WAIT))

  // WHEN: the clerk records fifteen sales at once
  const items = Array.from({ length: 15 }, (_, i) => `Brass cleat ${String(i + 1)}`)
  const sent = items.map((item, i) =>
    request.post('/api/tables/sales/records', {
      data: { fields: { item, customer: SALES_CUSTOMERS[i % 3], amount: 40 + i } },
      ...HEAVY_WAIT,
    })
  )
  expect(heavy.pending(), 'the sales were sent once the figures were done').toBe(true)
  const answers = await Promise.all(sent)

  // THEN: every sale is answered 201, none refused as locked or busy
  for (const answer of answers) expect(answer.status(), await answer.text()).toBe(201)
  // AND: each is stored once, under an id of its own
  const ids = await Promise.all(
    answers.map(async (answer) => String(((await answer.json()) as { id: unknown }).id))
  )
  expect(new Set(ids).size).toBe(items.length)
  const stored = await executeQuery(
    "SELECT item, count(*) AS n FROM sales WHERE item LIKE 'Brass cleat %' GROUP BY item"
  )
  expect(stored.rows.map((row) => [row.item, Number(row.n)]).sort()).toEqual(
    items.map((item) => [item, 1]).sort()
  )
  // AND: the accountant's figures still come, covering every customer
  await expectEveryCustomerFigured(await heavy.answer)
}

/** APP-SERVER-CAPACITY-READERS-008, shared by its @spec and the regression step. */
async function expectPostgresAnswersBesideHeavyRead(
  {
    startServerWithSchema,
    executeQuery,
    request,
  }: Omit<ReadersFixtures, 'createAuthenticatedUser'>,
  freshDatabase = false
): Promise<void> {
  // GIVEN: the chandlery's million sales on PostgreSQL
  await startServerWithSchema(SALES_APP, {
    databaseEngine: 'postgres',
    env: LONG_DEADLINE,
    freshDatabase,
  })
  await seedSales(executeQuery)

  // WHEN: the accountant asks for every customer's median and 99th-percentile sale
  const heavy = inFlight(request.get(HEAVY_READ, HEAVY_WAIT))

  // THEN: the health probe answers five times in a row while her figures compute
  expect(await healthAnswersWhile(request, heavy.pending, 5)).toBe(5)
  // AND: a clerk's read of one sale answers before the figures do
  const one = await request.get('/api/tables/sales/records/1', HEAVY_WAIT)
  expect(one.status()).toBe(200)
  expect(heavy.pending(), 'the read of one sale waited for the heavy read').toBe(true)
  // AND: a clerk's new sale is stored and answered before the figures are
  const sold = await request.post('/api/tables/sales/records', {
    data: { fields: { item: 'Storm lantern', customer: 'Lena Varga', amount: 120 } },
    ...HEAVY_WAIT,
  })
  expect(sold.status()).toBe(201)
  expect(heavy.pending(), 'the write waited for the heavy read').toBe(true)
  // AND: the accountant's figures, once they come, cover every customer
  await expectEveryCustomerFigured(await heavy.answer)
}

/** APP-SERVER-CAPACITY-READERS-006, shared by its @spec and the regression step. */
async function expectReaderGauges(
  {
    startServerWithSchema,
    executeQuery,
    request,
  }: Omit<ReadersFixtures, 'createAuthenticatedUser'>,
  freshDatabase = false
): Promise<void> {
  // GIVEN: the chandlery's million sales on SQLite, its operator allowing
  // three readers and scraping the metrics
  await startServerWithSchema(SALES_APP, {
    databaseEngine: 'sqlite',
    freshDatabase,
    env: {
      ...LONG_DEADLINE,
      DATABASE_SQLITE_READERS: '3',
      SOVRIUM_METRICS_TOKEN: METRICS_TOKEN,
    },
  })
  await seedSales(executeQuery)

  // WHEN: the operator scrapes an instance at rest
  const atRest = await scrapeText(request)
  // THEN: three readers may work, none does
  expect(seriesValue(atRest, 'db_sqlite_readers_limit')).toBe(3)
  expect(seriesValue(atRest, 'db_sqlite_readers_active')).toBe(0)

  // WHEN: the accountant's figures compute
  const heavy = inFlight(request.get(HEAVY_READ, HEAVY_WAIT))
  // THEN: a scrape made while they compute shows one reader at work
  let busy: number | undefined
  while (heavy.pending() && busy !== 1) {
    const scrape = await scrapeText(request, 120_000)
    if (heavy.pending()) busy = seriesValue(scrape, 'db_sqlite_readers_active')
  }
  expect(busy, 'no scrape answered while the heavy read ran showed one reader at work').toBe(1)
  await expectEveryCustomerFigured(await heavy.answer)
  // AND: once they are answered, none is
  expect(seriesValue(await scrapeText(request), 'db_sqlite_readers_active')).toBe(0)

  // WHEN: the same ledger runs on PostgreSQL
  await startServerWithSchema(SALES_APP, {
    databaseEngine: 'postgres',
    freshDatabase: true,
    env: { ...LONG_DEADLINE, SOVRIUM_METRICS_TOKEN: METRICS_TOKEN },
  })
  const postgres = await scrapeText(request)
  // THEN: the scrape answers with its statement gauges, and no SQLite readers
  expect(seriesValue(postgres, 'db_statement_abandoned')).toBe(0)
  expect(seriesValue(postgres, 'db_sqlite_readers_limit')).toBeUndefined()
  expect(seriesValue(postgres, 'db_sqlite_readers_active')).toBeUndefined()
  expect(seriesValue(postgres, 'db_sqlite_readers_set_aside')).toBeUndefined()
}

/** APP-SERVER-CAPACITY-READERS-007, shared by its @spec and the regression step. */
async function expectOneReaderServesInTurn(
  {
    startServerWithSchema,
    executeQuery,
    request,
  }: Omit<ReadersFixtures, 'createAuthenticatedUser'>,
  freshDatabase = false
): Promise<void> {
  // GIVEN: the chandlery's million sales on SQLite, its operator allowing one reader
  await startServerWithSchema(SALES_APP, {
    databaseEngine: 'sqlite',
    freshDatabase,
    env: {
      ...LONG_DEADLINE,
      DATABASE_SQLITE_READERS: '1',
      SOVRIUM_METRICS_TOKEN: METRICS_TOKEN,
    },
  })
  await seedSales(executeQuery)

  // WHEN: the accountant and the owner each ask for different figures at once
  const accountant = inFlight(request.get(HEAVY_READ, HEAVY_WAIT))
  const owner = inFlight(request.get(OTHER_HEAVY_READ, HEAVY_WAIT))
  const eitherPending = (): boolean => accountant.pending() || owner.pending()

  // THEN: the health probe answers five times in a row while they compute
  expect(await healthAnswersWhile(request, eitherPending, 5)).toBe(5)
  // AND: no scrape made meanwhile shows more than the one reader allowed at work
  const busySeen: number[] = []
  while (eitherPending()) {
    const scrape = await scrapeText(request, 120_000)
    const busy = seriesValue(scrape, 'db_sqlite_readers_active')
    if (busy !== undefined) busySeen.push(busy)
  }
  expect(busySeen.length, 'no scrape answered while the two reads ran').toBeGreaterThan(0)
  expect(Math.max(...busySeen)).toBeLessThanOrEqual(1)
  // AND: both are answered, each with every customer's figures
  await expectEveryCustomerFigured(await accountant.answer)
  await expectEveryCustomerFigured(await owner.answer)

  // WHEN: an operator mistypes the number of readers
  const refusalOf = (value: string): Promise<string | undefined> =>
    startServerWithSchema(SALES_APP, {
      mode: 'spawn',
      databaseEngine: 'sqlite',
      freshDatabase: true,
      env: { DATABASE_SQLITE_READERS: value },
    }).then(
      () => undefined,
      (error: unknown) => (error instanceof Error ? error.message : String(error))
    )
  // THEN: the instance does not start, and says which variable is wrong
  for (const value of ['0', 'four', '2.5', '65']) {
    expect(await refusalOf(value), `DATABASE_SQLITE_READERS=${value} started`).toContain(
      'DATABASE_SQLITE_READERS'
    )
  }
}

/**
 * APP-SERVER-CAPACITY-READERS-009, shared by its @spec and the
 * regression step. With one reader allowed, the cap of set-aside readers is
 * one: the first abandoned read is set aside, the second keeps the
 * replacement until it ends, and no reader is free or may be added.
 *
 * The deadline is a tenth of the time the heavy read takes on this machine,
 * measured first: the first read is set aside early in its work, so it still
 * computes when the second reaches its own deadline, by construction rather
 * than by the speed of the machine. The scrapes still check it.
 */
async function expectReadersAtTheirCapAnswerBusy(
  {
    startServerWithSchema,
    executeQuery,
    request,
  }: Omit<ReadersFixtures, 'createAuthenticatedUser'>,
  freshDatabase = false
): Promise<void> {
  // GIVEN: the chandlery's million sales on SQLite, its operator allowing one reader
  await startServerWithSchema(SALES_APP, {
    databaseEngine: 'sqlite',
    freshDatabase,
    env: { ...LONG_DEADLINE, DATABASE_SQLITE_READERS: '1' },
  })
  await seedSales(executeQuery)
  // AND: how long the accountant's figures take when she waits for them
  const fullRead = await measureFullRead(request)
  // AND: the operator answering every request within a tenth of that time
  await startServerWithSchema(SALES_APP, {
    databaseEngine: 'sqlite',
    env: {
      API_TIMEOUT_MS: String(Math.round(fullRead / 10)),
      DATABASE_SQLITE_READERS: '1',
      SOVRIUM_METRICS_TOKEN: METRICS_TOKEN,
    },
  })

  // AND: the accountant's figures take the one reader, and outlive her deadline
  const accountant = inFlight(request.get(HEAVY_READ, HEAVY_WAIT))
  let busy: number | undefined
  while (accountant.pending() && busy !== 1) {
    busy = seriesValue(await scrapeText(request), 'db_sqlite_readers_active')
    if (busy !== 1) await pause(SCRAPE_PAUSE_MS / 4)
  }
  expect(busy, 'the heavy read was answered before it took the reader').toBe(1)
  expect((await accountant.answer).status()).toBe(504)

  // AND: the owner's other figures, asked once she was answered, take the
  // reader that replaced hers, and outlive his deadline too
  const owner = await request.get(OTHER_HEAVY_READ, HEAVY_WAIT)
  expect(
    owner.status(),
    "the owner's read was not answered at its deadline from a reader of its own: the accountant's reader was not set aside and replaced"
  ).toBe(504)

  // AND: the operator sees both reads running for nobody, the pool full again
  // and its set-aside readers at their cap, the pool's own limit
  const atCap = await scrapeText(request)
  expect(
    seriesValue(atCap, 'db_statement_abandoned'),
    "the owner's read never ran: the accountant's reader was not set aside and replaced (or the first read ended already: too quick on this machine)"
  ).toBe(2)
  expect(seriesValue(atCap, 'db_sqlite_readers_set_aside')).toBe(1)
  expect(seriesValue(atCap, 'db_sqlite_readers_active')).toBe(1)
  expect(seriesValue(atCap, 'db_sqlite_readers_limit')).toBe(1)

  // WHEN: the health probe is asked, a clerk records a sale, and a clerk reads one
  // THEN: the health probe still answers
  expect((await request.get('/api/health', HEAVY_WAIT)).status()).toBe(200)
  // AND: the clerk's new sale is still stored and answered
  const sold = await request.post('/api/tables/sales/records', {
    data: { fields: { item: 'Storm lantern', customer: 'Lena Varga', amount: 120 } },
    ...HEAVY_WAIT,
  })
  expect(sold.status(), await sold.text()).toBe(201)
  // AND: the read of one sale is answered busy by admission, with Retry-After,
  // never 504 at its deadline and never the database's words
  const refused = await request.get('/api/tables/sales/records/1', HEAVY_WAIT)
  const text = await refused.text()
  expect(
    refused.status(),
    'a read arriving with every reader held and the set-aside readers at their cap waited for a reader instead of being answered busy'
  ).toBe(503)
  expect(refused.headers()['retry-after'], 'a busy answer without Retry-After').toMatch(/^\d+$/)
  expect(Number(refused.headers()['retry-after'])).toBeGreaterThanOrEqual(1)
  expect(JSON.parse(text)).toMatchObject({
    success: false,
    error: 'busy',
    code: 'SERVICE_UNAVAILABLE',
  })
  expect(text).not.toMatch(/sqlite|SQLITE_|statement|sales/i)
  // AND: it was refused at the cap, both reads still running for nobody
  expect(
    seriesValue(await scrapeText(request), 'db_statement_abandoned'),
    'a held read ended before the busy answer: too quick on this machine'
  ).toBe(2)

  // WHEN: the two abandoned reads end by themselves
  // THEN: no reader is at work or set aside, and nothing runs for nobody
  expect(await scrapeUntil(request, readersAtRest), 'the held readers never came back').toBe(true)
  // AND: the next read of one sale answers
  await expectOrderOneRead(await request.get('/api/tables/sales/records/1', HEAVY_WAIT))
}

/** The chandlery's ledger with its archive: three years of sales, three times the current one. */
const ARCHIVED_SALES_APP = {
  ...SALES_APP,
  tables: [
    ...SALES_APP.tables,
    {
      id: 2,
      name: 'sales_archive',
      fields: [
        { id: 1, name: 'item', type: 'single-line-text', required: true },
        { id: 2, name: 'customer', type: 'single-line-text' },
        { id: 3, name: 'amount', type: 'integer' },
      ],
      permissions: FULL_ACCESS,
    },
  ],
} as const

/** The owner's figures over the archive: the heavy read, on three times the sales. */
const ARCHIVE_HEAVY_READ =
  '/api/tables/sales_archive/aggregate?groupBy=customer&aggregate=amount:p90,amount:p95'

/**
 * APP-SERVER-CAPACITY-READERS-012, shared by its @spec and the regression
 * step. `-009`'s cap, one step later: the set-aside reader closes
 * while the read holding the pool still computes. That held read is a read
 * nobody waits for, and the slot that freed is where such a read goes, so the
 * next read is served on a fresh reader at once, never left to wait for a read
 * no one wants (L7: refuse fast, never let a reader wait for nothing).
 *
 * The order comes from the data, not from a clock: an abandoned read runs to
 * the end of the statement it is in, and the owner's statement reads three
 * times the sales the accountant's does. So the accountant's set-aside read
 * ends while the owner's held one still computes, on any machine. The scrapes
 * check it: hers ended (one read counted for nobody), his still runs (still
 * counted after the clerk's answer).
 */
async function expectFreedSlotTakesHeldRead(
  {
    startServerWithSchema,
    executeQuery,
    request,
  }: Omit<ReadersFixtures, 'createAuthenticatedUser'>,
  freshDatabase = false
): Promise<void> {
  // GIVEN: the chandlery's million sales and its archive of three million on
  // SQLite, its operator allowing one reader
  await startServerWithSchema(ARCHIVED_SALES_APP, {
    databaseEngine: 'sqlite',
    freshDatabase,
    env: { ...LONG_DEADLINE, DATABASE_SQLITE_READERS: '1' },
  })
  await seedSales(executeQuery)
  for (let year = 1; year <= 3; year++) {
    await executeQuery(
      'INSERT INTO sales_archive (item, customer, amount) SELECT item, customer, amount FROM sales'
    )
  }
  // AND: how long the accountant's figures take when she waits for them
  const fullRead = await measureFullRead(request)
  // AND: the operator answering every request within a tenth of that time
  await startServerWithSchema(ARCHIVED_SALES_APP, {
    databaseEngine: 'sqlite',
    env: {
      API_TIMEOUT_MS: String(Math.round(fullRead / 10)),
      DATABASE_SQLITE_READERS: '1',
      SOVRIUM_METRICS_TOKEN: METRICS_TOKEN,
    },
  })

  // AND: the accountant's figures outlive her deadline, and her reader is set aside
  expect((await request.get(HEAVY_READ, HEAVY_WAIT)).status()).toBe(504)
  // AND: the owner's figures over the archive, asked once she was answered,
  // take the reader that replaced hers and outlive his deadline too, holding
  // the pool at the cap
  expect((await request.get(ARCHIVE_HEAVY_READ, HEAVY_WAIT)).status()).toBe(504)
  const atCap = await scrapeText(request)
  expect(
    seriesValue(atCap, 'db_statement_abandoned'),
    "the accountant's read ended before the owner's held the pool: too quick on this machine"
  ).toBe(2)
  expect(seriesValue(atCap, 'db_sqlite_readers_set_aside')).toBe(1)
  expect(seriesValue(atCap, 'db_sqlite_readers_active')).toBe(1)

  // WHEN: the accountant's read ends by itself while the owner's still computes
  expect(
    await scrapeUntil(
      request,
      (scrape) => (seriesValue(scrape, 'db_statement_abandoned') ?? 2) <= 1
    ),
    'the two abandoned reads never ended'
  ).toBe(true)
  expect(
    seriesValue(await scrapeText(request), 'db_statement_abandoned'),
    "both abandoned reads ended together: the owner's was too quick on this machine"
  ).toBe(1)

  // THEN: a clerk's read of one sale is served at once, on a fresh reader
  const clerk = await request.get('/api/tables/sales/records/1', HEAVY_WAIT)
  expect(
    clerk.status(),
    "the read of one sale waited for the owner's held read, though a set-aside slot had freed for it: it was answered at its deadline instead of on a fresh reader"
  ).toBe(200)
  await expectOrderOneRead(clerk)
  // AND: answered while the owner's read still computes for nobody
  const meanwhile = await scrapeText(request)
  expect(
    seriesValue(meanwhile, 'db_statement_abandoned'),
    "the owner's read ended before the clerk's answer: too quick on this machine"
  ).toBe(1)
  // AND: the operator sees the owner's reader set aside, and none of the pool's at work
  expect(seriesValue(meanwhile, 'db_sqlite_readers_set_aside')).toBe(1)
  expect(seriesValue(meanwhile, 'db_sqlite_readers_active')).toBe(0)

  // WHEN: the owner's read ends by itself
  // THEN: no reader is at work or set aside, and nothing runs for nobody
  expect(await scrapeUntil(request, readersAtRest), 'the held readers never came back').toBe(true)
}

/**
 * APP-SERVER-CAPACITY-READERS-010, shared by its @spec and the regression
 * step. The expected default is computed from the cores of the machine the
 * server runs on, which is this one: on a machine of five cores or fewer the
 * ceiling does not bind and the criterion holds either way.
 */
async function expectDefaultReadersAtMostFour({
  startServerWithSchema,
  request,
}: Pick<ReadersFixtures, 'startServerWithSchema' | 'request'>): Promise<void> {
  // GIVEN: the chandlery's ledger on SQLite, its operator leaving the number of readers unset
  await startServerWithSchema(SALES_APP, {
    databaseEngine: 'sqlite',
    freshDatabase: true,
    env: { ...LONG_DEADLINE, SOVRIUM_METRICS_TOKEN: METRICS_TOKEN },
  })

  // WHEN: the operator scrapes the metrics
  const unset = await scrapeText(request)

  // THEN: the readers allowed are the machine's cores less one, at least two and at most four
  const cores = availableParallelism()
  expect(
    seriesValue(unset, 'db_sqlite_readers_limit'),
    `the default on a machine of ${String(cores)} cores`
  ).toBe(Math.min(4, Math.max(2, cores - 1)))

  // WHEN: the operator asks for six readers
  await startServerWithSchema(SALES_APP, {
    databaseEngine: 'sqlite',
    env: { ...LONG_DEADLINE, DATABASE_SQLITE_READERS: '6', SOVRIUM_METRICS_TOKEN: METRICS_TOKEN },
  })
  // THEN: six are allowed: the ceiling bounds the default, never the operator's choice
  expect(seriesValue(await scrapeText(request), 'db_sqlite_readers_limit')).toBe(6)
}

/** At most one sale a second from the clerk of `-011`: 60 a minute, half her write budget. */
const SALE_PACE_MS = 1000

/** The heavy read of two grouping levels: every customer, then each sale amount within it. */
const TWO_LEVEL_READ = '/api/tables/sales/records?groupBy=customer,amount&limit=1'

/**
 * APP-SERVER-CAPACITY-READERS-011, shared by its @spec and the regression
 * step: -001 for a grouped read of several levels.
 *
 * The grouped list first reads its page and its total on a reader, then its
 * groups, so "answers arrived while it was pending" alone would pass on the
 * answers sent before the groups start. The criterion asks instead that no
 * answer sent while it is pending waits half as long as the whole read takes:
 * a read computed on the server's own thread keeps a probe waiting for nearly
 * all of it, one computed beside it for almost none.
 *
 * The clerk works signed in, as in `-005`, and records a sale at most once a
 * second. Anonymous, her sales would meet the visitor's create limit (10 a
 * minute) as soon as the read lasts a few seconds, and be answered `429`: the
 * criterion is what waits on the grouped read, never that limit. Signed in, a
 * sale a second stays under the write budget of a window (120 a minute)
 * however long the read lasts, and her reads of one sale, one a turn, under
 * the read budget (600).
 */
async function expectSqliteAnswersBesideTwoLevelRead({
  startServerWithSchema,
  executeQuery,
  request,
  createAuthenticatedUser,
}: ReadersFixtures): Promise<void> {
  // GIVEN: the chandlery's million sales on SQLite, and its clerk signed in
  await startServerWithSchema(SALES_APP, {
    databaseEngine: 'sqlite',
    freshDatabase: true,
    env: LONG_DEADLINE,
  })
  await seedSales(executeQuery)
  await createAuthenticatedUser({ email: 'clerk-two-levels@chandlery.example' })

  // WHEN: the accountant lists the sales grouped by customer, then by amount,
  // while the clerk keeps asking the health probe, reading one sale and recording one
  const sent = Date.now()
  const heavy = inFlight(request.get(TWO_LEVEL_READ, HEAVY_WAIT))
  const waits: Array<{ readonly what: string; readonly waited: number }> = []
  const timed = async <T>(what: string, ask: () => Promise<T>): Promise<T> => {
    const asked = Date.now()
    const result = await ask()
    waits.push({ what, waited: Date.now() - asked })
    return result
  }
  let recorded = 0
  let lastSaleAt = 0
  while (heavy.pending()) {
    const health = await timed('health probe', () => request.get('/api/health', HEAVY_WAIT))
    expect(health.status()).toBe(200)
    await expectOrderOneRead(
      await timed('read of one sale', () => request.get('/api/tables/sales/records/1', HEAVY_WAIT))
    )
    // A clerk's pace: one sale a second at most, the first at once
    if (Date.now() - lastSaleAt < SALE_PACE_MS) {
      if (heavy.pending()) await pause(2 * SCRAPE_PAUSE_MS)
      continue
    }
    lastSaleAt = Date.now()
    const sold = await timed('new sale', () =>
      request.post('/api/tables/sales/records', {
        data: {
          fields: {
            item: `Storm lantern ${String(recorded + 1)}`,
            customer: 'Lena Varga',
            amount: 120,
          },
        },
        ...HEAVY_WAIT,
      })
    )
    expect(sold.status(), await sold.text()).toBe(201)
    recorded += 1
    // The probe and the read of one sale pause too: under the per-address limit
    if (heavy.pending()) await pause(2 * SCRAPE_PAUSE_MS)
  }
  const answer = await heavy.answer
  const wholeRead = Date.now() - sent

  // THEN: none of them waited half as long as her grouped read took
  const longest = waits.reduce((max, wait) => (wait.waited > max.waited ? wait : max), {
    what: 'nothing',
    waited: 0,
  })
  expect(
    longest.waited,
    `the ${longest.what} waited ${String(longest.waited)} ms of a ${String(wholeRead)} ms read grouped on two levels: its groups run on the thread that serves requests`
  ).toBeLessThan(wholeRead / 2)
  // AND: every sale the clerk was answered for is stored once
  const stored = await executeQuery(
    "SELECT count(*) AS n FROM sales WHERE item LIKE 'Storm lantern %'"
  )
  expect(Number(stored.rows[0]?.n)).toBe(recorded)

  // AND: her groups name every customer at the first level
  expect(answer.status(), await answer.text()).toBe(200)
  const groups =
    ((await answer.json()) as { groups?: ReadonlyArray<{ path: unknown[]; name: string | null }> })
      .groups ?? []
  expect(
    new Set(groups.filter((group) => group.path.length === 1).map((group) => group.name))
  ).toEqual(new Set(SALES_CUSTOMERS))
  expect(
    groups.some((group) => group.path.length === 2),
    'no group at the second level'
  ).toBe(true)
}

/** APP-SERVER-CAPACITY-READERS-002, shared by its @spec and the regression step. */
async function expectAbandonedReadSetAside(
  {
    startServerWithSchema,
    executeQuery,
    request,
  }: Omit<ReadersFixtures, 'createAuthenticatedUser'>,
  freshDatabase = false
): Promise<void> {
  // GIVEN: the chandlery's million sales on SQLite, its operator allowing
  // one reader and scraping the metrics
  const server = await startServerWithSchema(SALES_APP, {
    databaseEngine: 'sqlite',
    freshDatabase,
    env: {
      ...LONG_DEADLINE,
      DATABASE_SQLITE_READERS: '1',
      SOVRIUM_METRICS_TOKEN: METRICS_TOKEN,
    },
  })
  await seedSales(executeQuery)
  // AND: how long the accountant's figures take when she waits for them
  const fullRead = await measureFullRead(request)

  // WHEN: she asks for other figures over the same sales, as heavy, and
  // gives up after a tenth of that time, closing her connection, once:
  // a client that asks again is a second read, not the same one leaving
  const gaveUp = await fetch(`${server.url}${OTHER_HEAVY_READ}`, {
    signal: AbortSignal.timeout(Math.round(fullRead / 10)),
  }).then(
    (answer) => `answered ${String(answer.status)}`,
    (error: unknown) => (error instanceof Error ? error.name : String(error))
  )
  expect(gaveUp, 'her read was answered before she gave up').toBe('TimeoutError')
  // AND: the server has seen her leave: her read runs on, for nobody
  expect(
    await scrapeUntil(request, (scrape) => seriesValue(scrape, 'db_statement_abandoned') === 1),
    'the server never counted her read as abandoned'
  ).toBe(true)

  // THEN: a clerk's read of one sale answers, on a reader that replaced hers
  await expectOrderOneRead(await request.get('/api/tables/sales/records/1', HEAVY_WAIT))
  // AND: answered while her read still runs: it did not wait for it
  const meanwhile = await scrapeText(request)
  expect(
    seriesValue(meanwhile, 'db_statement_abandoned'),
    'the read of one sale waited for her abandoned read to end: her reader was not set aside and replaced (or her read is too quick on this machine)'
  ).toBe(1)
  // AND: the operator sees her reader set aside, and none of the pool's at work
  expect(seriesValue(meanwhile, 'db_sqlite_readers_set_aside')).toBe(1)
  expect(seriesValue(meanwhile, 'db_sqlite_readers_active')).toBe(0)

  // WHEN: her read ends by itself
  // THEN: no reader is set aside or at work, and nothing runs for nobody
  expect(await scrapeUntil(request, readersAtRest), 'her set-aside reader never closed').toBe(true)
  // AND: the next read of one sale answers
  await expectOrderOneRead(await request.get('/api/tables/sales/records/1', HEAVY_WAIT))
}

/** APP-SERVER-CAPACITY-READERS-003, shared by its @spec and the regression step. */
async function expectTimedOutReadAnsweredAndSetAside(
  {
    startServerWithSchema,
    executeQuery,
    request,
  }: Omit<ReadersFixtures, 'createAuthenticatedUser'>,
  freshDatabase = false
): Promise<void> {
  // GIVEN: the chandlery's million sales on SQLite, whose operator allows one
  // reader and caps a statement at half a second under a one-minute deadline
  await startServerWithSchema(SALES_APP, {
    databaseEngine: 'sqlite',
    freshDatabase,
    env: {
      ...LONG_DEADLINE,
      DATABASE_SQLITE_READERS: '1',
      DATABASE_STATEMENT_TIMEOUT_MS: '500',
      SOVRIUM_METRICS_TOKEN: METRICS_TOKEN,
    },
  })
  await seedSales(executeQuery)

  // WHEN: the accountant asks for every customer's median and 99th-percentile sale
  const answer = await request.get(HEAVY_READ, HEAVY_WAIT)

  // THEN: she is answered 504, the answer PostgreSQL gives, never her figures late
  const text = await answer.text()
  expect(
    answer.status(),
    'her read was answered when it ended, not at DATABASE_STATEMENT_TIMEOUT_MS'
  ).toBe(504)
  expect(JSON.parse(text)).toMatchObject({ success: false, code: 'GATEWAY_TIMEOUT' })
  // AND: the answer carries nothing of the database's own error
  expect(text).not.toMatch(/interrupt|sqlite|SQLITE_|statement|sales/i)
  // AND: the operator sees her read still computing for nobody
  expect(
    seriesValue(await scrapeText(request), 'db_statement_abandoned'),
    'her timed-out read is not counted as running for nobody'
  ).toBe(1)

  // AND: a clerk's read of one sale answers, on a reader that replaced hers
  await expectOrderOneRead(await request.get('/api/tables/sales/records/1', HEAVY_WAIT))
  // AND: answered while her read still computes: it did not wait for it
  const meanwhile = await scrapeText(request)
  expect(
    seriesValue(meanwhile, 'db_statement_abandoned'),
    'the read of one sale waited for her timed-out read to end: her reader was not set aside and replaced (or her read is too quick on this machine)'
  ).toBe(1)
  expect(seriesValue(meanwhile, 'db_sqlite_readers_set_aside')).toBe(1)

  // WHEN: her read ends by itself
  // THEN: it is no longer counted, and no reader is set aside or at work
  expect(await scrapeUntil(request, readersAtRest), 'her set-aside reader never closed').toBe(true)
}

test.describe('US-INFRASTRUCTURE-SERVER-CAPACITY-SQLITE-READERS: SQLite reads beside the server', () => {
  test(
    'APP-SERVER-CAPACITY-READERS-001: on SQLite, while a heavy grouped read runs, the health probe answers five times in a row, a read of one record answers and a new record is stored, all before the heavy read is answered',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      test.setTimeout(180_000)
      // GIVEN: the chandlery's million sales on SQLite
      // WHEN: the accountant asks for every customer's median and 99th-percentile sale
      // THEN: health, a read of one sale and a new sale are all answered before her figures
      await expectSqliteAnswersBesideHeavyRead({ startServerWithSchema, executeQuery, request })
    }
  )

  test(
    'APP-SERVER-CAPACITY-READERS-002: on SQLite with one reader, a heavy read whose client leaves gives its reader back at once: the next read of one record is answered while the abandoned read is still counted and its reader counted as set aside, and both return to zero once it ends by itself',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      test.setTimeout(240_000)
      // GIVEN: a million sales on SQLite, one reader allowed, the full read measured
      // WHEN: the accountant gives up on other heavy figures after a tenth of that time
      // THEN: the next read of one sale is served while hers still runs, and the readers come back
      await expectAbandonedReadSetAside({ startServerWithSchema, executeQuery, request })
    }
  )

  test(
    'APP-SERVER-CAPACITY-READERS-003: on SQLite with one reader, a heavy read held past DATABASE_STATEMENT_TIMEOUT_MS is answered 504 with the deadline envelope and no database error text, the abandoned read is counted until it ends, and the next read of one record is answered while it still computes',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      test.setTimeout(240_000)
      // GIVEN: a million sales on SQLite, one reader allowed, statements capped at half a second
      // WHEN: the accountant asks for the heavy figures
      // THEN: she is answered 504 at the cap, her read counted until it ends, and the next read served meanwhile
      await expectTimedOutReadAnsweredAndSetAside({ startServerWithSchema, executeQuery, request })
    }
  )

  test(
    'APP-SERVER-CAPACITY-READERS-004: on both engines, a reader sees her own write in her next read, and readers counting the records while a batch is stored see it whole or not at all',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
      // GIVEN: the chandlery's first twelve sales, on SQLite then on PostgreSQL
      // WHEN: the clerk records ten sales one by one, then forty in one batch
      // THEN: each read after an answer sees it, and every count sees the batch whole or not at all
      await expectOwnWritesSeenAndBatchesWhole({
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedUser,
      })
    }
  )

  test(
    'APP-SERVER-CAPACITY-READERS-005: on SQLite, fifteen records sent at once while a heavy read runs are each stored once and answered 201, never refused as locked',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
      test.setTimeout(180_000)
      // GIVEN: a million sales on SQLite and the accountant's figures computing
      // WHEN: the clerk records fifteen sales at once
      // THEN: each is answered 201 and stored once, and the figures still come
      await expectWritesStoredBesideHeavyRead({
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedUser,
      })
    }
  )

  test(
    'APP-SERVER-CAPACITY-READERS-006: on SQLite the metrics scrape reports how many readers are busy and how many may be, one while a heavy read runs and none after it; on PostgreSQL it reports no SQLite readers',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      test.setTimeout(240_000)
      // GIVEN: a million sales on SQLite, three readers allowed, the metrics scraped
      // WHEN: the operator scrapes at rest, while the figures compute, after them, and on PostgreSQL
      // THEN: three may work, one does while they compute, none after; PostgreSQL has none
      await expectReaderGauges({ startServerWithSchema, executeQuery, request })
    }
  )

  test(
    'APP-SERVER-CAPACITY-READERS-007: on SQLite with DATABASE_SQLITE_READERS=1 two heavy reads at once are both answered, one after the other, while the health probe keeps answering; a value that is not a whole number from 1 stops the start',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      test.setTimeout(240_000)
      // GIVEN: a million sales on SQLite, one reader allowed
      // WHEN: two heavy reads are asked at once, then the reader count is mistyped
      // THEN: both are answered in turn while health answers; a wrong count stops the start
      await expectOneReaderServesInTurn({ startServerWithSchema, executeQuery, request })
    }
  )

  test(
    'APP-SERVER-CAPACITY-READERS-008: on PostgreSQL, while a heavy grouped read runs, the health probe answers five times in a row, a read of one record answers and a new record is stored, all before the heavy read is answered',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      test.setTimeout(180_000)
      // GIVEN: a million sales on PostgreSQL
      // WHEN: the accountant asks for every customer's median and 99th-percentile sale
      // THEN: health, a read of one sale and a new sale are all answered before her figures
      await expectPostgresAnswersBesideHeavyRead({ startServerWithSchema, executeQuery, request })
    }
  )

  test(
    'APP-SERVER-CAPACITY-READERS-009: on SQLite, with readers set aside up to the pool limit and the pool held again by reads that outlived their requests, health answers, a record is stored, a new read is answered busy with 503 and Retry-After, never 504 at its deadline, and one record reads once the held reads end',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      test.setTimeout(240_000)
      // GIVEN: a million sales on SQLite, one reader allowed, a deadline a tenth of the
      // heavy read's time, and two heavy reads abandoned at their deadlines, one set
      // aside, one holding the pool
      // WHEN: health, a write and a read of one sale are asked
      // THEN: health and the write answer, the read is answered busy, and the readers come back
      await expectReadersAtTheirCapAnswerBusy({ startServerWithSchema, executeQuery, request })
    }
  )

  test(
    'APP-SERVER-CAPACITY-READERS-010: on SQLite with DATABASE_SQLITE_READERS unset the readers allowed are the machine cores less one, at least 2 and at most 4, and a value the operator sets above 4 is honoured',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, request }) => {
      // GIVEN: the ledger on SQLite, the number of readers unset, then set to six
      // WHEN: the operator scrapes the metrics each time
      // THEN: the default is the cores less one within 2 to 4, and six is six
      await expectDefaultReadersAtMostFour({ startServerWithSchema, request })
    }
  )

  test(
    'APP-SERVER-CAPACITY-READERS-011: on SQLite, while a heavy read grouped on two levels runs, the health probe, a read of one record and a new record keep being answered, none waiting half as long as the grouped read takes, and every record answered is stored once',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
      test.setTimeout(180_000)
      // GIVEN: the chandlery's million sales on SQLite, its clerk signed in
      // WHEN: the accountant lists them grouped by customer, then by amount, while the clerk keeps working
      // THEN: no health probe, read of one sale or new sale waits half as long as her grouped read
      await expectSqliteAnswersBesideTwoLevelRead({
        startServerWithSchema,
        executeQuery,
        request,
        createAuthenticatedUser,
      })
    }
  )

  test(
    'APP-SERVER-CAPACITY-READERS-012: on SQLite with one reader, when a set-aside reader closes while a read nobody waits for still holds the pool, that read takes the freed set-aside slot and the next read of one record is answered at once on a fresh reader, never left to wait for it until its deadline',
    { tag: ['@spec', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request }) => {
      test.setTimeout(240_000)
      // GIVEN: a million sales and an archive of three million on SQLite, one reader allowed,
      // a deadline a tenth of the heavy read's time, the accountant's read set aside and the
      // owner's heavier one holding the pool, both abandoned
      // WHEN: the set-aside read ends while the held one still computes, and a clerk reads one sale
      // THEN: the clerk is answered at once on a fresh reader, the held read now set aside
      await expectFreedSlotTakesHeldRead({ startServerWithSchema, executeQuery, request })
    }
  )

  test(
    'APP-SERVER-CAPACITY-READERS-REGRESSION: reads keep their answers and their isolation beside a heavy read, and writes are never lost',
    { tag: ['@regression', '@domain:infrastructure'] },
    async ({ startServerWithSchema, executeQuery, request, createAuthenticatedUser }) => {
      test.setTimeout(1_200_000)

      await test.step('APP-SERVER-CAPACITY-READERS-004: on both engines a reader sees her own write next, and a batch whole or not at all', async () => {
        await expectOwnWritesSeenAndBatchesWhole({
          startServerWithSchema,
          executeQuery,
          request,
          createAuthenticatedUser,
        })
      })

      // Fresh databases from here: the step above left its sales on both engines
      await test.step('APP-SERVER-CAPACITY-READERS-005: on SQLite fifteen sales sent beside a heavy read are each stored once', async () => {
        await expectWritesStoredBesideHeavyRead(
          { startServerWithSchema, executeQuery, request, createAuthenticatedUser },
          true
        )
      })

      await test.step('APP-SERVER-CAPACITY-READERS-001: on SQLite the instance keeps answering beside a heavy read', async () => {
        await expectSqliteAnswersBesideHeavyRead(
          { startServerWithSchema, executeQuery, request },
          true
        )
      })

      await test.step('APP-SERVER-CAPACITY-READERS-011: on SQLite the instance keeps answering beside a read grouped on two levels', async () => {
        await expectSqliteAnswersBesideTwoLevelRead({
          startServerWithSchema,
          executeQuery,
          request,
          createAuthenticatedUser,
        })
      })

      await test.step('APP-SERVER-CAPACITY-READERS-008: on PostgreSQL the instance keeps answering beside a heavy read', async () => {
        await expectPostgresAnswersBesideHeavyRead(
          { startServerWithSchema, executeQuery, request },
          true
        )
      })

      await test.step('APP-SERVER-CAPACITY-READERS-006: on SQLite the scrape counts the readers at work and allowed, and on PostgreSQL none', async () => {
        await expectReaderGauges({ startServerWithSchema, executeQuery, request }, true)
      })

      await test.step('APP-SERVER-CAPACITY-READERS-007: on SQLite one reader serves two heavy reads in turn, and a wrong count stops the start', async () => {
        await expectOneReaderServesInTurn({ startServerWithSchema, executeQuery, request }, true)
      })

      await test.step('APP-SERVER-CAPACITY-READERS-003: on SQLite a read past DATABASE_STATEMENT_TIMEOUT_MS is answered 504 at it, and its reader set aside', async () => {
        await expectTimedOutReadAnsweredAndSetAside(
          { startServerWithSchema, executeQuery, request },
          true
        )
      })

      await test.step('APP-SERVER-CAPACITY-READERS-002: on SQLite a read whose client leaves is set aside, and its reader replaced', async () => {
        await expectAbandonedReadSetAside({ startServerWithSchema, executeQuery, request }, true)
      })

      await test.step('APP-SERVER-CAPACITY-READERS-009: on SQLite, set-aside readers at their cap, a new read is answered busy', async () => {
        await expectReadersAtTheirCapAnswerBusy(
          { startServerWithSchema, executeQuery, request },
          true
        )
      })

      await test.step('APP-SERVER-CAPACITY-READERS-012: on SQLite a freed set-aside slot takes the held read, and the next read is served at once', async () => {
        await expectFreedSlotTakesHeldRead({ startServerWithSchema, executeQuery, request }, true)
      })

      await test.step('APP-SERVER-CAPACITY-READERS-010: on SQLite the default readers are the cores less one, 2 to 4, and six set is six', async () => {
        await expectDefaultReadersAtMostFour({ startServerWithSchema, request })
      })
    }
  )
})
