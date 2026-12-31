/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  test,
  expect,
  eachDialect,
  createTempConfigFile,
  cleanupTempConfigFile,
} from '@/specs/fixtures'
import {
  createTelemetryCollector,
  readRunDbCost,
  startTelemetryServer,
  type CollectedRequest,
  type TelemetryCollector,
} from '@/specs/fixtures/telemetry'
import type { ServerFixtures } from '@/specs/fixtures'
import type { APIRequestContext, APIResponse } from '@playwright/test'

/**
 * E2E Tests for Record-Listing Query Cost (N+1 invariants)
 *
 * These are the N+1 pins for the record read path. They assert nothing about
 * the CONTENT of a listing — `specs/records-api/filtering-sorting/**` owns that — only about how
 * much database work producing it costs.
 *
 * ## Why a query count and not a stopwatch
 *
 * Per-row fan-out has no behavioural symptom: a listing that resolves each
 * row's lookups with its own SELECT returns exactly the same JSON as one that
 * resolves all of them in a single JOIN. Wall-clock separates them only on a
 * loaded machine, which makes it a flake generator rather than an oracle. The
 * per-request statement count separates them deterministically, on any machine.
 *
 * The instrument is `SOVRIUM_DB_QUERY_HEADER=on` →
 * `X-Sovrium-Db-Queries: <n>` (`src/infrastructure/server/middleware/
 * db-query-count-header.ts`). It is OFF by default and must stay that way: an unauthenticated
 * caller must not be able to tell one 404 from another by its cost.
 *
 * Governing pattern: `docs/architecture/patterns/bounded-database-fan-out.md`.
 *
 * ## -001 to -003: lookups and the catalog probe
 * The read path resolves lookup fields through the database VIEW that backs a lookup-bearing table
 * (`src/infrastructure/database/lookup/`), so the value of every lookup on every row arrives in the
 * same SELECT that fetches the row. `-001` and `-002` exist so that a rewrite resolving lookups per
 * row fails here instead of in production.
 *
 * `-003` holds the catalog probe to once per REQUEST rather than once per transaction, so a listing
 * does not spend two `information_schema` / `pragma_table_info` round-trips answering one question.
 *
 * ## -004 and -005: grouped listings, and a second instrument
 *
 * Partitioning the whole table in memory for `?groupBy=` would cost ONE statement however large the
 * table is, so the query count could not see it. What would grow is the rows that statement brings
 * back, so these pins also read `X-Sovrium-Db-Rows: <n>`, the rows the database returned while
 * serving the request (same opt-in toggle, same default-off rule). The grouping runs in SQL, one
 * `GROUP BY` per level (DEC-265).
 */

/**
 * Every read this file measures is computed, never answered from memory.
 *
 * A signed-in reader's records read is kept once answered, and her next
 * identical read with nothing written is served from memory at the cost of her
 * identity alone (`APP-PAGES-READ-SET-CACHE-012`). The criteria here are about
 * what computing a listing costs, so each read names a generation floor no
 * write has reached on the table it lists: the engine reads such a request live
 * and keeps nothing of it (`APP-PAGES-READ-SET-CACHE-007`), at what the same
 * read costs uncached. The warm-up before each measurement still burns the
 * process's one-time warm-up; it leaves no answer behind.
 */
const COMPUTED_READ = (table: string): Record<string, string> => ({
  'X-Sovrium-Min-Generation': JSON.stringify({ [table]: 1_000_000_000 }),
})

/** Fixed set of source columns the lookup fields read through the relationship. */
const LOOKUP_FIELDS = ['customer_name', 'customer_email', 'customer_city'] as const

/**
 * Absolute ceiling for one full-page listing.
 *
 * The catalog is asked about `deleted_at` once per request, from a per-request memo
 * (`src/infrastructure/database/sql/catalog-request-cache.ts`), however many transactions ask it.
 * `API-RECORDS-QUERY-COST-003` pins that property; see the note there for why the pin is a
 * DIFFERENCE and not an absolute number.
 * A listing costs the same however many rows it returns, however many the table holds and however
 * many lookup fields it carries. The extra statement on the first request is a one-time per-process
 * warm-up, which is why every measurement below is preceded by a throwaway request.
 *
 * The ceiling is 20: well above what a listing costs, and ~5x below the ~109 a per-row fan-out
 * would cost at a 100-row page. Tight enough that reintroducing per-row resolution fails
 * immediately, loose enough that adding one legitimate query to the read path does not. It is
 * deliberately NOT tightened: a ceiling one above the current cost would fail on the next
 * legitimate query added anywhere in the request — session lookup, role read, group read — none of
 * which is what this file is about. Raising it should be a conscious edit with a diff and a reason;
 * a number nobody ever touches is decoration.
 */
const FULL_PAGE_QUERY_CEILING = 20

/**
 * The widest page `GET /api/tables/:table/records` will serve.
 *
 * `paginationSchema` (`src/domain/models/api/common.ts`) caps `limit`
 * at 100 on the RESPONSE. A request naming a wider page answers **400**
 * (`API-TABLES-RECORDS-LIST-050`), so 100 is the largest listing these pins can measure — see the
 * note on `API-RECORDS-QUERY-COST-002`.
 */
const MAX_PAGE = 100

const CUSTOMER_COUNT = 25

/**
 * App with a 3-lookup `orders` table — the shape both criteria name.
 *
 * `as const` on the WHOLE object, not on individual `type:` values:
 * `auth.strategies` is a NON-EMPTY TUPLE in AppSchema, and a plain array
 * literal provides "no match for required element at position 0". Playwright's
 * runner does not typecheck, so this fails only under `bun run typecheck`.
 */
const lookupApp = {
  name: 'record-listing-query-cost-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'customers',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'email', type: 'email' },
        { id: 3, name: 'city', type: 'single-line-text' },
      ],
    },
    {
      id: 2,
      name: 'orders',
      fields: [
        {
          id: 1,
          name: 'customer_id',
          type: 'relationship',
          relatedTable: 'customers',
          relationType: 'many-to-one',
        },
        { id: 2, name: 'amount', type: 'decimal' },
        {
          id: 3,
          name: 'customer_name',
          type: 'lookup',
          relationshipField: 'customer_id',
          relatedField: 'name',
        },
        {
          id: 4,
          name: 'customer_email',
          type: 'lookup',
          relationshipField: 'customer_id',
          relatedField: 'email',
        },
        {
          id: 5,
          name: 'customer_city',
          type: 'lookup',
          relationshipField: 'customer_id',
          relatedField: 'city',
        },
      ],
    },
  ],
} as const

/**
 * Read the per-request query count, GUARDING the oracle first.
 *
 * A missing header would make `Number(undefined)` read as `NaN` and a stray
 * `?? 0` read as zero — either way every assertion below would pass against a
 * build that reports nothing at all. Assert the header is present before
 * trusting the number.
 */
const readQueryCount = (response: APIResponse): number => {
  const raw = response.headers()['x-sovrium-db-queries']
  expect(
    raw,
    'X-Sovrium-Db-Queries missing — the query-count seam is not reporting, so this test proves nothing'
  ).toBeDefined()
  return Number(raw)
}

/** A register searched by its title, for the typo-tolerant search cost (API-RECORDS-QUERY-COST-020). */
const TYPO_REGISTER_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'documents',
      fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
      permissions: { read: 'authenticated' },
    },
  ],
} as const

/**
 * Bank statements numbered `from` to `to`; the first batch also holds the one
 * invoice the searches look for.
 */
const seedTypoRegister = async (
  executeQuery: (sql: string) => Promise<unknown>,
  from: number,
  to: number
): Promise<void> => {
  const statements = Array.from(
    { length: to - from + 1 },
    (_, index) => `('Relevé bancaire n° ${from + index}')`
  )
  const invoice = from === 1 ? ["('Facture mars 2026')"] : []
  await executeQuery(
    `INSERT INTO documents (title) VALUES ${[...invoice, ...statements].join(', ')}`
  )
}

/** One live `?q=` read of the register: the titles it answers and the statements it cost. */
const searchCost = async (
  request: APIRequestContext,
  term: string
): Promise<{ readonly titles: readonly string[]; readonly statements: number }> => {
  const response = await request.get('/api/tables/documents/records', {
    headers: COMPUTED_READ('documents'),
    params: { q: term, limit: '20' },
  })
  expect(response.status(), await response.text()).toBe(200)
  const body = (await response.json()) as {
    records: readonly { fields: { title: string } }[]
  }
  return {
    titles: body.records.map((record) => record.fields.title),
    statements: readQueryCount(response),
  }
}

/** The three searches the typo cost compares: an exact hit, a short miss, a typo. */
const measureTypoSearches = async (request: APIRequestContext) => ({
  // Found exactly: no second try.
  exact: await searchCost(request, 'facture'),
  // A miss of words shorter than four letters: it can never be tried again.
  cannotRetry: await searchCost(request, 'zq'),
  // A miss one letter away from the invoice: tried again.
  typo: await searchCost(request, 'facure'),
})

/** A help centre anyone may read, for the grouped search cost (API-RECORDS-QUERY-COST-021). */
const GROUPED_HELP_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'guides',
      fields: [{ id: 1, name: 'title', type: 'single-line-text', required: true }],
      permissions: { read: 'all' },
    },
    {
      id: 2,
      name: 'questions',
      fields: [{ id: 1, name: 'question', type: 'single-line-text', required: true }],
      permissions: { read: 'all' },
    },
  ],
  pages: [
    {
      name: 'help',
      path: '/help',
      components: [{ type: 'search-input', scope: 'records', tables: ['guides', 'questions'] }],
    },
  ],
} as const

/** Twelve refund guides, three others, and two questions, one about refunds. */
const seedGroupedHelp = async (executeQuery: (sql: string) => Promise<unknown>): Promise<void> => {
  const guides = [
    ...Array.from({ length: 12 }, (_, index) => `('Refund case study ${index + 1}')`),
    "('Change your billing address')",
    "('Export your invoices')",
    "('Close your account')",
  ]
  await executeQuery(`INSERT INTO guides (title) VALUES ${guides.join(', ')}`)
  await executeQuery(
    "INSERT INTO questions (question) VALUES ('Can I get a refund after 30 days?'), ('How do I change my email?')"
  )
}

/** The statements one grouped search of "refund" over `tables` cost a visitor. */
const groupedSearchCost = async (
  request: APIRequestContext,
  tables: readonly string[]
): Promise<number> => {
  const response = await request.get('/api/search/records', {
    params: { q: 'refund', tables: tables.join(',') },
  })
  expect(response.status(), await response.text()).toBe(200)
  return readQueryCount(response)
}

/**
 * API-RECORDS-QUERY-COST-021, shared by its @spec and the regression step: a
 * visitor's search of "refund" grouped over the guides and the questions costs
 * at most two statements per added table, the same over 20 records as over
 * 2,000.
 *
 * The warm-up reads BOTH tables. A table's first read in a process costs one
 * statement more than every later one, so warming one table only charged that once-per-table cost
 * to the first two-table read.
 */
const expectGroupedSearchCost = async (
  request: APIRequestContext,
  executeQuery: (sql: string) => Promise<unknown>
): Promise<void> => {
  await groupedSearchCost(request, ['guides', 'questions']) // each table's first read per process

  // WHEN: a visitor searches "refund" in one table, then in two
  const oneTable = await groupedSearchCost(request, ['guides'])
  const twoTables = await groupedSearchCost(request, ['guides', 'questions'])

  // AND: again once the guides hold 2,000 more records that do not match
  await executeQuery(
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2000)
     INSERT INTO guides (title) SELECT 'Shipping note ' || i FROM n`
  )
  const twoTablesLarge = await groupedSearchCost(request, ['guides', 'questions'])

  // THEN: the second table adds at most its window and its total
  expect(
    twoTables - oneTable,
    `two tables cost ${twoTables} statements, one table ${oneTable}`
  ).toBeLessThanOrEqual(2)

  // AND: the cost does not grow with the records the tables hold
  // cost-compare: uncached -- a visitor's records reads are never kept, so both are live
  expect(twoTablesLarge).toBe(twoTables)
}

/**
 * A ledger whose every word begins with the same two letters ("co"), for the
 * typo retry's rows-visited bound (API-RECORDS-QUERY-COST-022).
 */
const COMMON_PREFIX_LEDGER_APP = {
  name: 'test-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'ledger',
      fields: [{ id: 1, name: 'label', type: 'single-line-text', required: true }],
      permissions: { read: 'authenticated' },
    },
  ],
} as const

/** Ledger lines `from` to `to`, every word starting with "co". */
const seedCommonPrefixLedger = async (
  executeQuery: (sql: string) => Promise<unknown>,
  from: number,
  to: number
): Promise<void> => {
  await executeQuery(
    `WITH RECURSIVE n(i) AS (SELECT ${from} UNION ALL SELECT i + 1 FROM n WHERE i < ${to})
     INSERT INTO ledger (label) SELECT 'compte courant contrat commercial cotisation ' || i FROM n`
  )
}

/**
 * The rows PostgreSQL has visited in `ledger`, by sequential and index scans,
 * read once the server's counts have held still (they are published when it
 * goes idle, within ten seconds).
 */
const settledLedgerRowsVisited = async (
  executeQuery: (sql: string) => Promise<{ rows: readonly Record<string, unknown>[] }>
): Promise<number> => {
  const read = async (): Promise<number> =>
    Number(
      (
        await executeQuery(
          `SELECT CAST(COALESCE(seq_tup_read, 0) + COALESCE(idx_tup_fetch, 0) AS INTEGER) AS visited
           FROM pg_stat_user_tables WHERE relname = 'ledger'`
        )
      ).rows[0]?.visited ?? 0
    )
  const state = { last: await read(), stillSince: Date.now() }
  await expect
    .poll(
      async () => {
        const now = await read()
        if (now !== state.last) Object.assign(state, { last: now, stillSince: Date.now() })
        return Date.now() - state.stillSince
      },
      { timeout: 90_000, intervals: [2000] }
    )
    .toBeGreaterThanOrEqual(12_000)
  return state.last
}

/** The ledger rows one live `?q=` search visited, between two settled readings. */
const ledgerRowsVisitedBy = async (
  request: APIRequestContext,
  executeQuery: (sql: string) => Promise<{ rows: readonly Record<string, unknown>[] }>,
  term: string
): Promise<number> => {
  const before = await settledLedgerRowsVisited(executeQuery)
  const response = await request.get('/api/tables/ledger/records', {
    headers: COMPUTED_READ('ledger'),
    params: { q: term, limit: '20' },
  })
  expect(response.status(), await response.text()).toBe(200)
  expect((await response.json()).pagination.total).toBe(0)
  return (await settledLedgerRowsVisited(executeQuery)) - before
}

/**
 * Fill the ledger with lines `from` to `to` and have PostgreSQL analyse it, as
 * autovacuum does shortly after a table is filled. Until then the planner knows
 * nothing of the new rows and may read the whole table, so a cost read before
 * it would depend on when autovacuum happened to pass.
 */
const fillAnalysedLedger = async (
  executeQuery: (
    sql: string,
    params?: unknown[],
    options?: { readonly announce?: boolean }
  ) => Promise<unknown>,
  from: number,
  to: number
): Promise<void> => {
  await seedCommonPrefixLedger(executeQuery, from, to)
  // Statistics only: no row moves, so no write notice is owed to the server.
  await executeQuery('ANALYZE ledger', [], { announce: false })
}

/**
 * The ledger rows the second try visits beyond the exact search: a word no line
 * holds within one edit ("contrbution"), beside a word too short to be
 * corrected ("zq").
 */
const typoRetryExtraRows = async (
  request: APIRequestContext,
  executeQuery: (sql: string) => Promise<{ rows: readonly Record<string, unknown>[] }>
): Promise<number> =>
  (await ledgerRowsVisitedBy(request, executeQuery, 'contrbution')) -
  (await ledgerRowsVisitedBy(request, executeQuery, 'zq'))

/** The number of records a listing's page holds. */
const pageLengthOf = async (response: APIResponse): Promise<number> =>
  ((await response.json()) as { records: readonly unknown[] }).records.length

/**
 * Seed `customers` once and return a helper that appends orders. Inserts go
 * through the lookup VIEW's INSTEAD OF INSERT trigger on both dialects
 * (`src/infrastructure/database/lookup/lookup-view-triggers.ts`), which is how
 * a bulk seed of 500 rows stays a handful of statements.
 */
const seedFixture = async (
  executeQuery: (sql: string) => Promise<unknown>
): Promise<(from: number, to: number) => Promise<void>> => {
  const customers = Array.from(
    { length: CUSTOMER_COUNT },
    (_, i) => `('Customer ${i + 1}', 'c${i + 1}@example.com', 'City ${i + 1}')`
  ).join(', ')
  await executeQuery(`INSERT INTO customers (name, email, city) VALUES ${customers}`)

  return async (from: number, to: number): Promise<void> => {
    const values = Array.from(
      { length: to - from },
      (_, i) => `(${((from + i) % CUSTOMER_COUNT) + 1}, ${(from + i + 1) * 1.5})`
    ).join(', ')
    await executeQuery(`INSERT INTO orders (customer_id, amount) VALUES ${values}`)
  }
}

/**
 * Assert the page really carries `expectedRows` rows AND that every row carries
 * all three RESOLVED lookup values.
 *
 * This is what keeps the equality assertions from being vacuous. Two listings
 * trivially cost the same if both return nothing, or if the lookups silently
 * come back null — so the page has to be shown to be doing the work whose cost
 * is being compared.
 */
const expectResolvedPage = (
  body: { readonly records?: readonly { readonly fields?: Record<string, unknown> }[] },
  expectedRows: number
): void => {
  const records = body.records ?? []
  expect(records).toHaveLength(expectedRows)
  for (const record of records) {
    for (const field of LOOKUP_FIELDS) {
      expect(
        record.fields?.[field],
        `every listed row must carry a resolved ${field}; a null would make the cost comparison meaningless`
      ).toEqual(expect.stringMatching(/\S/))
    }
  }
}

/**
 * The page size the grouped-listing pins request, and the most rows one such
 * request may bring out of the database.
 *
 * A grouped listing done right reads ONE page of rows (25), one count row and
 * one row per group (3 statuses here), plus the handful of rows the session,
 * role and catalog reads return — about 40 in all. Loading the whole table would read every
 * matching row: 5,000 in the fixture below. The ceiling sits at four pages, far above the bounded
 * cost and far below the unbounded one.
 */
const GROUPED_PAGE = 25
const GROUPED_ROWS_CEILING = GROUPED_PAGE * 4

/** Table sizes the grouped pins compare: a hundredfold apart. */
const SMALL_TICKET_TABLE = 50
const LARGE_TICKET_TABLE = 5000

const TICKET_STATUSES = ['open', 'pending', 'closed'] as const

/**
 * A support desk's `tickets` table — the shape a grid groups by status. No
 * lookup fields: what these pins measure is the grouping itself, and a lookup
 * view would only add rows to the catalog probes.
 */
const ticketsApp = {
  name: 'grouped-listing-query-cost-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'tickets',
      fields: [
        { id: 1, name: 'subject', type: 'single-line-text' },
        { id: 2, name: 'status', type: 'single-line-text' },
        { id: 3, name: 'hours', type: 'decimal' },
      ],
    },
  ],
} as const

/**
 * Append tickets `from` (inclusive) to `to` (exclusive) in one INSERT. Ticket
 * `n` gets status `TICKET_STATUSES[n % 3]` and `n % 8 + 1` hours, so every
 * group's count and hour total is computable from the table size alone.
 */
const seedTickets = async (
  executeQuery: (sql: string) => Promise<unknown>,
  from: number,
  to: number
): Promise<void> => {
  const values = Array.from({ length: to - from }, (_, i) => {
    const n = from + i
    return `('Ticket ${n + 1}', '${TICKET_STATUSES[n % 3] ?? 'open'}', ${(n % 8) + 1})`
  }).join(', ')
  await executeQuery(`INSERT INTO tickets (subject, status, hours) VALUES ${values}`)
}

/** What every status group must report over a table of `size` tickets. */
const expectedTicketGroups = (
  size: number
): Record<string, { readonly count: number; readonly hours: number }> =>
  Object.fromEntries(
    TICKET_STATUSES.map((status, index) => {
      const members = Array.from({ length: size }, (_, n) => n).filter((n) => n % 3 === index)
      return [
        status,
        { count: members.length, hours: members.reduce((sum, n) => sum + (n % 8) + 1, 0) },
      ]
    })
  )

/**
 * Read how many rows the database returned to the process while serving the
 * request — the instrument that tells "grouped one page" from "loaded the
 * table". `X-Sovrium-Db-Rows` rides the same opt-in toggle as the query count
 * and is guarded the same way: absent, every comparison below would pass
 * against a build that measures nothing.
 */
const readRowCount = (response: APIResponse): number => {
  const raw = response.headers()['x-sovrium-db-rows']
  expect(
    raw,
    'X-Sovrium-Db-Rows missing — the row-count seam is not reporting, so this test proves nothing'
  ).toBeDefined()
  return Number(raw)
}

interface GroupedBody {
  readonly records?: readonly unknown[]
  readonly pagination?: { readonly total?: number }
  readonly groups?: readonly {
    readonly name: string | null
    readonly count: number
    readonly aggregations?: { readonly sum?: unknown }
  }[]
}

/**
 * Assert a grouped page is a TRUE answer before its cost is compared: one page
 * of rows, a total over the whole table, and every group's view-wide count.
 * Two responses trivially cost the same if both are wrong in the same way.
 */
const expectTrueGroupedPage = (body: GroupedBody, tableSize: number): void => {
  expect(body.records).toHaveLength(GROUPED_PAGE)
  expect(body.pagination?.total).toBe(tableSize)
  const expected = expectedTicketGroups(tableSize)
  const counts = Object.fromEntries((body.groups ?? []).map((g) => [g.name, g.count]))
  expect(counts).toEqual(
    Object.fromEntries(Object.entries(expected).map(([status, g]) => [status, g.count]))
  )
}

/** Every group's hour total, as the response reports it. */
const hoursByStatus = (body: GroupedBody): Record<string, number> =>
  Object.fromEntries((body.groups ?? []).map((g) => [g.name, Number(g.aggregations?.sum)]))

/** What every status group's hour total must be over a table of `size` tickets. */
const expectedHours = (size: number): Record<string, number> =>
  Object.fromEntries(
    Object.entries(expectedTicketGroups(size)).map(([status, g]) => [status, g.hours])
  )

// ── Reads outside a request (-006, -007) ─────────────────────────────────────
//
// The request-scoped instruments above cannot see a scheduled run: it has no
// request. These two criteria read the per-run cost histograms instead
// (`automation.run.db.statements|transactions|catalog_probes`, labelled
// `{ automation }`, pushed over OTLP), which every run records whatever
// started it.

/** The scheduled automation whose runs -006 and -007 measure. */
const SCHEDULED_READ = 'tick-read-one-contact'

/** Metrics are pushed every half second, so a run reaches the collector quickly. */
const METRICS_POLL_MS = '500'

/** The fire every second leaves room for this many later runs inside the wait. */
const LATER_RUNS = 3

/** Long enough for the first fire plus `LATER_RUNS` more, with slack for a cold boot. */
const SCHEDULED_WAIT_MS = 30_000

/** An app whose one automation fires every second and reads one contact. */
const scheduledReadConfig = (name: string): string =>
  JSON.stringify({
    name,
    tables: [
      {
        id: 1,
        name: 'contacts',
        fields: [
          { id: 1, name: 'email', type: 'single-line-text' },
          { id: 2, name: 'city', type: 'single-line-text' },
        ],
        permissions: { read: 'all', create: 'all', update: 'all', delete: 'all' },
      },
    ],
    automations: [
      {
        name: SCHEDULED_READ,
        trigger: { type: 'cron', expression: '* * * * * *' },
        actions: [
          {
            name: 'readOne',
            type: 'record',
            operator: 'list',
            props: { table: 'contacts', limit: 1 },
          },
        ],
      },
    ],
  })

/** The scheduled automation's cost totals so far, all runs together. */
interface RunCostTotals {
  readonly runs: number
  readonly statements: number
  readonly transactions: number
  readonly catalogProbes: number
}

/** The totals of the latest export the collector holds for `SCHEDULED_READ`. */
const runCostTotals = (collector: TelemetryCollector): RunCostTotals => {
  const cost = readRunDbCost(collector, SCHEDULED_READ)
  return {
    runs: cost.statements?.count ?? 0,
    statements: cost.statements?.sum ?? 0,
    transactions: cost.transactions?.sum ?? 0,
    catalogProbes: cost.catalogProbes?.sum ?? 0,
  }
}

/**
 * Boot the scheduled read, and return the cost of the runs AFTER the first:
 * the totals of a later export minus those of the first export that saw a
 * run. The histograms are cumulative, so the difference is exactly what the
 * later runs cost, and the first run — the one allowed to fill a cache — is
 * left out.
 */
const costOfLaterScheduledRuns = async (name: string): Promise<RunCostTotals> => {
  const configPath = await createTempConfigFile(scheduledReadConfig(name), 'json')
  const collector = await createTelemetryCollector()
  try {
    const server = await startTelemetryServer(configPath, {
      env: {
        OTEL_EXPORTER_OTLP_METRICS_ENDPOINT: `${collector.url}/v1/metrics`,
        OTEL_METRIC_EXPORT_INTERVAL: METRICS_POLL_MS,
      },
    })
    try {
      // Judged once per poll, on the newest request: the reading is always the
      // latest export, the widest cumulative window.
      const once = (enough: (totals: RunCostTotals) => boolean) => (r: CollectedRequest) =>
        r === collector.requests.at(-1) && enough(runCostTotals(collector))
      await collector.waitForRequest(
        once((totals) => totals.runs >= 1),
        SCHEDULED_WAIT_MS
      )
      const before = runCostTotals(collector)
      await collector.waitForRequest(
        once((totals) => totals.runs >= before.runs + LATER_RUNS),
        SCHEDULED_WAIT_MS
      )
      const after = runCostTotals(collector)
      return {
        runs: after.runs - before.runs,
        statements: after.statements - before.statements,
        transactions: after.transactions - before.transactions,
        catalogProbes: after.catalogProbes - before.catalogProbes,
      }
    } finally {
      await server.stop()
    }
  } finally {
    await collector.close()
    await cleanupTempConfigFile(configPath)
  }
}

test.describe('US-RECORDS-API-QUERY-COST: Record Listing Query Cost', () => {
  eachDialect('Record listing query cost', (dialect) => {
    test(
      'API-RECORDS-QUERY-COST-001: listing 100 records from a table with 3 lookup fields costs a bounded, row-count-independent number of queries',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: a 100-row `orders` table whose every row carries three lookup
        // fields, served by a process that reports its per-request query count
        await startServerWithSchema(lookupApp, {
          databaseEngine: dialect,
          env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
        })
        await createAuthenticatedUser()
        const seedOrders = await seedFixture(executeQuery)
        await seedOrders(0, 100)

        const list = async (limit: number): Promise<APIResponse> => {
          const response = await request.get('/api/tables/orders/records', {
            headers: COMPUTED_READ('orders'),
            params: { limit: String(limit) },
          })
          expect(response.status()).toBe(200)
          return response
        }

        // Burn the one-time per-process warm-up so the two measurements below differ only in how
        // many rows they return.
        await list(1)

        // WHEN: the same endpoint serves a 1-row page and a 100-row page
        const narrow = await list(1)
        const narrowCount = readQueryCount(narrow)
        expectResolvedPage(await narrow.json(), 1)

        const full = await list(MAX_PAGE)
        const fullCount = readQueryCount(full)
        expectResolvedPage(await full.json(), 100)

        // THEN: returning 100 rows — and resolving 300 lookup values across
        // them — costs exactly what returning one row costs. This is the N+1
        // invariant stated in the form that holds on any machine: no absolute
        // number, just the shape.
        expect(
          fullCount,
          `a 100-row page issued ${fullCount} queries against ${narrowCount} for a 1-row page; ` +
            'a difference means the read path resolves something per row'
        ).toBe(narrowCount)

        // AND: the absolute cost stays under the stated ceiling. Per-row
        // resolution of a 100-row page would cost ~109. See FULL_PAGE_QUERY_CEILING.
        expect(
          fullCount,
          `a 100-row page issued ${fullCount} queries; the ceiling is ${FULL_PAGE_QUERY_CEILING}`
        ).toBeLessThan(FULL_PAGE_QUERY_CEILING)
      }
    )

    test(
      'API-RECORDS-QUERY-COST-002: listing from a 500-row table costs the same as listing from a 5-row table, at any page width',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: the same 3-lookup shape, seeded first with 5 rows
        //
        // NOTE ON THE ROW COUNT. A 500-record page is not reachable through this endpoint:
        // `paginationSchema` caps `limit` at 100, and a request naming a wider page is refused with
        // a 400 (`API-TABLES-RECORDS-LIST-050`). The invariant is therefore pinned in the two forms
        // the API does permit, which between them cover the same claim:
        //   1. the table grows 5 -> 500 rows and the same request costs the same
        //      (table size does not drive cost), and
        //   2. the widest page the API serves (100 rows) costs what a 5-row
        //      page costs (returned rows do not drive cost).
        await startServerWithSchema(lookupApp, {
          databaseEngine: dialect,
          env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
        })
        await createAuthenticatedUser()
        const seedOrders = await seedFixture(executeQuery)
        await seedOrders(0, 5)

        const list = async (limit: number): Promise<APIResponse> => {
          const response = await request.get('/api/tables/orders/records', {
            headers: COMPUTED_READ('orders'),
            params: { limit: String(limit) },
          })
          expect(response.status()).toBe(200)
          return response
        }

        // Burn the one-time per-process warm-up before measuring.
        await list(MAX_PAGE)

        // WHEN: five rows are listed
        const small = await list(MAX_PAGE)
        const smallCount = readQueryCount(small)
        expectResolvedPage(await small.json(), 5)

        // AND: the table grows to 500 rows
        await seedOrders(5, 500)

        const sameWindow = await list(5)
        const sameWindowCount = readQueryCount(sameWindow)
        expectResolvedPage(await sameWindow.json(), 5)

        const widest = await list(MAX_PAGE)
        const widestCount = readQueryCount(widest)
        expectResolvedPage(await widest.json(), 100)

        // THEN: a hundredfold larger table serving the same 5-row window costs
        // the same — the read path does not touch the rows it does not return
        expect(
          sameWindowCount,
          `5 rows out of 500 issued ${sameWindowCount} queries against ${smallCount} for 5 rows out of 5; ` +
            'a difference means table size drives query cost'
        ).toBe(smallCount)

        // AND: widening the window to the API's maximum page costs the same as
        // the 5-row window — the read path does not fan out per returned row
        expect(
          widestCount,
          `a ${MAX_PAGE}-row page issued ${widestCount} queries against ${smallCount} for a 5-row page; ` +
            'a difference means the read path resolves something per row'
        ).toBe(smallCount)
      }
    )

    test(
      'API-RECORDS-QUERY-COST-003: adding an aggregation to a listing costs ONE extra query, because the catalog is probed once per request and not once per transaction',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: the same 3-lookup shape, seeded
        await startServerWithSchema(lookupApp, {
          databaseEngine: dialect,
          env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
        })
        await createAuthenticatedUser()
        const seedOrders = await seedFixture(executeQuery)
        await seedOrders(0, 20)

        const list = async (params: Record<string, string>): Promise<APIResponse> => {
          const response = await request.get('/api/tables/orders/records', {
            params,
            headers: COMPUTED_READ('orders'),
          })
          expect(response.status()).toBe(200)
          return response
        }

        // Burn the one-time per-process warm-up before measuring.
        await list({ limit: '5' })

        // WHEN: the same window is served plain, and then again with an
        // aggregation. `?aggregate=` opens a THIRD database transaction on top
        // of the page SELECT and the `COUNT(*)` behind `pagination.total`.
        const plain = await list({ limit: '5' })
        const plainCount = readQueryCount(plain)
        expectResolvedPage(await plain.json(), 5)

        const aggregated = await list({ limit: '5', aggregate: 'amount:sum' })
        const aggregatedCount = readQueryCount(aggregated)
        const aggregatedBody = await aggregated.json()
        expectResolvedPage(aggregatedBody, 5)

        // AND: the aggregation really ran. Without this the count comparison
        // below is satisfiable by an endpoint that silently ignored
        // `?aggregate=` — which would trivially cost the same as not sending
        // it, and would pass a difference-of-one assertion for the wrong
        // reason.
        expect(
          aggregatedBody.aggregations?.sum,
          'the aggregating request must actually aggregate, or its cost says nothing'
        ).toBeDefined()

        // THEN: that third transaction costs exactly ONE statement — its own
        // aggregate SELECT. It does NOT re-probe the catalog for `deleted_at`
        // to rebuild the soft-delete clause it shares with the other two.
        //
        // Why a DIFFERENCE and not an absolute count: the absolute number includes five statements
        // this file has no opinion about — the session lookup, the session user, the JWKS read, the
        // role read and the group read. Pinning it would make any auth change fail here, in a file
        // about the READ path. The difference isolates exactly the transaction under test.
        //
        // Were `checkDeletedAtColumn` to run once per transaction, every additional transaction
        // would buy its own `information_schema` / `pragma_table_info` round-trip, and the
        // difference would be TWO.
        expect(
          aggregatedCount - plainCount,
          `adding ?aggregate= cost ${aggregatedCount - plainCount} extra queries ` +
            `(${plainCount} → ${aggregatedCount}); more than one means a transaction re-probed ` +
            'the catalog for a column the request had already resolved'
        ).toBe(1)
      }
    )

    test(
      'API-RECORDS-QUERY-COST-004: a grouped listing of a 5,000-row table costs the same queries and reads the same rows as one of a 50-row table',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: a support desk's 50 tickets, a third each open, pending and
        // closed, served by a process that reports per-request query AND row
        // counts
        await startServerWithSchema(ticketsApp, {
          databaseEngine: dialect,
          env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
        })
        await createAuthenticatedUser()
        await seedTickets(executeQuery, 0, SMALL_TICKET_TABLE)

        const listGrouped = async (): Promise<APIResponse> => {
          const response = await request.get('/api/tables/tickets/records', {
            headers: COMPUTED_READ('tickets'),
            params: { groupBy: 'status', limit: String(GROUPED_PAGE) },
          })
          expect(response.status()).toBe(200)
          return response
        }

        // Burn the one-time per-process warm-up before measuring.
        await listGrouped()

        // WHEN: the grid asks for its first page grouped by status
        const small = await listGrouped()
        const smallQueries = readQueryCount(small)
        const smallRows = readRowCount(small)
        expectTrueGroupedPage(await small.json(), SMALL_TICKET_TABLE)

        // AND: the desk grows a hundredfold, to 5,000 tickets
        await seedTickets(executeQuery, SMALL_TICKET_TABLE, LARGE_TICKET_TABLE)

        const large = await listGrouped()
        const largeQueries = readQueryCount(large)
        const largeRows = readRowCount(large)
        // The answer is still the true one: one page of rows, and every group
        // counted over all 5,000 tickets, not over the page.
        expectTrueGroupedPage(await large.json(), LARGE_TICKET_TABLE)

        // THEN: the request costs the same number of statements …
        expect(
          largeQueries,
          `a grouped page over 5,000 rows issued ${largeQueries} queries against ${smallQueries} over 50`
        ).toBe(smallQueries)

        // … and brings the same number of rows out of the database. Grouping in memory would read
        // every row: 5,000 here against 50.
        expect(
          largeRows,
          `a grouped page over 5,000 rows read ${largeRows} rows against ${smallRows} over 50; ` +
            'a difference means the grouping loaded the table instead of one page'
        ).toBe(smallRows)

        // AND: never more than a few pages' worth, whatever the table holds
        expect(
          largeRows,
          `a grouped page read ${largeRows} rows; the ceiling is ${GROUPED_ROWS_CEILING}`
        ).toBeLessThan(GROUPED_ROWS_CEILING)
      }
    )

    test(
      'API-RECORDS-QUERY-COST-005: a grouped listing that also aggregates computes every group total in the database, at the same cost over 5,000 rows as over 50',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: the same 50-ticket desk, each ticket logging 1 to 8 hours
        await startServerWithSchema(ticketsApp, {
          databaseEngine: dialect,
          env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
        })
        await createAuthenticatedUser()
        await seedTickets(executeQuery, 0, SMALL_TICKET_TABLE)

        const listGroupedWithHours = async (): Promise<APIResponse> => {
          const response = await request.get('/api/tables/tickets/records', {
            headers: COMPUTED_READ('tickets'),
            params: { groupBy: 'status', aggregate: 'hours:sum', limit: String(GROUPED_PAGE) },
          })
          expect(response.status()).toBe(200)
          return response
        }

        // Burn the one-time per-process warm-up before measuring.
        await listGroupedWithHours()

        // WHEN: the grid asks for its first page grouped by status, with each
        // group's hour total for its header
        const small = await listGroupedWithHours()
        const smallQueries = readQueryCount(small)
        const smallRows = readRowCount(small)
        const smallBody: GroupedBody = await small.json()
        expectTrueGroupedPage(smallBody, SMALL_TICKET_TABLE)
        expect(hoursByStatus(smallBody)).toEqual(expectedHours(SMALL_TICKET_TABLE))

        // AND: the desk grows to 5,000 tickets
        await seedTickets(executeQuery, SMALL_TICKET_TABLE, LARGE_TICKET_TABLE)

        const large = await listGroupedWithHours()
        const largeQueries = readQueryCount(large)
        const largeRows = readRowCount(large)
        const largeBody: GroupedBody = await large.json()

        // THEN: every group's hour total covers all 5,000 tickets …
        expectTrueGroupedPage(largeBody, LARGE_TICKET_TABLE)
        expect(hoursByStatus(largeBody)).toEqual(expectedHours(LARGE_TICKET_TABLE))

        // … at the cost the 50-ticket desk paid, in statements and in rows read
        expect(largeQueries).toBe(smallQueries)
        expect(
          largeRows,
          `a grouped, aggregated page over 5,000 rows read ${largeRows} rows against ${smallRows} over 50; ` +
            'a difference means the group totals were summed in memory over the whole table'
        ).toBe(smallRows)
        expect(largeRows).toBeLessThan(GROUPED_ROWS_CEILING)
      }
    )

    test(
      'API-RECORDS-QUERY-COST-REGRESSION: record listing stays constant-cost as both table size and page width grow',
      { tag: ['@regression', '@domain:records-api'] },
      async ({
        startServerWithSchema,
        request,
        executeQuery,
        createAuthenticatedUser,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
      }) => {
        await startServerWithSchema(lookupApp, {
          databaseEngine: dialect,
          env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
        })
        await createAuthenticatedUser()
        const seedOrders = await seedFixture(executeQuery)

        const list = async (limit: number): Promise<APIResponse> => {
          const response = await request.get('/api/tables/orders/records', {
            headers: COMPUTED_READ('orders'),
            params: { limit: String(limit) },
          })
          expect(response.status()).toBe(200)
          return response
        }

        let baseline = 0

        // NOTE: each `test.step(` and its title must stay on ONE line.
        // `extractRegressionStepTitles` (`scripts/progress/check-progress.ts`) scans
        // line by line, so a title wrapped onto its own line is invisible to
        // the regression-coverage check and reports the criterion as uncovered.
        await test.step('API-RECORDS-QUERY-COST-001: a full page costs what one row costs', async () => {
          await seedOrders(0, 100)
          await list(1) // burn the one-time per-process warm-up

          const narrow = await list(1)
          const narrowCount = readQueryCount(narrow)
          expectResolvedPage(await narrow.json(), 1)

          const full = await list(MAX_PAGE)
          const fullCount = readQueryCount(full)
          expectResolvedPage(await full.json(), 100)

          expect(fullCount).toBe(narrowCount)
          expect(fullCount).toBeLessThan(FULL_PAGE_QUERY_CEILING)
          baseline = fullCount
        })

        await test.step('API-RECORDS-QUERY-COST-002: growing the table to 500 rows changes nothing', async () => {
          await seedOrders(100, 500)

          const sameWindow = await list(5)
          expectResolvedPage(await sameWindow.json(), 5)
          expect(readQueryCount(sameWindow)).toBe(baseline)

          const widest = await list(MAX_PAGE)
          expectResolvedPage(await widest.json(), 100)
          expect(readQueryCount(widest)).toBe(baseline)
        })

        await test.step('API-RECORDS-QUERY-COST-003: an aggregating listing costs one query more, not two', async () => {
          const plain = await list(5)
          const plainCount = readQueryCount(plain)
          expectResolvedPage(await plain.json(), 5)

          const aggregated = await request.get('/api/tables/orders/records', {
            headers: COMPUTED_READ('orders'),
            params: { limit: '5', aggregate: 'amount:sum' },
          })
          expect(aggregated.status()).toBe(200)
          const aggregatedBody = await aggregated.json()
          expectResolvedPage(aggregatedBody, 5)
          expect(aggregatedBody.aggregations?.sum).toBeDefined()

          expect(readQueryCount(aggregated) - plainCount).toBe(1)
        })

        // story 2: a grouped listing
        {
          const listGrouped = async (params: Record<string, string>): Promise<APIResponse> => {
            const response = await request.get('/api/tables/tickets/records', {
              headers: COMPUTED_READ('tickets'),
              params: { groupBy: 'status', limit: String(GROUPED_PAGE), ...params },
            })
            expect(response.status()).toBe(200)
            return response
          }

          const { smallPlain, smallAggregated } =
            await test.step('API-RECORDS-QUERY-COST-REGRESSION-2: a grouped listing stays constant-cost, in statements and in rows read, as the table grows from 50 to 5,000 rows', async () => {
              await startServerWithSchema(ticketsApp, {
                databaseEngine: dialect,
                env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
                freshDatabase: true,
              })
              await createAuthenticatedUser()
              await seedTickets(executeQuery, 0, SMALL_TICKET_TABLE)

              await listGrouped({}) // burn the one-time per-process warm-up
              const plain = await listGrouped({})
              expectTrueGroupedPage(await plain.json(), SMALL_TICKET_TABLE)
              const aggregatedPage = await listGrouped({ aggregate: 'hours:sum' })
              expectTrueGroupedPage(await aggregatedPage.json(), SMALL_TICKET_TABLE)

              await seedTickets(executeQuery, SMALL_TICKET_TABLE, LARGE_TICKET_TABLE)
              return { smallPlain: plain, smallAggregated: aggregatedPage }
            })

          await test.step('API-RECORDS-QUERY-COST-004: a grouped page over 5,000 rows costs what it cost over 50', async () => {
            const large = await listGrouped({})
            expectTrueGroupedPage(await large.json(), LARGE_TICKET_TABLE)
            expect(readQueryCount(large)).toBe(readQueryCount(smallPlain))
            expect(readRowCount(large)).toBe(readRowCount(smallPlain))
            expect(readRowCount(large)).toBeLessThan(GROUPED_ROWS_CEILING)
          })

          await test.step('API-RECORDS-QUERY-COST-005: group totals over 5,000 rows are computed in the database at the same cost', async () => {
            const large = await listGrouped({ aggregate: 'hours:sum' })
            const body: GroupedBody = await large.json()
            expectTrueGroupedPage(body, LARGE_TICKET_TABLE)
            expect(hoursByStatus(body)).toEqual(expectedHours(LARGE_TICKET_TABLE))
            expect(readQueryCount(large)).toBe(readQueryCount(smallAggregated))
            expect(readRowCount(large)).toBe(readRowCount(smallAggregated))
            expect(readRowCount(large)).toBeLessThan(GROUPED_ROWS_CEILING)
          })
        }

        // story 3: reads outside a request, measured on the scheduled runs of
        // a separately spawned app (its own process, not a boot of this test)
        let later: RunCostTotals | undefined

        await test.step('API-RECORDS-QUERY-COST-006: a scheduled read looks up no table columns in the catalog on any run after its first', async () => {
          test.setTimeout(test.info().timeout + 60_000)
          later = await costOfLaterScheduledRuns(`query-cost-scheduled-regression-${dialect}`)
          expect(later.runs).toBeGreaterThanOrEqual(LATER_RUNS)
          expect(later.statements).toBeGreaterThanOrEqual(later.runs)
          expect(later.catalogProbes).toBe(0)
        })

        await test.step('API-RECORDS-QUERY-COST-007: a scheduled read opens no transaction; its run, one to end it', async () => {
          expect(later?.transactions).toBe(later?.runs)
        })

        await test.step('API-RECORDS-QUERY-COST-008: a filtered listing of a table with an AI field costs one statement more than without it', async () => {
          test.setTimeout(test.info().timeout + 60_000)
          await expectAiTableCostsOneStatementMore(
            { startServerWithSchema, request, executeQuery, createAuthenticatedUser },
            dialect
          )
        })

        // story 4: computed columns read for the window only — the answers a member reads are the
        // same as without it
        await test.step('API-RECORDS-QUERY-COST-013: a member reads every window of the ledger', async () => {
          await bootParityLedger(
            {
              startServerWithSchema,
              createAuthenticatedAdmin,
              createAuthenticatedMember,
              request,
              executeQuery,
            },
            dialect,
            true
          )
          await expectWindowAnswersAsToday(request, dialect)
        })

        await test.step('API-RECORDS-QUERY-COST-014: every total a member reads is the database count of what she may read', async () => {
          await expectTotalsCountedByTheDatabase(request, executeQuery)
        })

        await test.step('API-RECORDS-QUERY-COST-019: a member lists the ledger grouped on the client', async () => {
          await expectGroupedAnswersAsToday(request, dialect)
        })

        // the list read's fallbacks: a composite key, a malformed filter node,
        // a count with its own condition reached along a lookup
        await test.step('API-RECORDS-QUERY-COST-015: a table keyed on its id and another column lists every row once', async () => {
          await bootHarbour(
            { startServerWithSchema, createAuthenticatedUser, executeQuery },
            dialect,
            true
          )
          await expectCompositeKeyListsEveryRow(request, dialect)
        })

        await test.step('API-RECORDS-QUERY-COST-016: a malformed filter node answers the same on SQLite and PostgreSQL', async () => {
          await expectMalformedFilterNodesReadAsTheBuilder(request)
        })

        await test.step('API-RECORDS-QUERY-COST-017: a lookup of a filtered count, sorted or filtered, answers as the view', async () => {
          await expectFilteredCountAlongChainAnswersAsTheView(request)
        })

        // story 5: a search's second try, one typo per word
        await test.step('API-RECORDS-QUERY-COST-020: an exact hit costs what a search that cannot retry costs, a typo at most two statements more, at 50 as at 5,000 records', async () => {
          await startServerWithSchema(TYPO_REGISTER_APP, {
            databaseEngine: dialect,
            env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
            freshDatabase: true,
          })
          await createAuthenticatedUser()
          await seedTypoRegister(executeQuery, 1, 50)
          await searchCost(request, 'facture') // burns the process's one-time warm-up
          const small = await measureTypoSearches(request)
          await seedTypoRegister(executeQuery, 51, 5000)
          const large = await measureTypoSearches(request)
          for (const reading of [small, large]) {
            expect(reading.exact.titles).toEqual(['Facture mars 2026'])
            expect(reading.cannotRetry.titles).toEqual([])
            expect(reading.typo.titles).toEqual(['Facture mars 2026'])
          }
          // cost-compare: uncached -- every read names an unmet generation floor (COMPUTED_READ): live, never kept
          expect(small.exact.statements).toBe(small.cannotRetry.statements)
          expect(small.typo.statements - small.exact.statements).toBeLessThanOrEqual(2)
          // cost-compare: uncached -- every read names an unmet generation floor (COMPUTED_READ): live, never kept
          expect(large.exact.statements).toBe(small.exact.statements)
          // cost-compare: uncached -- every read names an unmet generation floor (COMPUTED_READ): live, never kept
          expect(large.cannotRetry.statements).toBe(small.cannotRetry.statements)
          // cost-compare: uncached -- every read names an unmet generation floor (COMPUTED_READ): live, never kept
          expect(large.typo.statements).toBe(small.typo.statements)
        })

        // story 6: one search box over two tables, grouped
        await test.step('API-RECORDS-QUERY-COST-021: a search grouped over two tables costs at most two statements per added table, at 20 as at 2,000 records', async () => {
          await startServerWithSchema(GROUPED_HELP_APP, {
            databaseEngine: dialect,
            env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
            freshDatabase: true,
          })
          await seedGroupedHelp(executeQuery)
          await expectGroupedSearchCost(request, executeQuery)
        })

        // story 7: the typo retry's bound in rows, which PostgreSQL alone counts
        await test.step('API-RECORDS-QUERY-COST-022: on PostgreSQL, once it has analysed the table, a typo search that corrects nothing visits no more rows beyond its exact search over 5,000 records than over 500', async () => {
          if (dialect !== 'postgres') return
          test.setTimeout(test.info().timeout + 300_000)
          await startServerWithSchema(COMMON_PREFIX_LEDGER_APP, {
            databaseEngine: 'postgres',
            env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
            freshDatabase: true,
          })
          await createAuthenticatedUser()
          await fillAnalysedLedger(executeQuery, 1, 500)
          const small = await typoRetryExtraRows(request, executeQuery)
          await fillAnalysedLedger(executeQuery, 501, 5000)
          const large = await typoRetryExtraRows(request, executeQuery)
          expect(
            large,
            `the second try visited ${small} rows beyond the exact search over 500 lines and ${large} over 5,000`
          ).toBeLessThanOrEqual(Math.max(small, 0))
        })
      }
    )
  })

  // A search tolerates one typo per word by trying again only when the exact
  // search found nothing (DEC-1888). Its cost: nothing for a search that
  // found something, one more list read (window and total) for one that tries
  // again, and neither grows with the table.
  eachDialect('Typo-tolerant search cost', (dialect) => {
    test(
      'API-RECORDS-QUERY-COST-020: a search with exact matches costs no statement more than one that cannot be tried again, a second try at most two more, the same over 50 records as over 5,000',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
        test.setTimeout(120_000)
        // GIVEN: a register of bank statements and one invoice, served by a
        // process that reports its per-request statement count
        await startServerWithSchema(TYPO_REGISTER_APP, {
          databaseEngine: dialect,
          env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
        })
        await createAuthenticatedUser()
        await seedTypoRegister(executeQuery, 1, 50)

        // WHEN: the same three searches are read live over 50 records, then over 5,000
        await searchCost(request, 'facture') // burns the process's one-time warm-up
        const small = await measureTypoSearches(request)
        await seedTypoRegister(executeQuery, 51, 5000)
        const large = await measureTypoSearches(request)

        // THEN: each answer is the one the search stands for: the invoice found
        // exactly, nothing for a short word, the invoice found one edit away
        for (const reading of [small, large]) {
          expect(reading.exact.titles).toEqual(['Facture mars 2026'])
          expect(reading.cannotRetry.titles).toEqual([])
          expect(reading.typo.titles).toEqual(['Facture mars 2026'])
        }

        // AND: a search that found something costs what a search that cannot
        // try again costs: the second try is never prepared
        // cost-compare: uncached -- every read names an unmet generation floor (COMPUTED_READ): live, never kept
        expect(small.exact.statements, 'an exact hit paid for a second try').toBe(
          small.cannotRetry.statements
        )

        // AND: the second try costs at most one more list read, its window and its total
        expect(
          small.typo.statements - small.exact.statements,
          `the typo search issued ${small.typo.statements} statements against ${small.exact.statements} for the exact one`
        ).toBeLessThanOrEqual(2)

        // AND: none of the three grows with the table: no statement per row or per candidate
        // cost-compare: uncached -- every read names an unmet generation floor (COMPUTED_READ): live, never kept
        expect(large.exact.statements).toBe(small.exact.statements)
        // cost-compare: uncached -- every read names an unmet generation floor (COMPUTED_READ): live, never kept
        expect(large.cannotRetry.statements).toBe(small.cannotRetry.statements)
        // cost-compare: uncached -- every read names an unmet generation floor (COMPUTED_READ): live, never kept
        expect(large.typo.statements).toBe(small.typo.statements)
      }
    )
  })

  // The typo retry's bound, in rows (DEC-1888): a statement count cannot see it, since a retry that
  // checks every row is still one statement. PostgreSQL counts the rows each table scan visits;
  // SQLite has no counter a spec can read, so this criterion runs on PostgreSQL alone.
  test(
    'API-RECORDS-QUERY-COST-022: on PostgreSQL, once it has analysed the table, a typo search that corrects nothing visits no more rows beyond its exact search over 5,000 records sharing its first two letters than over 500',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
      test.setTimeout(300_000)
      // GIVEN: a ledger of 500 lines whose every word starts with "co", analysed by PostgreSQL
      await startServerWithSchema(COMMON_PREFIX_LEDGER_APP, {
        databaseEngine: 'postgres',
        env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
      })
      await createAuthenticatedUser()
      await fillAnalysedLedger(executeQuery, 1, 500)

      // WHEN: a word no record holds within one edit ("contrbution") is searched,
      // beside a short word that is never corrected ("zq"), at 500 lines and at 5,000
      const small = await typoRetryExtraRows(request, executeQuery)
      await fillAnalysedLedger(executeQuery, 501, 5000)
      const large = await typoRetryExtraRows(request, executeQuery)

      // THEN: the second try visits no more rows when the table is ten times larger:
      // its cost follows the words looked up in the index, never the rows that
      // share a beginning with the query
      expect(
        large,
        `the second try visited ${small} rows beyond the exact search over 500 lines and ${large} over 5,000`
      ).toBeLessThanOrEqual(Math.max(small, 0))
    }
  )

  // The same bound on a table just filled: DEC-1888 promises a second try that "looks words up, it
  // never scans rows", and excepts no table. Autovacuum is off on the ledger, so PostgreSQL never
  // analyses it and the state holds. RED on the last assertion: the retry visits 1,000 rows over
  // 500 lines, 10,000 over 5,000.
  test.fixme(
    'API-RECORDS-QUERY-COST-023: on PostgreSQL, over a ledger just filled and not yet analysed, a typo search that corrects nothing visits no more rows beyond its exact search over 5,000 records than over 500',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
      test.setTimeout(300_000)
      // GIVEN: a ledger of 500 lines whose every word starts with "co", that
      // PostgreSQL has not analysed since it was filled
      await startServerWithSchema(COMMON_PREFIX_LEDGER_APP, {
        databaseEngine: 'postgres',
        env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
      })
      await createAuthenticatedUser()
      await executeQuery('ALTER TABLE ledger SET (autovacuum_enabled = false)')
      await seedCommonPrefixLedger(executeQuery, 1, 500)

      // WHEN: a word no record holds within one edit is searched, beside a short
      // word that is never corrected, at 500 lines and at 5,000
      const small = await typoRetryExtraRows(request, executeQuery)
      await seedCommonPrefixLedger(executeQuery, 501, 5000)
      const large = await typoRetryExtraRows(request, executeQuery)

      // THEN: the second try visits no more rows when the table is ten times larger
      expect(
        large,
        `the second try visited ${small} rows beyond the exact search over 500 lines and ${large} over 5,000`
      ).toBeLessThanOrEqual(Math.max(small, 0))
    }
  )

  // One search box over several tables answers one group per table, each a
  // window of five and its true total (DEC-1889). Its cost: no statement per
  // record, at most a window and a total per table.
  eachDialect('Grouped search cost', (dialect) => {
    test(
      'API-RECORDS-QUERY-COST-021: a search grouped over two tables costs the same over 20 records as over 2,000, and the second table at most two statements more than one table alone',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, executeQuery }) => {
        test.setTimeout(120_000)
        // GIVEN: a help centre of guides and questions anyone may read, served by a
        // process that reports its per-request statement count
        await startServerWithSchema(GROUPED_HELP_APP, {
          databaseEngine: dialect,
          env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
        })
        await seedGroupedHelp(executeQuery)
        // WHEN: a visitor searches "refund" in one table, then in two, each table
        // read once before: its first read per process costs one statement more
        // THEN: see the criterion helper
        await expectGroupedSearchCost(request, executeQuery)
      }
    )
  })

  test(
    'API-RECORDS-QUERY-COST-006: a scheduled read looks up no table columns in the catalog on any run after its first',
    { tag: ['@spec', '@domain:records-api'] },
    async () => {
      test.setTimeout(60_000)

      // GIVEN: an app whose one automation fires every second and reads one
      // contact, with the per-run cost histograms pushed to a collector. No
      // request reaches the server: every run below is a scheduled run.
      // WHEN: the first run has been exported, and three more after it
      const later = await costOfLaterScheduledRuns('query-cost-scheduled-catalog')

      // THEN: the later runs did real work — the oracle is live, not a run
      // count of zero that would make every total below read zero too
      expect(later.runs).toBeGreaterThanOrEqual(LATER_RUNS)
      expect(later.statements).toBeGreaterThanOrEqual(later.runs)

      // AND: none of them asked the catalog which columns `contacts` has. The
      // first run may fill the per-process answer, and later runs read it.
      expect(
        later.catalogProbes,
        `${later.runs} scheduled runs after the first made ${later.catalogProbes} catalog lookups`
      ).toBe(0)
    }
  )

  test(
    'API-RECORDS-QUERY-COST-007: a scheduled read of one statement opens no transaction of its own; its run opens one, to end it with the step it ran',
    { tag: ['@spec', '@domain:records-api'] },
    async () => {
      test.setTimeout(60_000)

      // GIVEN: the same per-second automation, whose one step is a one-record
      // `record/list` — a read that is a single SELECT. Its run writes one step
      // row beside its own, so it ends in one transaction (the run's end and
      // the step it ran land together or not at all).
      // WHEN: the first run has been exported, and three more after it
      const later = await costOfLaterScheduledRuns('query-cost-scheduled-transactions')

      // THEN: the later runs did real work
      expect(later.runs).toBeGreaterThanOrEqual(LATER_RUNS)
      expect(later.statements).toBeGreaterThanOrEqual(later.runs)

      // AND: each run opened exactly one transaction, the one that ends it. Its
      // read opened none, so no pooled connection waited between BEGIN and
      // COMMIT for the event loop while the read ran: a read in a transaction
      // would make it two per run.
      expect(
        later.transactions,
        `${later.runs} scheduled runs after the first opened ${later.transactions} transactions`
      ).toBe(later.runs)
    }
  )

  test(
    'API-RECORDS-QUERY-COST-008: a filtered listing of a table with an AI field costs exactly one statement more than the same listing without it, on both engines',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
      test.setTimeout(90_000)
      // GIVEN: two tables alike but for an AI summary on the second, 60 harbour
      // WHEN: the same filtered page is read from both tables
      // THEN: the AI field costs one statement, its status read, and no second pass
      for (const dialect of ['postgres', 'sqlite'] as const) {
        await expectAiTableCostsOneStatementMore(
          { startServerWithSchema, request, executeQuery, createAuthenticatedUser },
          dialect
        )
      }
    }
  )
})

// ── Computed columns read for the window only (-009 to -014) ─────────────────
//
// A table with lookups, rollups, counts and a formula is served through a
// database view that computes them. Listing 100 of its rows must compute the computed columns of
// the window only: on PostgreSQL each rollup and count is a correlated subplan, which would
// otherwise run once per row OF THE TABLE. The answer would be the same 100 rows, so neither the
// statement count nor `X-Sovrium-Db-Rows` (rows handed to the process) would move. What moves is
// how often the database opens the table the rollups read. On PostgreSQL the database counts every
// scan of a table itself (`pg_stat_user_tables`), whoever makes it, so -009 to -012 read the scans
// of `time_entries`, the table every rollup, count and the formula over them reads. SQLite keeps no
// such count: on SQLite the same reads are held by the parity guards -013 and -014, which run on
// both engines.

/** The window -009 to -012 list, and the two table sizes they compare. */
const LEDGER_WINDOW = 100
const SMALL_LEDGER = 200
const LARGE_LEDGER = 5000

/**
 * The most scans of the entries table one listed row may cost: one per
 * computed column that reads it (the entries list, the hours rollup, the entry
 * count, the formula over the hours), with room to spare.
 */
const ENTRY_SCANS_PER_LISTED_ROW = 8

/**
 * An agency's project ledger: clients with a tier, projects linked to a
 * client, and the hours logged against each project. A project shows its
 * client's tier (a lookup), its total hours (a rollup), its number of entries
 * (a count) and those hours in minutes (a formula over the rollup). A member reads every project that is not archived, never its
 * budget and never its entry count; the admin reads everything.
 */
const projectLedgerApp = {
  name: 'agency-project-ledger',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'clients',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'tier', type: 'single-line-text' as const },
      ],
    },
    {
      id: 2,
      name: 'projects',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
        { id: 3, name: 'budget', type: 'decimal' as const },
        {
          id: 4,
          name: 'client',
          type: 'relationship' as const,
          relatedTable: 'clients',
          relationType: 'many-to-one' as const,
        },
        {
          id: 5,
          name: 'client_tier',
          type: 'lookup' as const,
          relationshipField: 'client',
          relatedField: 'tier',
        },
        {
          id: 6,
          name: 'entries',
          type: 'relationship' as const,
          relatedTable: 'time_entries',
          relationType: 'one-to-many' as const,
          reciprocalField: 'project',
        },
        {
          id: 7,
          name: 'hours',
          type: 'rollup' as const,
          relationshipField: 'entries',
          relatedField: 'hours',
          aggregation: 'sum' as const,
        },
        { id: 8, name: 'entry_count', type: 'count' as const, relationshipField: 'entries' },
        {
          id: 9,
          name: 'minutes_logged',
          type: 'formula' as const,
          formula: 'hours * 60',
          resultType: 'decimal' as const,
        },
      ],
      permissions: {
        read: ['admin', 'member'],
        create: ['admin'],
        update: ['admin'],
        delete: ['admin'],
        fields: [
          { field: 'budget', read: ['admin'] },
          { field: 'entry_count', read: ['admin'] },
        ],
      },
      rowLevelPermissions: {
        read: { when: { field: 'status', operator: 'neq' as const, value: 'archived' } },
      },
      views: [
        {
          id: 'gold_by_hours',
          name: 'Gold clients, most hours first',
          filters: { and: [{ field: 'client_tier', operator: 'equals', value: 'gold' }] },
          sorts: [{ field: 'hours', direction: 'desc' as const }],
          permissions: { read: ['admin', 'member'] },
        },
      ],
    },
    {
      id: 3,
      name: 'time_entries',
      fields: [
        {
          id: 1,
          name: 'project',
          type: 'relationship' as const,
          relatedTable: 'projects',
          relationType: 'many-to-one' as const,
        },
        { id: 2, name: 'hours', type: 'decimal' as const },
      ],
    },
  ],
}

/** Atlas and Cobalt are gold clients, Borealis silver. */
const LEDGER_CLIENTS = [
  { id: 1, name: 'Atlas', tier: 'gold' },
  { id: 2, name: 'Borealis', tier: 'silver' },
  { id: 3, name: 'Cobalt', tier: 'gold' },
] as const

/**
 * What project `n` holds. Every tenth project is archived; project `n` is
 * billed to client `n % 3 + 1` and logs two entries, `(7n mod 61)` hours and
 * one hour, so up to 60 projects every total is distinct (7 and 61 are
 * coprime) and a sort on the total has no ties to break.
 */
const ledgerProject = (n: number) => {
  const totalHours = ((7 * n) % 61) + 1
  const client = (n % 3) + 1
  return {
    n,
    name: `Project ${n}`,
    status: n % 10 === 0 ? 'archived' : 'active',
    budget: n * 1000,
    client,
    tier: LEDGER_CLIENTS[client - 1]?.tier ?? 'silver',
    entryHours: [(7 * n) % 61, 1] as const,
    totalHours,
    minutesLogged: totalHours * 60,
  }
}

/**
 * Seed projects `from + 1` to `to` and their entries, each in one INSERT. The
 * entries of project `n` are inserted in order, so when projects are seeded
 * from 1 in one go, they get the entry ids `2n - 1` and `2n`.
 */
const seedLedger = async (
  executeQuery: (sql: string) => Promise<unknown>,
  from: number,
  to: number
): Promise<void> => {
  if (from === 0) {
    const clients = LEDGER_CLIENTS.map((c) => `('${c.name}', '${c.tier}')`).join(', ')
    await executeQuery(`INSERT INTO clients (name, tier) VALUES ${clients}`)
  }
  const projects = Array.from({ length: to - from }, (_, i) => ledgerProject(from + i + 1))
  await executeQuery(
    `INSERT INTO projects (name, status, budget, client) VALUES ${projects
      .map((p) => `('${p.name}', '${p.status}', ${p.budget}, ${p.client})`)
      .join(', ')}`
  )
  await executeQuery(
    `INSERT INTO time_entries (project, hours) VALUES ${projects
      .flatMap((p) => p.entryHours.map((hours) => `(${p.n}, ${hours})`))
      .join(', ')}`
  )
}

/**
 * How many times PostgreSQL has opened `time_entries`, by a sequential or an
 * index scan, whoever asked. A server publishes its counts when it goes idle,
 * within ten seconds, so a reading is taken once the count has held still
 * longer than that.
 */
const ENTRY_TABLE_SCANS = `SELECT CAST(COALESCE(seq_scan, 0) + COALESCE(idx_scan, 0) AS INTEGER) AS scans
  FROM pg_stat_user_tables WHERE relname = 'time_entries'`

const settledEntryScans = async (
  executeQuery: (sql: string) => Promise<{ rows: readonly Record<string, unknown>[] }>
): Promise<number> => {
  const read = async (): Promise<number> =>
    Number((await executeQuery(ENTRY_TABLE_SCANS)).rows[0]?.scans ?? 0)
  const state = { last: await read(), stillSince: Date.now() }
  await expect
    .poll(
      async () => {
        const now = await read()
        if (now !== state.last) Object.assign(state, { last: now, stillSince: Date.now() })
        return Date.now() - state.stillSince
      },
      { timeout: 90_000, intervals: [2000] }
    )
    .toBeGreaterThanOrEqual(12_000)
  return state.last
}

interface LedgerRecord {
  readonly id: string
  readonly fields: Readonly<Record<string, unknown>>
  readonly createdAt?: string
  readonly updatedAt?: string
}

interface LedgerBody {
  readonly records: readonly LedgerRecord[]
  readonly pagination: Readonly<Record<string, unknown>>
}

/** One reading of a list read on PostgreSQL: its answer and the entry-table scans it cost. */
interface ScannedRead {
  readonly status: number
  readonly body: LedgerBody
  readonly entryScans: number
}

/**
 * Read `path` once and count the scans of the entries table it cost, between
 * two settled readings. Nothing else reaches the server in between.
 */
const scannedRead = async (
  request: APIRequestContext,
  executeQuery: (sql: string) => Promise<{ rows: readonly Record<string, unknown>[] }>,
  path: string
): Promise<ScannedRead> => {
  const before = await settledEntryScans(executeQuery)
  const response = await request.get(path, { headers: COMPUTED_READ('projects') })
  const status = response.status()
  const body = (await response.json()) as LedgerBody
  const after = await settledEntryScans(executeQuery)
  return { status, body, entryScans: after - before }
}

/**
 * The window-cost criteria (-009 to -012): read `path` over 200 projects and
 * again once the ledger holds 5,000, as the admin, on PostgreSQL. Returns both
 * readings; the criterion checks its answer, then {@link expectEntryScansBoundedByWindow}.
 */
const readAtTwoLedgerSizes = async (
  fixtures: Pick<ServerFixtures, 'startServerWithSchema' | 'createAuthenticatedAdmin'> & {
    readonly request: APIRequestContext
    readonly executeQuery: (sql: string) => Promise<{ rows: readonly Record<string, unknown>[] }>
  },
  path: string,
  freshDatabase = false
): Promise<{ readonly small: ScannedRead; readonly large: ScannedRead }> => {
  const { startServerWithSchema, createAuthenticatedAdmin, request, executeQuery } = fixtures
  await startServerWithSchema(projectLedgerApp, { databaseEngine: 'postgres', freshDatabase })
  await createAuthenticatedAdmin({ email: 'nadia@agency.example' })
  // Each seed is followed by ANALYZE: the criterion counts how often the read
  // opens its window, not which plan PostgreSQL picks for a table it has not
  // analyzed yet (a sort on the hours then opens the entries twice per row,
  // until its own background analysis lands some seconds later)
  await seedLedger(executeQuery, 0, SMALL_LEDGER)
  await executeQuery('ANALYZE')
  // Burn the one-time per-process warm-up before measuring.
  expect((await request.get(path, { headers: COMPUTED_READ('projects') })).status()).toBe(200)

  const small = await scannedRead(request, executeQuery, path)
  expect(small.status).toBe(200)
  await seedLedger(executeQuery, SMALL_LEDGER, LARGE_LEDGER)
  await executeQuery('ANALYZE')
  const large = await scannedRead(request, executeQuery, path)
  expect(large.status).toBe(200)

  // The oracle is live: the page did the work whose cost is compared
  expect(small.body.records).toHaveLength(LEDGER_WINDOW)
  expect(large.body.records).toHaveLength(LEDGER_WINDOW)
  expect(
    small.entryScans,
    'no scan of the entries table: the oracle measures nothing'
  ).toBeGreaterThan(0)
  return { small, large }
}

/**
 * The cost half of -009 to -012: the entries table is opened no more often
 * over 5,000 projects than over 200, and at most 8 times per listed row.
 */
const expectEntryScansBoundedByWindow = (small: ScannedRead, large: ScannedRead): void => {
  const ceiling = ENTRY_SCANS_PER_LISTED_ROW * LEDGER_WINDOW
  expect(
    large.entryScans,
    `a ${LEDGER_WINDOW}-row window opened the entries table ${small.entryScans} times over ` +
      `${SMALL_LEDGER} projects and ${large.entryScans} times over ${LARGE_LEDGER}; ` +
      'growth means the computed columns of rows outside the window were computed'
  ).toBeLessThanOrEqual(small.entryScans)
  expect(
    large.entryScans,
    `${large.entryScans} scans for ${LEDGER_WINDOW} listed rows; the ceiling is ${ceiling}`
  ).toBeLessThanOrEqual(ceiling)
}

/** The live projects of the ledger, by the database, matching an optional SQL condition. */
const liveProjectCount = async (
  executeQuery: (sql: string) => Promise<{ rows: readonly Record<string, unknown>[] }>,
  condition = '1 = 1'
): Promise<number> =>
  Number(
    (
      await executeQuery(
        `SELECT COUNT(*) AS n FROM projects WHERE deleted_at IS NULL AND ${condition}`
      )
    ).rows[0]?.n
  )

/** Encode a list filter the way a grid sends it. */
const filterParam = (field: string, value: string): string =>
  encodeURIComponent(JSON.stringify({ and: [{ field, operator: 'equals', value }] }))

/** The ledger's parity seed: 60 projects, two of them trashed by the admin. */
const PARITY_LEDGER = 60
const PARITY_TRASHED = [7, 13] as const
const PARITY_PAGE = 25

/**
 * What a member reads of project `n`, exactly as the records API answers it on `dialect`: no
 * budget, no entry count, the client as its id, the entries as their ids, and the computed values
 * as numbers on SQLite and as decimal strings on PostgreSQL.
 */
const memberViewOf = (n: number, dialect: 'postgres' | 'sqlite') => {
  const p = ledgerProject(n)
  const computed = (value: number): number | string =>
    dialect === 'postgres' ? String(value) : value
  return {
    id: String(n),
    fields: {
      name: p.name,
      status: p.status,
      client: String(p.client),
      client_tier: p.tier,
      entries: [String(2 * n - 1), String(2 * n)],
      hours: computed(p.totalHours),
      minutes_logged: computed(p.minutesLogged),
    },
  }
}

/** The projects a member reads, in id order: not archived, not trashed. */
const memberVisibleProjects = (): readonly number[] =>
  Array.from({ length: PARITY_LEDGER }, (_, i) => i + 1).filter(
    (n) => n % 10 !== 0 && !(PARITY_TRASHED as readonly number[]).includes(n)
  )

/** The envelope's pagination block as the records API answers it. */
const paginationOf = (offset: number, limit: number, total: number) => ({
  page: Math.floor(offset / limit) + 1,
  limit,
  offset,
  total,
  totalPages: Math.ceil(total / limit),
  hasNextPage: offset + limit < total,
  hasPreviousPage: offset > 0,
})

/** A page's records without their timestamps, which no seed can predict. */
const withoutStamps = (body: LedgerBody) =>
  body.records.map((record) => {
    expect(record.createdAt).toEqual(expect.any(String))
    expect(record.updatedAt).toEqual(expect.any(String))
    return { id: record.id, fields: record.fields }
  })

/**
 * Boot the parity ledger on `dialect`: 60 projects, two trashed by the admin,
 * then sign in as Theo, a member, who reads every project not archived.
 */
const bootParityLedger = async (
  fixtures: Pick<
    ServerFixtures,
    'startServerWithSchema' | 'createAuthenticatedAdmin' | 'createAuthenticatedMember'
  > & {
    readonly request: APIRequestContext
    readonly executeQuery: (sql: string) => Promise<{ rows: readonly Record<string, unknown>[] }>
  },
  dialect: 'postgres' | 'sqlite',
  freshDatabase = false
): Promise<void> => {
  const { startServerWithSchema, createAuthenticatedAdmin, createAuthenticatedMember } = fixtures
  await startServerWithSchema(projectLedgerApp, { databaseEngine: dialect, freshDatabase })
  await createAuthenticatedAdmin({ email: 'nadia@agency.example' })
  await seedLedger(fixtures.executeQuery, 0, PARITY_LEDGER)
  for (const id of PARITY_TRASHED) {
    expect((await fixtures.request.delete(`/api/tables/projects/records/${id}`)).status()).toBe(204)
  }
  await createAuthenticatedMember({ email: 'theo@agency.example' })
}

/** API-RECORDS-QUERY-COST-013, shared by its @spec and the regression step. */
async function expectWindowAnswersAsToday(
  request: APIRequestContext,
  dialect: 'postgres' | 'sqlite'
): Promise<void> {
  const visible = memberVisibleProjects()
  const list = async (query: string): Promise<LedgerBody> => {
    const response = await request.get(`/api/tables/projects/records?${query}`)
    expect(response.status(), await response.text()).toBe(200)
    return (await response.json()) as LedgerBody
  }

  // The first, second and last pages, and a window past the end
  for (const offset of [0, PARITY_PAGE, 2 * PARITY_PAGE, 3 * PARITY_PAGE]) {
    const body = await list(`limit=${PARITY_PAGE}&offset=${offset}`)
    expect(withoutStamps(body)).toEqual(
      visible.slice(offset, offset + PARITY_PAGE).map((n) => memberViewOf(n, dialect))
    )
    expect(body.pagination).toEqual(paginationOf(offset, PARITY_PAGE, visible.length))
  }

  // Sorted on the hours rollup, most hours first
  const byHours = [...visible].sort(
    (a, b) => ledgerProject(b).totalHours - ledgerProject(a).totalHours
  )
  const sorted = await list(`limit=${PARITY_PAGE}&sort=hours:desc`)
  expect(withoutStamps(sorted)).toEqual(
    byHours.slice(0, PARITY_PAGE).map((n) => memberViewOf(n, dialect))
  )
  const sortedSecond = await list(`limit=${PARITY_PAGE}&offset=${PARITY_PAGE}&sort=hours:desc`)
  expect(withoutStamps(sortedSecond)).toEqual(
    byHours.slice(PARITY_PAGE, 2 * PARITY_PAGE).map((n) => memberViewOf(n, dialect))
  )

  // Filtered on the client-tier lookup
  const gold = visible.filter((n) => ledgerProject(n).tier === 'gold')
  const filtered = await list(`limit=${PARITY_PAGE}&filter=${filterParam('client_tier', 'gold')}`)
  expect(withoutStamps(filtered)).toEqual(
    gold.slice(0, PARITY_PAGE).map((n) => memberViewOf(n, dialect))
  )
  expect(filtered.pagination).toEqual(paginationOf(0, PARITY_PAGE, gold.length))

  // Through the view: gold clients, most hours first
  const viewResponse = await request.get(
    `/api/tables/projects/views/gold_by_hours/records?limit=${PARITY_PAGE}`
  )
  expect(viewResponse.status()).toBe(200)
  const viewBody = (await viewResponse.json()) as LedgerBody
  const goldByHours = byHours.filter((n) => ledgerProject(n).tier === 'gold')
  expect(withoutStamps(viewBody)).toEqual(
    goldByHours.slice(0, PARITY_PAGE).map((n) => memberViewOf(n, dialect))
  )

  // A sort on a computed field she may not read is refused like a missing field
  const hiddenSort = await request.get(
    `/api/tables/projects/records?limit=${PARITY_PAGE}&sort=entry_count:desc`
  )
  expect(hiddenSort.status()).toBe(404)
}

/** API-RECORDS-QUERY-COST-014, shared by its @spec and the regression step. */
async function expectTotalsCountedByTheDatabase(
  request: APIRequestContext,
  executeQuery: (sql: string) => Promise<{ rows: readonly Record<string, unknown>[] }>
): Promise<void> {
  const totalOf = async (query: string): Promise<unknown> => {
    const response = await request.get(`/api/tables/projects/records?limit=5&${query}`)
    expect(response.status()).toBe(200)
    return ((await response.json()) as LedgerBody).pagination.total
  }
  // Every project she may read: live, and not archived (her row rule)
  const readable = await liveProjectCount(executeQuery, "status <> 'archived'")
  expect(readable, 'the seed leaves 52 projects a member may read').toBe(
    memberVisibleProjects().length
  )
  expect(await totalOf('')).toBe(readable)
  // The same, filtered on the client-tier lookup
  expect(await totalOf(`filter=${filterParam('client_tier', 'gold')}`)).toBe(
    await liveProjectCount(executeQuery, "status <> 'archived' AND client_tier = 'gold'")
  )
  // The same, sorted on the hours rollup: a sort never changes the total
  expect(await totalOf('sort=hours:desc')).toBe(readable)
}

/**
 * The harbour's charters, for the list read's three fallbacks (-015 to -017):
 * voyage legs keyed on their voyage and leg together, and charters reading,
 * through their vessel, a count of the crew aboard (a count with its own
 * condition, which only the view's definition carries).
 */
const harbourApp = {
  name: 'harbour-charters',
  auth: { strategies: [{ type: 'emailAndPassword' as const }] },
  tables: [
    {
      id: 1,
      name: 'vessels',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        {
          id: 2,
          name: 'crew',
          type: 'relationship' as const,
          relatedTable: 'crew_members',
          relationType: 'one-to-many' as const,
          reciprocalField: 'vessel',
        },
        {
          id: 3,
          name: 'crew_aboard',
          type: 'count' as const,
          relationshipField: 'crew',
          filters: { field: 'status', operator: 'equals' as const, value: 'aboard' },
        },
      ],
    },
    {
      id: 2,
      name: 'crew_members',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
        {
          id: 3,
          name: 'vessel',
          type: 'relationship' as const,
          relatedTable: 'vessels',
          relationType: 'many-to-one' as const,
        },
      ],
    },
    {
      id: 3,
      name: 'charters',
      fields: [
        { id: 1, name: 'client', type: 'single-line-text' as const },
        { id: 2, name: 'status', type: 'single-line-text' as const },
        {
          id: 3,
          name: 'vessel',
          type: 'relationship' as const,
          relatedTable: 'vessels',
          relationType: 'many-to-one' as const,
        },
        {
          id: 4,
          name: 'vessel_crew_aboard',
          type: 'lookup' as const,
          relationshipField: 'vessel',
          relatedField: 'crew_aboard',
        },
      ],
      views: [
        {
          id: 'crewed_first',
          name: 'Crewed charters, most crew aboard first',
          filters: { and: [{ field: 'vessel_crew_aboard', operator: 'greaterThan', value: 0 }] },
          sorts: [{ field: 'vessel_crew_aboard', direction: 'desc' as const }],
        },
      ],
    },
    {
      id: 4,
      name: 'voyage_legs',
      primaryKey: { type: 'composite' as const, fields: ['id', 'leg'] },
      fields: [
        { id: 1, name: 'id', type: 'integer' as const, required: true },
        { id: 2, name: 'leg', type: 'integer' as const, required: true },
        { id: 3, name: 'port', type: 'single-line-text' as const },
        {
          id: 4,
          name: 'vessel',
          type: 'relationship' as const,
          relatedTable: 'vessels',
          relationType: 'many-to-one' as const,
        },
        {
          id: 5,
          name: 'vessel_name',
          type: 'lookup' as const,
          relationshipField: 'vessel',
          relatedField: 'name',
        },
      ],
    },
  ],
}

interface HarbourRecord {
  readonly id: string
  readonly fields: Readonly<Record<string, unknown>>
}

/**
 * Boot the harbour on `dialect` and sign its skipper in: three vessels, five
 * crew (two aboard the Albatross, one aboard the Bluefin, none aboard the
 * Cormorant), four charters, and three voyage legs. On PostgreSQL the first
 * voyage has two legs under one voyage number; on SQLite the search index
 * keeps one entry per id, so each leg there has a voyage of its own.
 */
async function bootHarbour(
  fixtures: Pick<ServerFixtures, 'startServerWithSchema' | 'createAuthenticatedUser'> & {
    readonly executeQuery: (sql: string) => Promise<unknown>
  },
  dialect: 'postgres' | 'sqlite',
  freshDatabase = false
): Promise<void> {
  const { startServerWithSchema, createAuthenticatedUser, executeQuery } = fixtures
  await startServerWithSchema(harbourApp, { databaseEngine: dialect, freshDatabase })
  await createAuthenticatedUser({ email: 'skipper@harbour.example' })
  await executeQuery(
    "INSERT INTO vessels (id, name) VALUES (1, 'Albatross'), (2, 'Bluefin'), (3, 'Cormorant')"
  )
  await executeQuery(
    `INSERT INTO crew_members (name, status, vessel) VALUES
       ('Ana Ribeiro', 'aboard', 1), ('Ben Okafor', 'aboard', 1), ('Cyril Moreau', 'ashore', 1),
       ('Dee Lindqvist', 'aboard', 2), ('Eli Navarro', 'ashore', 3)`
  )
  await executeQuery(
    `INSERT INTO charters (client, status, vessel) VALUES
       ('Lena Varga', 'confirmed', 1), ('Omar Haddad', 'pending', 2),
       ('Aiko Tanaka', 'confirmed', 3), ('Bruno Costa', 'confirmed', 2)`
  )
  const secondLegVoyage = dialect === 'postgres' ? 1 : 3
  await executeQuery(
    `INSERT INTO voyage_legs (id, leg, port, vessel) VALUES
       (1, 1, 'Brest', 1), (${String(secondLegVoyage)}, 2, 'Lorient', 1), (2, 1, 'Cherbourg', 2)`
  )
}

/** A list of the harbour's records, answered 200. */
async function harbourList(
  request: APIRequestContext,
  path: string
): Promise<{ readonly records: readonly HarbourRecord[]; readonly total: number }> {
  const response = await request.get(path)
  expect(response.status(), await response.text()).toBe(200)
  const body = (await response.json()) as {
    records: HarbourRecord[]
    pagination: { total: number }
  }
  return { records: body.records, total: body.pagination.total }
}

/** Each charter as a client and her vessel's crew aboard, read as a number. */
const crewAboardOf = (records: readonly HarbourRecord[]) =>
  records.map((record) => [record.fields.client, Number(record.fields.vessel_crew_aboard)])

/** A voyage leg as the skipper reads it: its port, voyage, leg and vessel. */
const legsAsRead = (records: readonly HarbourRecord[]) =>
  records.map((record) => ({
    port: record.fields.port,
    voyage: record.id,
    leg: record.fields.leg,
    vessel: record.fields.vessel_name,
  }))

/** API-RECORDS-QUERY-COST-015, shared by its @spec and the regression step. */
async function expectCompositeKeyListsEveryRow(
  request: APIRequestContext,
  dialect: 'postgres' | 'sqlite'
): Promise<void> {
  const voyageOfLorient = dialect === 'postgres' ? '1' : '3'
  const legs = [
    { port: 'Brest', voyage: '1', leg: 1, vessel: 'Albatross' },
    { port: 'Lorient', voyage: voyageOfLorient, leg: 2, vessel: 'Albatross' },
    { port: 'Cherbourg', voyage: '2', leg: 1, vessel: 'Bluefin' },
  ]
  // Every leg, each with its vessel's name, and the true total
  const all = await harbourList(request, '/api/tables/voyage_legs/records')
  expect(
    legsAsRead(all.records).sort((a, b) => String(a.port).localeCompare(String(b.port)))
  ).toEqual([...legs].sort((a, b) => a.port.localeCompare(b.port)))
  expect(all.total).toBe(legs.length)
  // A window of two holds two legs, never a third read back under a shared voyage
  const window = await harbourList(request, '/api/tables/voyage_legs/records?limit=2')
  expect(window.records).toHaveLength(2)
  expect(window.total).toBe(legs.length)
  const rest = await harbourList(request, '/api/tables/voyage_legs/records?limit=2&offset=2')
  expect(
    [...legsAsRead(window.records), ...legsAsRead(rest.records)].map((leg) => leg.port).sort()
  ).toEqual(['Brest', 'Cherbourg', 'Lorient'])
}

/** API-RECORDS-QUERY-COST-016, shared by its @spec and the regression step. */
async function expectMalformedFilterNodesReadAsTheBuilder(
  request: APIRequestContext
): Promise<void> {
  const filtered = (filter: unknown) =>
    harbourList(
      request,
      `/api/tables/charters/records?filter=${encodeURIComponent(JSON.stringify(filter))}`
    )
  // A node naming a field and holding a group is read as its group
  const groupNamingAField = await filtered({
    and: [
      {
        field: 'status',
        and: [{ field: 'vessel_crew_aboard', operator: 'equals', value: 1 }],
      },
    ],
  })
  expect(crewAboardOf(groupNamingAField.records)).toEqual([
    ['Omar Haddad', 1],
    ['Bruno Costa', 1],
  ])
  expect(groupNamingAField.total).toBe(2)
  // A node holding both an and and an or is read as its or
  const andBesideOr = await filtered({
    and: [
      {
        and: [{ field: 'status', operator: 'equals', value: 'pending' }],
        or: [{ field: 'vessel_crew_aboard', operator: 'equals', value: 2 }],
      },
    ],
  })
  expect(crewAboardOf(andBesideOr.records)).toEqual([['Lena Varga', 2]])
  expect(andBesideOr.total).toBe(1)
}

/** API-RECORDS-QUERY-COST-017, shared by its @spec and the regression step. */
async function expectFilteredCountAlongChainAnswersAsTheView(
  request: APIRequestContext
): Promise<void> {
  // Sorted on the crew aboard, most first
  const sorted = await harbourList(
    request,
    '/api/tables/charters/records?sort=vessel_crew_aboard:desc'
  )
  expect(crewAboardOf(sorted.records)).toEqual([
    ['Lena Varga', 2],
    ['Omar Haddad', 1],
    ['Bruno Costa', 1],
    ['Aiko Tanaka', 0],
  ])
  // Filtered to the charters whose vessel has crew aboard, most first
  const filter = encodeURIComponent(
    JSON.stringify({ and: [{ field: 'vessel_crew_aboard', operator: 'greaterThan', value: 0 }] })
  )
  const crewed = await harbourList(
    request,
    `/api/tables/charters/records?filter=${filter}&sort=vessel_crew_aboard:desc`
  )
  expect(crewAboardOf(crewed.records)).toEqual([
    ['Lena Varga', 2],
    ['Omar Haddad', 1],
    ['Bruno Costa', 1],
  ])
  expect(crewed.total).toBe(3)
  // The view that filters and sorts the same way answers the same charters
  const view = await harbourList(request, '/api/tables/charters/views/crewed_first/records')
  expect(crewAboardOf(view.records)).toEqual(crewAboardOf(crewed.records))
  expect(view.total).toBe(crewed.total)
}

/** The fixtures a window-cost criterion (-009 to -012) reads with. */
type LedgerCostFixtures = Parameters<typeof readAtTwoLedgerSizes>[0]

/** API-RECORDS-QUERY-COST-009, shared by its @spec and the regression step. */
async function expectPlainWindowReadsItsHoursOnly(
  fixtures: LedgerCostFixtures,
  freshDatabase = false
): Promise<void> {
  const { executeQuery } = fixtures
  const { small, large } = await readAtTwoLedgerSizes(
    fixtures,
    `/api/tables/projects/records?limit=${LEDGER_WINDOW}`,
    freshDatabase
  )
  // THEN: the window is the first 100 projects with their computed values,
  // and the total counts every live project
  expect(large.body.records.map((r) => r.id)).toEqual(
    Array.from({ length: LEDGER_WINDOW }, (_, i) => String(i + 1))
  )
  expect(Number(large.body.records[0]?.fields.hours)).toBe(ledgerProject(1).totalHours)
  expect(large.body.pagination.total).toBe(await liveProjectCount(executeQuery))
  // AND: the entries table is opened no more often over 5,000 projects
  // than over 200, and at most 8 times per listed row
  expectEntryScansBoundedByWindow(small, large)
}

/** API-RECORDS-QUERY-COST-010, shared by its @spec and the regression step. */
async function expectRollupSortedWindowReadsHoursOnce(
  fixtures: LedgerCostFixtures,
  freshDatabase = false
): Promise<void> {
  const { executeQuery } = fixtures
  const { small, large } = await readAtTwoLedgerSizes(
    fixtures,
    `/api/tables/projects/records?limit=${LEDGER_WINDOW}&sort=hours:desc`,
    freshDatabase
  )
  // THEN: the window is in order, headed by the most hours any project logged
  const hours = large.body.records.map((r) => Number(r.fields.hours))
  expect(hours).toEqual([...hours].sort((a, b) => b - a))
  const most = await executeQuery('SELECT MAX(hours) AS h FROM projects WHERE deleted_at IS NULL')
  expect(hours[0]).toBe(Number(most.rows[0]?.h))
  expect(large.body.pagination.total).toBe(await liveProjectCount(executeQuery))
  // AND: the entries table is opened no more often over 5,000 projects
  // than over 200, and at most 8 times per listed row
  expectEntryScansBoundedByWindow(small, large)
}

/** API-RECORDS-QUERY-COST-011, shared by its @spec and the regression step. */
async function expectLookupFilteredWindowReadsItsHoursOnly(
  fixtures: LedgerCostFixtures,
  freshDatabase = false
): Promise<void> {
  const { executeQuery } = fixtures
  const { small, large } = await readAtTwoLedgerSizes(
    fixtures,
    `/api/tables/projects/records?limit=${LEDGER_WINDOW}&filter=${filterParam('client_tier', 'gold')}`,
    freshDatabase
  )
  // THEN: every listed project bills a gold client, and the total counts
  // every live project that does
  expect(new Set(large.body.records.map((r) => r.fields.client_tier))).toEqual(new Set(['gold']))
  expect(large.body.pagination.total).toBe(
    await liveProjectCount(executeQuery, "client_tier = 'gold'")
  )
  // AND: the entries table is opened no more often over 5,000 projects
  // than over 200, and at most 8 times per listed row
  expectEntryScansBoundedByWindow(small, large)
}

/** API-RECORDS-QUERY-COST-012, shared by its @spec and the regression step. */
async function expectViewWindowReadsItsHoursOnly(
  fixtures: LedgerCostFixtures,
  freshDatabase = false
): Promise<void> {
  const { small, large } = await readAtTwoLedgerSizes(
    fixtures,
    `/api/tables/projects/views/gold_by_hours/records?limit=${LEDGER_WINDOW}`,
    freshDatabase
  )
  // THEN: the view's window is gold, in order of hours
  const hours = large.body.records.map((r) => Number(r.fields.hours))
  expect(hours).toEqual([...hours].sort((a, b) => b - a))
  expect(new Set(large.body.records.map((r) => r.fields.client_tier))).toEqual(new Set(['gold']))
  // AND: the entries table is opened no more often over 5,000 projects
  // than over 200, and at most 8 times per listed row
  expectEntryScansBoundedByWindow(small, large)
}

/** A grouped list's answer: its window, and each group of the first level with its count. */
interface GroupedLedgerBody extends LedgerBody {
  readonly groups?: readonly {
    readonly name: string | null
    readonly count: number
    readonly aggregations?: { readonly sum?: unknown }
  }[]
}

/** Each group's count, by its name, as a grouped list answers it. */
const groupCountsOf = (body: LedgerBody): Readonly<Record<string, number>> =>
  Object.fromEntries(
    ((body as GroupedLedgerBody).groups ?? []).map((group) => [String(group.name), group.count])
  )

/** The live projects of each status, by the database. */
const liveProjectsByStatus = async (
  executeQuery: (sql: string) => Promise<{ rows: readonly Record<string, unknown>[] }>
): Promise<Readonly<Record<string, number>>> =>
  Object.fromEntries(
    (
      await executeQuery(
        'SELECT status, COUNT(*) AS n FROM projects WHERE deleted_at IS NULL GROUP BY status'
      )
    ).rows.map((row) => [String(row.status), Number(row.n)])
  )

/** One size of the ledger read twice: right after a write, then asked again with nothing written. */
interface LiveAndAgain {
  readonly live: ScannedRead
  readonly again: ScannedRead
}

/**
 * API-RECORDS-QUERY-COST-018, shared by its @spec and the regression step.
 * The admin lists the ledger grouped on its status, 100 projects a page,
 * on PostgreSQL: right after the seed of 200 projects and asked again, then
 * right after the ledger grows to 5,000 and asked again.
 */
async function expectStatusGroupedListReadsItsHoursOnly(
  fixtures: LedgerCostFixtures,
  freshDatabase = false
): Promise<void> {
  const { startServerWithSchema, createAuthenticatedAdmin, request, executeQuery } = fixtures
  const path = `/api/tables/projects/records?groupBy=status&limit=${LEDGER_WINDOW}`
  await startServerWithSchema(projectLedgerApp, { databaseEngine: 'postgres', freshDatabase })
  await createAuthenticatedAdmin({ email: 'nadia@agency.example' })
  // Burn the one-time per-process warm-up on the empty ledger: the seed that
  // follows is a write, so the first reading after it is live.
  expect((await request.get(path)).status()).toBe(200)

  const readTwice = async (size: number): Promise<LiveAndAgain> => {
    const live = await scannedRead(request, executeQuery, path)
    const again = await scannedRead(request, executeQuery, path)
    for (const reading of [live, again]) {
      expect(reading.status).toBe(200)
      // The answer is true: a full window, the total and every group's count
      // the database's own
      expect(reading.body.records).toHaveLength(LEDGER_WINDOW)
      expect(reading.body.pagination.total).toBe(size)
      expect(groupCountsOf(reading.body)).toEqual(await liveProjectsByStatus(executeQuery))
    }
    return { live, again }
  }

  await seedLedger(executeQuery, 0, SMALL_LEDGER)
  const small = await readTwice(SMALL_LEDGER)
  await seedLedger(executeQuery, SMALL_LEDGER, LARGE_LEDGER)
  const large = await readTwice(LARGE_LEDGER)

  // THEN: the oracle is live: the window's hours were read from the entries
  expect(
    small.live.entryScans,
    'no scan of the entries table: the oracle measures nothing'
  ).toBeGreaterThan(0)
  // AND: read live, the entries table is opened no more often over 5,000
  // projects than over 200, and at most 8 times per listed row
  const ceiling = ENTRY_SCANS_PER_LISTED_ROW * LEDGER_WINDOW
  expect(
    large.live.entryScans,
    `grouped on the status, read live, the list opened the entries table ${small.live.entryScans} ` +
      `times over ${SMALL_LEDGER} projects and ${large.live.entryScans} times over ` +
      `${LARGE_LEDGER}; growth means the hours of projects outside the window were computed`
  ).toBeLessThanOrEqual(small.live.entryScans)
  expect(
    large.live.entryScans,
    `${large.live.entryScans} scans for ${LEDGER_WINDOW} listed rows; the ceiling is ${ceiling}`
  ).toBeLessThanOrEqual(ceiling)
  // AND: asked again with nothing written, it costs no more than it did live
  expect(small.again.entryScans).toBeLessThanOrEqual(small.live.entryScans)
  expect(large.again.entryScans).toBeLessThanOrEqual(large.live.entryScans)
}

/** Orders [count, sum] pairs by count, then by sum. */
const byCountThenHours = (a: readonly number[], b: readonly number[]): number =>
  a[0]! - b[0]! || a[1]! - b[1]!

/**
 * API-RECORDS-QUERY-COST-019, shared by its @spec and the regression step:
 * Theo, a member, lists the parity ledger grouped on the client, with the
 * hours summed per group. Each group's count and hours are what the database
 * holds for the projects he may read, and every listed project reads as it
 * does ungrouped, never a budget or an entry count.
 */
async function expectGroupedAnswersAsToday(
  request: APIRequestContext,
  dialect: 'postgres' | 'sqlite'
): Promise<void> {
  const visible = memberVisibleProjects()
  const response = await request.get(
    `/api/tables/projects/records?groupBy=client&limit=${PARITY_PAGE}&aggregate=hours:sum`
  )
  expect(response.status(), await response.text()).toBe(200)
  const body = (await response.json()) as GroupedLedgerBody

  // Each group is one client's projects Theo may read: its count and its hours
  const expected = LEDGER_CLIENTS.map((_, index) => {
    const ofClient = visible.filter((n) => ledgerProject(n).client === index + 1)
    return [ofClient.length, ofClient.reduce((sum, n) => sum + ledgerProject(n).totalHours, 0)]
  })
  const answered = (body.groups ?? []).map((group) => [
    group.count,
    Number(group.aggregations?.sum),
  ])
  expect([...answered].sort(byCountThenHours)).toEqual([...expected].sort(byCountThenHours))
  expect(body.pagination.total).toBe(visible.length)

  // Every listed project is one he may read, exactly as he reads it ungrouped
  expect(body.records).toHaveLength(PARITY_PAGE)
  const listed = withoutStamps(body)
  listed.forEach((record) => expect(visible).toContain(Number(record.id)))
  expect(listed).toEqual(listed.map((record) => memberViewOf(Number(record.id), dialect)))
}

test.describe('US-RECORDS-API-QUERY-COST: computed columns read for the window only', () => {
  // The cost half of story 4. PostgreSQL counts every scan of a table, so
  // these steps run on PostgreSQL only, each over a fresh ledger it grows from
  // 200 to 5,000 projects: about a minute a step. They run as two regressions of two steps each.
  // REGRESSION-SPLIT: suite-perf 4.1m — the four window-cost steps take about a minute each on PostgreSQL; folded, the file's regression ran 4.1 minutes
  test(
    'API-RECORDS-QUERY-COST-REGRESSION-3: a plain and a rollup-sorted window read the hours of the listed projects only',
    { tag: ['@regression', '@domain:records-api'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      test.setTimeout(300_000)
      const ledger = { startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }

      await test.step('API-RECORDS-QUERY-COST-009: listing 100 projects reads the hours of the listed projects only, over 5,000 projects as over 200', async () => {
        await expectPlainWindowReadsItsHoursOnly(ledger, true)
      })

      await test.step('API-RECORDS-QUERY-COST-010: the 100 projects with the most hours read each project’s hours at most once beside the window', async () => {
        await expectRollupSortedWindowReadsHoursOnce(ledger, true)
      })
    }
  )

  // REGRESSION-SPLIT: suite-perf 4.1m — the four window-cost steps take about a minute each on PostgreSQL; folded, the file's regression ran 4.1 minutes
  test(
    'API-RECORDS-QUERY-COST-REGRESSION-4: a lookup-filtered window and a view read the hours of the listed projects only',
    { tag: ['@regression', '@domain:records-api'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      test.setTimeout(300_000)
      const ledger = { startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }

      await test.step('API-RECORDS-QUERY-COST-011: 100 projects of gold clients compute the hours of the listed projects only', async () => {
        await expectLookupFilteredWindowReadsItsHoursOnly(ledger, true)
      })

      await test.step('API-RECORDS-QUERY-COST-012: a view filtered on a lookup and sorted on a rollup reads the hours of the listed projects only', async () => {
        await expectViewWindowReadsItsHoursOnly(ledger, true)
      })
    }
  )

  // REGRESSION-SPLIT: suite-perf 2.4m — the grouped list is read live and asked again at both ledger sizes on PostgreSQL; folded into REGRESSION-4 it would run 4.3 minutes
  test(
    'API-RECORDS-QUERY-COST-REGRESSION-5: a list grouped on a stored field reads the hours of the listed projects only, live and asked again',
    { tag: ['@regression', '@domain:records-api'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      test.setTimeout(300_000)
      const ledger = { startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }

      await test.step('API-RECORDS-QUERY-COST-018: 100 projects grouped on their status read the hours of the listed projects only, over 5,000 projects as over 200', async () => {
        await expectStatusGroupedListReadsItsHoursOnly(ledger, true)
      })
    }
  )

  test(
    'API-RECORDS-QUERY-COST-009: listing 100 projects of a ledger with lookups, rollups, counts and a formula reads the logged hours of the listed projects only, as often over 5,000 projects as over 200 (PostgreSQL)',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      test.setTimeout(300_000)
      // GIVEN: an agency's ledger of 200 projects, each with two time entries,
      // on PostgreSQL, which counts every scan of a table whoever makes it
      // WHEN: the admin lists the first 100 projects, and again once the
      // ledger holds 5,000
      // THEN: the window is the first 100 projects with their computed values,
      // and the total counts every live project
      // AND: the entries table is opened no more often over 5,000 projects
      // than over 200, and at most 8 times per listed row
      await expectPlainWindowReadsItsHoursOnly({
        startServerWithSchema,
        createAuthenticatedAdmin,
        request,
        executeQuery,
      })
    }
  )

  test(
    'API-RECORDS-QUERY-COST-010: listing the 100 projects with the most hours reads each project’s hours at most once beside the window, as often over 5,000 projects as over 200 (PostgreSQL)',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      test.setTimeout(300_000)
      // GIVEN: the same ledger, 200 projects then 5,000
      // WHEN: the admin sorts it on the hours rollup, most hours first
      // THEN: the window is in order, headed by the most hours any project logged
      // AND: the entries table is opened no more often over 5,000 projects
      // than over 200, and at most 8 times per listed row
      await expectRollupSortedWindowReadsHoursOnce({
        startServerWithSchema,
        createAuthenticatedAdmin,
        request,
        executeQuery,
      })
    }
  )

  test(
    'API-RECORDS-QUERY-COST-011: listing 100 projects of gold clients computes the hours of the listed projects only, as often over 5,000 projects as over 200 (PostgreSQL)',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      test.setTimeout(300_000)
      // GIVEN: the same ledger, 200 projects then 5,000, two clients in three gold
      // WHEN: the admin filters it on the client-tier lookup
      // THEN: every listed project bills a gold client, and the total counts
      // every live project that does
      // AND: the entries table is opened no more often over 5,000 projects
      // than over 200, and at most 8 times per listed row
      await expectLookupFilteredWindowReadsItsHoursOnly({
        startServerWithSchema,
        createAuthenticatedAdmin,
        request,
        executeQuery,
      })
    }
  )

  test(
    'API-RECORDS-QUERY-COST-012: the records of a view filtered on a lookup and sorted on a rollup read the hours of the listed projects only, as often over 5,000 projects as over 200 (PostgreSQL)',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      test.setTimeout(300_000)
      // GIVEN: the same ledger, 200 projects then 5,000, and its view of gold
      // clients' projects, most hours first
      // WHEN: the admin reads the view's first 100 records
      // THEN: the view's window is gold, in order of hours
      // AND: the entries table is opened no more often over 5,000 projects
      // than over 200, and at most 8 times per listed row
      await expectViewWindowReadsItsHoursOnly({
        startServerWithSchema,
        createAuthenticatedAdmin,
        request,
        executeQuery,
      })
    }
  )

  test(
    'API-RECORDS-QUERY-COST-018: listing 100 projects of the ledger grouped on their status opens the logged hours no more often over 5,000 projects than over 200, read right after a write and asked again (PostgreSQL)',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, createAuthenticatedAdmin, request, executeQuery }) => {
      test.setTimeout(300_000)
      // GIVEN: the agency's ledger on PostgreSQL, 200 projects then 5,000,
      // one in ten archived
      // WHEN: the admin lists it grouped on the status, 100 projects a page,
      // right after each seed and asked again with nothing written
      // THEN: each answer is a full window, the true total and every status's
      // true count
      // AND: read live, the entries table is opened no more often over 5,000
      // projects than over 200 and at most 8 times per listed row; asked again,
      // no more often than live
      await expectStatusGroupedListReadsItsHoursOnly({
        startServerWithSchema,
        createAuthenticatedAdmin,
        request,
        executeQuery,
      })
    }
  )

  eachDialect('Window answers kept exactly', (dialect) => {
    test(
      'API-RECORDS-QUERY-COST-013: a member reads every window of the ledger: values, order, hidden fields, pages, the empty window and the view',
      { tag: ['@spec', '@domain:records-api'] },
      async ({
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        request,
        executeQuery,
      }) => {
        // GIVEN: an agency ledger of 60 projects, six archived and two trashed,
        // read by Theo, a member, who may not read a budget or an entry count
        await bootParityLedger(
          {
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            request,
            executeQuery,
          },
          dialect
        )
        // WHEN: he pages through it, sorts it on hours, filters it on the
        // client's tier, opens the gold view, and sorts on the entry count
        // THEN: every answer is the one the records API gives, field for field, page for page
        await expectWindowAnswersAsToday(request, dialect)
      }
    )

    test(
      'API-RECORDS-QUERY-COST-014: the total of every list a member reads equals the database count of the live projects she may read, with trashed projects, her row rule and a filter present',
      { tag: ['@spec', '@domain:records-api'] },
      async ({
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        request,
        executeQuery,
      }) => {
        // GIVEN: the same ledger, six projects archived (hidden from a member by
        // her row rule) and two trashed by the admin
        await bootParityLedger(
          {
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            request,
            executeQuery,
          },
          dialect
        )
        // WHEN: Theo lists it plain, filtered on the client's tier, and sorted
        // THEN: each total is the database's own count of what he may read
        await expectTotalsCountedByTheDatabase(request, executeQuery)
      }
    )

    test(
      'API-RECORDS-QUERY-COST-015: a table keyed on its id and another column together lists every row once, each with its lookup, in windows and with the true total',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, createAuthenticatedUser, request, executeQuery }) => {
        // GIVEN: a harbour whose voyage legs are keyed on their voyage and leg
        // together, the first voyage calling at Brest then Lorient
        await bootHarbour({ startServerWithSchema, createAuthenticatedUser, executeQuery }, dialect)
        // WHEN: the skipper lists the legs whole, then two at a time
        // THEN: every leg is listed once with its vessel's name, and the total is 3
        await expectCompositeKeyListsEveryRow(request, dialect)
      }
    )

    test(
      'API-RECORDS-QUERY-COST-016: a filter whose node both names a field and holds a group, or holds both an and and an or, answers the same charters on SQLite and PostgreSQL',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, createAuthenticatedUser, request, executeQuery }) => {
        // GIVEN: the harbour's four charters, each reading its vessel's crew aboard
        await bootHarbour({ startServerWithSchema, createAuthenticatedUser, executeQuery }, dialect)
        // WHEN: the skipper sends two filters a client built badly
        // THEN: each is read as the WHERE clause reads it, with the same
        // charters and the same total on either engine
        await expectMalformedFilterNodesReadAsTheBuilder(request)
      }
    )

    test(
      'API-RECORDS-QUERY-COST-017: a list sorted or filtered on a lookup of a count with its own condition answers as the view that sorts and filters the same way',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, createAuthenticatedUser, request, executeQuery }) => {
        // GIVEN: the harbour's charters, each reading through its vessel the
        // count of the crew aboard, and a view of the crewed charters
        await bootHarbour({ startServerWithSchema, createAuthenticatedUser, executeQuery }, dialect)
        // WHEN: the skipper sorts the charters on the crew aboard, then keeps
        // the crewed ones, then opens the view
        // THEN: each answer counts only the crew aboard, and the list matches the view
        await expectFilteredCountAlongChainAnswersAsTheView(request)
      }
    )

    test(
      'API-RECORDS-QUERY-COST-019: a member lists the ledger grouped on the client: each group counts and sums the hours of the projects she may read, and every listed project reads as it does ungrouped',
      { tag: ['@spec', '@domain:records-api'] },
      async ({
        startServerWithSchema,
        createAuthenticatedAdmin,
        createAuthenticatedMember,
        request,
        executeQuery,
      }) => {
        // GIVEN: the same ledger, six projects archived and two trashed, read
        // by Theo, who may not read a budget or an entry count
        await bootParityLedger(
          {
            startServerWithSchema,
            createAuthenticatedAdmin,
            createAuthenticatedMember,
            request,
            executeQuery,
          },
          dialect
        )
        // WHEN: he lists the projects grouped on their client, the hours
        // logged summed in each group
        // THEN: each group counts and sums exactly the projects he may read of
        // that client, and each listed project reads as it does ungrouped
        await expectGroupedAnswersAsToday(request, dialect)
      }
    )
  })
})

/** API-RECORDS-QUERY-COST-008, shared by its @spec and the regression step. */
async function expectAiTableCostsOneStatementMore(
  {
    startServerWithSchema,
    request,
    executeQuery,
    createAuthenticatedUser,
  }: Pick<ServerFixtures, 'startServerWithSchema' | 'executeQuery' | 'createAuthenticatedUser'> & {
    readonly request: APIRequestContext
  },
  dialect: 'postgres' | 'sqlite'
): Promise<void> {
  const reportFields = [
    { id: 1, name: 'body', type: 'long-text' as const, required: true },
    { id: 2, name: 'status', type: 'single-line-text' as const },
  ]
  const twinTables = {
    name: 'query-cost-ai-status',
    auth: { strategies: [{ type: 'emailAndPassword' as const }] },
    tables: [
      { id: 1, name: 'plain_reports', fields: reportFields },
      {
        id: 2,
        name: 'ai_reports',
        fields: [
          ...reportFields,
          { id: 3, name: 'summary', type: 'ai-summary' as const, sourceFields: ['body'] },
        ],
      },
    ],
  }

  await test.step(`on ${dialect}`, async () => {
    // GIVEN: two tables alike but for an AI summary on the second, 60 harbour
    // reports in each, one in ten escalated, served by a process that reports
    // its per-request query count
    await startServerWithSchema(twinTables, {
      freshDatabase: true,
      databaseEngine: dialect,
      useAi: false,
      env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
    })
    await createAuthenticatedUser()
    for (const table of ['plain_reports', 'ai_reports']) {
      const values = Array.from(
        { length: 60 },
        (_unused, i) =>
          `('Harbour report ${String(i + 1)}: berth and tide.', '${i % 10 === 0 ? 'escalated' : 'open'}')`
      ).join(', ')
      await executeQuery(`INSERT INTO ${table} (body, status) VALUES ${values}`)
    }
    const list = async (table: string): Promise<APIResponse> => {
      const response = await request.get(`/api/tables/${table}/records`, {
        headers: COMPUTED_READ(table),
        params: {
          filter: JSON.stringify({
            and: [{ field: 'status', operator: 'equals', value: 'escalated' }],
          }),
          limit: '5',
        },
      })
      expect(response.status()).toBe(200)
      return response
    }
    // Burn each table's one-time warm-up so the two readings differ only by the AI field
    await list('plain_reports')
    await list('ai_reports')

    // WHEN: the same filtered page is read from both tables
    const plain = await list('plain_reports')
    const withAi = await list('ai_reports')
    const plainCount = readQueryCount(plain)
    const withAiCount = readQueryCount(withAi)
    // (control) both pages hold five escalated reports
    expect([await pageLengthOf(plain), await pageLengthOf(withAi)]).toEqual([5, 5])

    // THEN: the AI field costs one statement, its status read, and no second pass
    expect(
      withAiCount - plainCount,
      `the AI table's page issued ${withAiCount} queries against ${plainCount} for the plain one`
    ).toBe(1)
  })
}
