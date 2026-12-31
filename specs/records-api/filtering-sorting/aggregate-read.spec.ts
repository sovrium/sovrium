/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect, eachDialect } from '@/specs/fixtures'
import type { APIResponse } from '@playwright/test'

/**
 * E2E Tests for the Aggregate Read — `GET /api/tables/:tableId/aggregate`
 *
 * A KPI or a chart needs a FIGURE: a count, a sum, one total per category. Computed in the browser
 * from the first page of records, it would be wrong past that page: a "Deals" KPI over 250 deals
 * would say 100.
 *
 * The contract (`aggregateRecordsQuerySchema` and
 * `aggregateRecordsResponseSchema` in `src/domain/models/api/tables/aggregate.ts`):
 *
 * - `filter`, `aggregate` and the `q` search term take exactly the list
 *   endpoint's grammar;
 * - `groupBy` adds one group per value, `interval` buckets a date by calendar;
 * - the response carries `aggregations` (always) and `groups` (when grouped),
 *   never `records`;
 * - a grouping wider than 500 groups is refused with a 400, never cut short;
 * - every field the read names is permission-checked exactly as the list
 *   endpoint checks it, and a refusal is a 404.
 *
 * SHARED SEED: 250 deals whose figures are computable from their index, so
 * every expected value below is derived from the generator rather than typed
 * in. The first 100 deals — the size of one page — give different answers from the full 250 for
 * every figure that matters (count, sum, the partner-referral group, the March bucket), so a read
 * that only sees one page cannot pass by accident.
 */

const DEAL_COUNT = 250
const STAGES = ['lead', 'qualified', 'won', 'lost'] as const

interface Deal {
  readonly name: string
  readonly stage: string
  readonly source: string
  readonly value: number
  readonly closedAt: string
}

/** Deal `n` of the shared seed, numbered from 0. */
const dealAt = (n: number): Deal => ({
  name: `Deal ${String(n + 1).padStart(3, '0')}`,
  stage: STAGES[n % 4] ?? 'lead',
  // The last 50 deals are the only partner referrals: a read that sees only
  // the first page never meets that source at all.
  source: n >= 200 ? 'Partner referral' : n % 2 === 0 ? 'Outbound' : 'Inbound',
  value: ((n % 10) + 1) * 1000,
  closedAt: n < 100 ? '2026-01-15' : n < 200 ? '2026-02-15' : '2026-03-15',
})

const DEALS = Array.from({ length: DEAL_COUNT }, (_, n) => dealAt(n))

const sumOf = (deals: readonly Deal[]): number => deals.reduce((sum, d) => sum + d.value, 0)

/** A sales team's deals table, readable by any signed-in user. */
const salesApp = {
  name: 'aggregate-read-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'deals',
      fields: [
        { id: 1, name: 'name', type: 'single-line-text' },
        { id: 2, name: 'stage', type: 'single-line-text' },
        { id: 3, name: 'source', type: 'single-line-text' },
        { id: 4, name: 'value', type: 'decimal' },
        { id: 5, name: 'closed_at', type: 'date' },
        { id: 6, name: 'commission', type: 'decimal' },
      ],
      permissions: {
        read: 'authenticated',
        fields: [{ field: 'commission', read: ['admin'] }],
      },
    },
  ],
} as const

const seedDeals = async (
  executeQuery: (sql: string) => Promise<unknown>,
  deals: readonly Deal[] = DEALS
): Promise<void> => {
  const values = deals
    .map(
      (d) =>
        `('${d.name}', '${d.stage}', '${d.source}', ${d.value}, '${d.closedAt}', ${d.value / 10})`
    )
    .join(', ')
  await executeQuery(
    `INSERT INTO deals (name, stage, source, value, closed_at, commission) VALUES ${values}`
  )
}

interface AggregateBody {
  readonly records?: unknown
  readonly aggregations?: Readonly<Record<string, unknown>>
  readonly groups?: readonly {
    readonly name: string | null
    readonly count: number
    readonly aggregations?: Readonly<Record<string, unknown>>
  }[]
}

/** Each group's count, keyed by its name. */
const countsByGroup = (body: AggregateBody): Record<string, number> =>
  Object.fromEntries((body.groups ?? []).map((g) => [g.name ?? '', g.count]))

/** Each group's `sum`, keyed by its name. */
const sumsByGroup = (body: AggregateBody): Record<string, number> =>
  Object.fromEntries((body.groups ?? []).map((g) => [g.name ?? '', Number(g.aggregations?.sum)]))

const aggregate = async (
  request: { get: (url: string, options?: object) => Promise<APIResponse> },
  params: Record<string, string>
): Promise<APIResponse> => request.get('/api/tables/deals/aggregate', { params })

/**
 * Seven expenses for the distribution criteria: amounts from a -20 refund to
 * 180, one exactly on a boundary of 50, one missing; coupons empty two ways.
 */
const expensesApp = {
  name: 'aggregate-distribution-app',
  auth: { strategies: [{ type: 'emailAndPassword' }] },
  tables: [
    {
      id: 1,
      name: 'expenses',
      fields: [
        { id: 1, name: 'customer', type: 'single-line-text' },
        { id: 2, name: 'coupon', type: 'single-line-text' },
        { id: 3, name: 'category', type: 'single-line-text' },
        { id: 4, name: 'amount', type: 'decimal' },
        { id: 5, name: 'rate', type: 'decimal' },
        { id: 6, name: 'spent_on', type: 'date' },
      ],
      permissions: { read: 'authenticated' },
    },
  ],
} as const

const EXPENSE_ROWS = [
  `INSERT INTO expenses (customer, coupon, category, amount, rate, spent_on) VALUES
    ('Ada', 'SPRING', 'travel', 12, 0.3, '2026-11-02'),
    ('Ada', NULL, 'travel', 49.99, NULL, '2026-11-03'),
    ('Ben', 'SPRING', 'meals', 50, 0.1, '2026-11-04'),
    ('Cleo', '', 'meals', 175, NULL, '2026-11-05'),
    ('Ben', 'AUTUMN', 'office', 180, NULL, '2026-11-06'),
    ('Dan', NULL, 'office', NULL, NULL, '2026-11-07'),
    ('Ada', 'REFUND', 'travel', -20, NULL, '2026-11-08')`,
]

const expensesAggregate = async (
  request: { get: (url: string, options?: object) => Promise<APIResponse> },
  params: Record<string, string>
): Promise<APIResponse> => request.get('/api/tables/expenses/aggregate', { params })

/** Each group's name and count, in the order the read lists them. */
const namesAndCountsOf = (body: AggregateBody): readonly (readonly [string | null, number])[] =>
  (body.groups ?? []).map((group) => [group.name, group.count] as const)

/** The "value by source" chart's question. */
const VALUE_BY_SOURCE = { groupBy: 'source', aggregate: 'value:sum' } as const

/** What one read cost the database: the statements it issued and the rows they returned. */
interface ReadCost {
  readonly queries: number
  readonly rows: number
}

/** The cost a response reports, failing when the seam is silent (a silent seam proves nothing). */
const costOf = (response: APIResponse): ReadCost => {
  const headers = response.headers()
  const queries = headers['x-sovrium-db-queries']
  const rows = headers['x-sovrium-db-rows']
  expect(queries, 'x-sovrium-db-queries missing — the seam is not reporting').toBeDefined()
  expect(rows, 'x-sovrium-db-rows missing — the seam is not reporting').toBeDefined()
  return { queries: Number(queries), rows: Number(rows) }
}

/**
 * THE TWO COSTS OF THE "VALUE BY SOURCE" READ. A server keeps an aggregate's
 * answer until a write touches the table it reads (ADR-070), so one read has
 * two costs: _live_, right after a write, and _asked again_, with nothing
 * written since. A cost criterion compares live with live and asked again with
 * asked again, never one with the other.
 *
 * Each round renames deal 1, a write to `deals` that moves the table's
 * generation and leaves every figure as it was. The round "write, read, read
 * again" is retried, write included, until the repeat costs fewer statements:
 * a server keeps nothing for a moment after it starts, or while it is not sure
 * it heard every write. Every assertion made on the returned costs is exact.
 */
const liveThenAgain = async (
  request: { get: (url: string, options?: object) => Promise<APIResponse> },
  executeQuery: (sql: string) => Promise<unknown>
): Promise<{ readonly live: ReadCost; readonly again: ReadCost; readonly body: AggregateBody }> => {
  const round = {
    touches: 0,
    live: { queries: 0, rows: 0 },
    again: { queries: 0, rows: 0 },
    body: {} as AggregateBody,
  }
  await expect(async () => {
    round.touches += 1
    await executeQuery(`UPDATE deals SET name = 'Deal 001 (renamed ${round.touches})' WHERE id = 1`)
    const live = await aggregate(request, VALUE_BY_SOURCE)
    expect(live.status()).toBe(200)
    round.live = costOf(live)
    const again = await aggregate(request, VALUE_BY_SOURCE)
    expect(again.status()).toBe(200)
    round.again = costOf(again)
    round.body = await again.json()
    expect(
      round.again.queries,
      `live ${round.live.queries} statements, asked again ${round.again.queries}`
    ).toBeLessThan(round.live.queries)
  }).toPass({ timeout: 15_000 })
  return { live: round.live, again: round.again, body: round.body }
}

/**
 * The deals table with two views: the won deals, opened to visitors with no
 * account through `public: true` and showing three fields, and the large
 * deals, kept to admins.
 */
const salesWithViewsApp = {
  ...salesApp,
  tables: salesApp.tables.map((table) => ({
    ...table,
    views: [
      {
        id: 'won',
        name: 'Won deals',
        filters: { and: [{ field: 'stage', operator: 'equals', value: 'won' }] },
        fields: ['name', 'source', 'value'],
        permissions: { public: true },
      },
      {
        id: 'large',
        name: 'Large deals',
        filters: { and: [{ field: 'value', operator: 'greaterThanOrEqual', value: 8000 }] },
        permissions: { read: ['admin'] },
      },
    ],
  })),
} as const

const WON = DEALS.filter((d) => d.stage === 'won')

/** The aggregate read of one view and the view's own records read, side by side. */
const viewAnswers = async (
  caller: { get: (url: string, options?: object) => Promise<APIResponse> },
  view: string,
  aggregateParam: string
): Promise<{ readonly figures: number; readonly records: number }> => ({
  figures: (
    await caller.get('/api/tables/deals/aggregate', {
      params: { view, aggregate: aggregateParam },
    })
  ).status(),
  records: (await caller.get(`/api/tables/deals/views/${view}/records`)).status(),
})

test.describe('US-RECORDS-API-FILTERING-SORTING-AGGREGATE-READ: Aggregate read', () => {
  test(
    'API-TABLES-RECORDS-AGGREGATE-001: answers the count, sum, average, minimum and maximum over every matching record, with no records in the response',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: a sales team's 250 deals worth 1,000 to 10,000 each
      await startServerWithSchema(salesApp)
      await createAuthenticatedUser()
      await seedDeals(executeQuery)

      // WHEN: a dashboard asks for the pipeline's figures in one aggregate read
      const response = await aggregate(request, {
        aggregate: 'value:count,value:sum,value:avg,value:min,value:max',
      })

      // THEN: every figure covers all 250 deals — not the first 100, which
      // would count 100 and sum 550,000
      expect(response.status()).toBe(200)
      const body: AggregateBody = await response.json()
      expect(Number(body.aggregations?.count)).toBe(DEAL_COUNT)
      expect(Number(body.aggregations?.sum)).toBe(sumOf(DEALS))
      expect(Number(body.aggregations?.avg)).toBe(sumOf(DEALS) / DEAL_COUNT)
      expect(Number(body.aggregations?.min)).toBe(1000)
      expect(Number(body.aggregations?.max)).toBe(10_000)

      // AND: the read returns figures, never rows
      expect(body.records).toBeUndefined()
      expect(body.groups).toBeUndefined()

      // AND: with no aggregate named, the read answers the count alone
      const bare = await aggregate(request, {})
      expect(bare.status()).toBe(200)
      const bareBody: AggregateBody = await bare.json()
      expect(Number(bareBody.aggregations?.count)).toBe(DEAL_COUNT)
      expect(bareBody.aggregations?.sum).toBeUndefined()
    }
  )

  test(
    'API-TABLES-RECORDS-AGGREGATE-002: groups every matching record by a field and answers each group its own count and totals',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the 250 deals, of which only the last 50 came from partner
      // referrals
      await startServerWithSchema(salesApp)
      await createAuthenticatedUser()
      await seedDeals(executeQuery)

      // WHEN: a "value by source" chart asks for one sum per source
      const response = await aggregate(request, { groupBy: 'source', aggregate: 'value:sum' })

      // THEN: one group per source, each counted and summed over every deal —
      // the partner-referral group included, which no first page contains
      expect(response.status()).toBe(200)
      const body: AggregateBody = await response.json()
      const bySource = (source: string): readonly Deal[] => DEALS.filter((d) => d.source === source)
      expect(countsByGroup(body)).toEqual({
        Outbound: bySource('Outbound').length,
        Inbound: bySource('Inbound').length,
        'Partner referral': bySource('Partner referral').length,
      })
      expect(sumsByGroup(body)).toEqual({
        Outbound: sumOf(bySource('Outbound')),
        Inbound: sumOf(bySource('Inbound')),
        'Partner referral': sumOf(bySource('Partner referral')),
      })

      // AND: the whole-read figures still come back beside the groups
      expect(Number(body.aggregations?.sum)).toBe(sumOf(DEALS))
      expect(body.records).toBeUndefined()
    }
  )

  test(
    'API-TABLES-RECORDS-AGGREGATE-003: buckets a date field by calendar interval, naming each group by its first day',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: deals closed in January (100), February (100) and March (50)
      await startServerWithSchema(salesApp)
      await createAuthenticatedUser()
      await seedDeals(executeQuery)

      // WHEN: a "deals closed per month" chart asks for a monthly count
      const response = await aggregate(request, { groupBy: 'closed_at', interval: 'month' })

      // THEN: one group per month, named by the month's first day
      expect(response.status()).toBe(200)
      expect(countsByGroup(await response.json())).toEqual({
        '2026-01-01': 100,
        '2026-02-01': 100,
        '2026-03-01': 50,
      })

      // AND: a quarterly bucket folds the three months into one
      const quarterly = await aggregate(request, { groupBy: 'closed_at', interval: 'quarter' })
      expect(quarterly.status()).toBe(200)
      expect(countsByGroup(await quarterly.json())).toEqual({ '2026-01-01': DEAL_COUNT })
    }
  )

  test(
    'API-TABLES-RECORDS-AGGREGATE-004: applies the filter grammar of the list endpoint before aggregating',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the 250 deals, a quarter of them won
      await startServerWithSchema(salesApp)
      await createAuthenticatedUser()
      await seedDeals(executeQuery)
      const won = DEALS.filter((d) => d.stage === 'won')

      // WHEN: a "won revenue" KPI asks for the sum of won deals only
      const response = await aggregate(request, {
        filter: JSON.stringify({ and: [{ field: 'stage', operator: 'equals', value: 'won' }] }),
        aggregate: 'value:count,value:sum',
      })

      // THEN: the figures cover the won deals and nothing else
      expect(response.status()).toBe(200)
      const body: AggregateBody = await response.json()
      expect(Number(body.aggregations?.count)).toBe(won.length)
      expect(Number(body.aggregations?.sum)).toBe(sumOf(won))

      // AND (control): the same read without the filter covers every deal, so
      // the narrower answer above is the filter at work
      const unfiltered = await aggregate(request, { aggregate: 'value:count,value:sum' })
      expect(Number(((await unfiltered.json()) as AggregateBody).aggregations?.count)).toBe(
        DEAL_COUNT
      )
    }
  )

  test(
    'API-TABLES-RECORDS-AGGREGATE-005: refuses with 404 an aggregate, a grouping or a filter on a field the caller may not read, exactly as the list endpoint does',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedMember }) => {
      // GIVEN: the deals table, whose commission column only admins may read,
      // and a sales rep signed in as a member
      await startServerWithSchema(salesApp)
      await createAuthenticatedMember({ email: 'rep@example.com' })
      await seedDeals(executeQuery)

      // WHEN: the rep sums the commission column
      const summed = await aggregate(request, { aggregate: 'commission:sum' })
      // THEN: it is refused as if it did not exist — a sum, a minimum or a
      // maximum would print its values
      expect(summed.status()).toBe(404)
      expect((await summed.json()).code).toBe('NOT_FOUND')

      // AND: grouping by it is refused — each group name IS a hidden value
      const grouped = await aggregate(request, { groupBy: 'commission' })
      expect(grouped.status()).toBe(404)

      // AND: filtering on it is refused — a count per guess is an oracle
      const filtered = await aggregate(request, {
        filter: JSON.stringify({
          and: [{ field: 'commission', operator: 'greaterThan', value: 500 }],
        }),
      })
      expect(filtered.status()).toBe(404)

      // AND (control): the same member may aggregate a field they can read, so
      // the refusals above are the field rule and not a closed route
      const allowed = await aggregate(request, { aggregate: 'value:sum' })
      expect(allowed.status()).toBe(200)
      expect(Number(((await allowed.json()) as AggregateBody).aggregations?.sum)).toBe(sumOf(DEALS))
    }
  )

  test(
    'API-TABLES-RECORDS-AGGREGATE-006: refuses with 400 a grouping that would produce more than 500 groups, rather than answering part of it',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: 501 deals, each with a name of its own
      await startServerWithSchema(salesApp)
      await createAuthenticatedUser()
      await seedDeals(
        executeQuery,
        Array.from({ length: 501 }, (_, n) => dealAt(n))
      )

      // WHEN: a chart groups by deal name — 501 categories
      const tooWide = await aggregate(request, { groupBy: 'name' })

      // THEN: the read is refused, not answered with 500 of the 501 groups
      expect(tooWide.status()).toBe(400)

      // AND (control): grouping the same deals by stage — four groups — is
      // answered in full, so the refusal is the width and not the field
      const narrow = await aggregate(request, { groupBy: 'stage' })
      expect(narrow.status()).toBe(200)
      const counts = countsByGroup(await narrow.json())
      expect(Object.values(counts).reduce((sum, c) => sum + c, 0)).toBe(501)
    }
  )

  eachDialect('Aggregate read cost', (dialect) => {
    test(
      'API-TABLES-RECORDS-AGGREGATE-007: a grouped aggregate read over 2,500 deals costs the statements and rows one over 250 costs, read right after a write and asked again',
      { tag: ['@spec', '@domain:records-api'] },
      async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
        // GIVEN: the 250 deals, on the engine under test, served by a process
        // that reports per-request query and row counts
        await startServerWithSchema(salesApp, {
          databaseEngine: dialect,
          env: { SOVRIUM_DB_QUERY_HEADER: 'on' },
        })
        await createAuthenticatedUser()
        await seedDeals(executeQuery)

        // The caller's first request resolves her in full once (ADR-070): warm
        // against warm, so that cost never enters a comparison
        expect((await aggregate(request, VALUE_BY_SOURCE)).status()).toBe(200)

        // WHEN: the chart reads its figures over 250 deals right after a write,
        // then again with nothing written; then the same over ten times as many
        const small = await liveThenAgain(request, executeQuery)
        expect(Number(small.body.aggregations?.sum)).toBe(sumOf(DEALS))

        await seedDeals(
          executeQuery,
          Array.from({ length: 2250 }, (_, n) => dealAt(n % 200))
        )
        const large = await liveThenAgain(request, executeQuery)
        expect(Number(large.body.aggregations?.count)).toBe(2500)

        // THEN: read live, the larger table costs the same statements and the
        // same rows — three group rows and one total, never the deals themselves
        expect(large.live.queries, 'live against live').toBe(small.live.queries)
        expect(
          large.live.rows,
          'a difference means the read brought the deals out of the database to aggregate them'
        ).toBe(small.live.rows)
        // AND: asked again, it costs what the smaller table's repeat costs
        expect(large.again.queries, 'asked again against asked again').toBe(small.again.queries)
        expect(large.again.rows, 'asked again against asked again').toBe(small.again.rows)
      }
    )
  })

  // A KPI or a chart bound to a search box forwards the box's term as `q`, the
  // parameter the list endpoint searches with — so the figure must narrow by
  // the same search, or the tile keeps reporting the whole table while the
  // grid beside it shows the matches.
  test(
    'API-TABLES-RECORDS-AGGREGATE-008: narrows the figures by a q search term exactly as the list endpoint narrows its rows, combined with the filter',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the 250 deals, 50 of which came from a partner referral
      await startServerWithSchema(salesApp)
      await createAuthenticatedUser()
      await seedDeals(executeQuery)
      const partner = DEALS.filter((d) => d.source === 'Partner referral')
      const partnerWon = partner.filter((d) => d.stage === 'won')

      // WHEN: a revenue tile bound to the pipeline's search box reads its
      // figure while the box holds "Partner"
      const searched = await aggregate(request, { q: 'Partner', aggregate: 'value:sum' })

      // THEN: the figure covers the partner-referral deals and nothing else
      expect(searched.status()).toBe(200)
      const body: AggregateBody = await searched.json()
      expect(Number(body.aggregations?.count)).toBe(partner.length)
      expect(Number(body.aggregations?.sum)).toBe(sumOf(partner))

      // AND: the list endpoint, given the same term, matches the same deals —
      // one search, one answer, whichever read asks
      const listed = await request.get('/api/tables/deals/records', {
        params: { q: 'Partner', limit: '1' },
      })
      expect(listed.status()).toBe(200)
      expect((await listed.json()).pagination.total).toBe(partner.length)

      // AND: the term and a filter narrow together, as they do on the list
      const searchedAndFiltered = await aggregate(request, {
        q: 'Partner',
        filter: JSON.stringify({ and: [{ field: 'stage', operator: 'equals', value: 'won' }] }),
        aggregate: 'value:sum',
      })
      expect(Number(((await searchedAndFiltered.json()) as AggregateBody).aggregations?.sum)).toBe(
        sumOf(partnerWon)
      )

      // AND (control): a blank term searches nothing and the figure covers
      // every deal, so the narrower answers above are the search at work
      const blank = await aggregate(request, { q: '   ', aggregate: 'value:sum' })
      expect(Number(((await blank.json()) as AggregateBody).aggregations?.count)).toBe(DEAL_COUNT)
    }
  )

  // ── The distribution of a field: bins, distinct and empty counts ─────────
  //
  // Seven expenses chosen so every figure below is checkable by hand: a
  // refund below zero, a value exactly on a range boundary (50), two values
  // in one range at the top, one expense with no amount, and coupons left
  // empty two ways (NULL and an empty text). `rate` holds 0.1 and 0.3, whose
  // quotients by 0.1 are 1 and 2.9999999999999996 in floating point.

  test(
    'API-TABLES-RECORDS-AGGREGATE-009: on both database engines, binWidth groups a number field into ranges aligned on multiples of the width, answers every range from the smallest to the largest value with empty ones at 0, names each by its lower bound, and keeps records without a value apart',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: the seven expenses, one of them with no amount
        await startServerWithSchema(expensesApp, { databaseEngine: dialect })
        await createAuthenticatedUser({ email: `bins-009-${dialect}@example.com` })
        await executeQuery(EXPENSE_ROWS)

        // WHEN: a column-statistics panel asks for the amounts in ranges of 50
        const response = await expensesAggregate(request, { groupBy: 'amount', binWidth: '50' })

        // THEN: one group per range from the refund's (-50) to the largest
        // amount's (150), in ascending order; 50 opens its own range rather
        // than closing the first, and the empty range 100–150 is answered at 0
        expect(response.status(), dialect).toBe(200)
        const body: AggregateBody & { readonly bins?: unknown } = await response.json()
        expect(namesAndCountsOf(body), dialect).toEqual([
          ['-50', 1],
          ['0', 2],
          ['50', 1],
          ['100', 0],
          ['150', 2],
          [null, 1],
        ])

        // AND: the answer says how it cut the field
        expect(body.bins, dialect).toEqual({ start: -50, width: 50, count: 5 })

        // AND: a decimal width names each range by its rounded lower bound,
        // 0.3 landing in its own range and not in 0.2's
        const rates = await expensesAggregate(request, { groupBy: 'rate', binWidth: '0.1' })
        expect(rates.status(), dialect).toBe(200)
        expect(namesAndCountsOf(await rates.json()), dialect).toEqual([
          ['0.1', 1],
          ['0.2', 0],
          ['0.3', 1],
          [null, 5],
        ])
      }
    }
  )

  test(
    'API-TABLES-RECORDS-AGGREGATE-010: on both database engines, binCount cuts the span from the smallest to the largest value into that many equal ranges, the largest value in the last one, and answers the cut as bins',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: the seven expenses, spanning -20 to 180
        await startServerWithSchema(expensesApp, { databaseEngine: dialect })
        await createAuthenticatedUser({ email: `bins-010-${dialect}@example.com` })
        await executeQuery(EXPENSE_ROWS)

        // WHEN: the panel asks for four equal ranges, with the average amount of each
        const response = await expensesAggregate(request, {
          groupBy: 'amount',
          binCount: '4',
          aggregate: 'amount:avg',
        })

        // THEN: four ranges of 50 from -20: the refund and 12; 49.99 and 50;
        // nothing; 175 and 180, the largest amount closing the last range
        expect(response.status(), dialect).toBe(200)
        const body: AggregateBody & { readonly bins?: unknown } = await response.json()
        expect(namesAndCountsOf(body), dialect).toEqual([
          ['-20', 2],
          ['30', 2],
          ['80', 0],
          ['130', 2],
          [null, 1],
        ])
        expect(body.bins, dialect).toEqual({ start: -20, width: 50, count: 4 })

        // AND: each range carries its own figures, none over the empty one
        expect(Number(body.groups?.[3]?.aggregations?.avg), dialect).toBeCloseTo(177.5, 6)
        expect(body.groups?.[2]?.aggregations?.avg, dialect).toBeNull()

        // AND: over no amount at all there is no range to answer
        const none = await expensesAggregate(request, {
          groupBy: 'amount',
          binCount: '4',
          filter: JSON.stringify({
            and: [{ field: 'customer', operator: 'equals', value: 'Zoe' }],
          }),
        })
        expect(none.status(), dialect).toBe(200)
        const noneBody: AggregateBody & { readonly bins?: unknown } = await none.json()
        expect(noneBody.groups ?? [], dialect).toEqual([])
        expect(noneBody.bins, dialect).toEqual({ start: null, width: null, count: 0 })
      }
    }
  )

  test(
    'API-TABLES-RECORDS-AGGREGATE-011: on both database engines, countDistinct answers the number of different non-empty values of a field and countEmpty the number of records leaving it empty, over the whole read and per group',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
      for (const dialect of ['sqlite', 'postgres'] as const) {
        // GIVEN: seven expenses from four customers, three of them without a
        // coupon (two NULL, one empty text)
        await startServerWithSchema(expensesApp, { databaseEngine: dialect })
        await createAuthenticatedUser({ email: `counts-011-${dialect}@example.com` })
        await executeQuery(EXPENSE_ROWS)

        // WHEN: the panel asks how many customers and how many coupons are missing
        const response = await expensesAggregate(request, {
          aggregate: 'customer:countDistinct,coupon:countEmpty,coupon:countDistinct',
        })

        // THEN: four customers, three expenses without a coupon, and three
        // different coupons (SPRING twice, AUTUMN, REFUND; the empty text is
        // not a value)
        expect(response.status(), dialect).toBe(200)
        const body: AggregateBody = await response.json()
        const distinct = body.aggregations?.countDistinct as Readonly<Record<string, number>>
        const empty = body.aggregations?.countEmpty
        expect(distinct?.customer, dialect).toBe(4)
        expect(distinct?.coupon, dialect).toBe(3)
        expect(Number(empty), dialect).toBe(3)

        // AND: the empty count agrees with a list filtered by isEmpty
        const listed = await request.get('/api/tables/expenses/records', {
          params: {
            filter: JSON.stringify({ and: [{ field: 'coupon', operator: 'isEmpty' }] }),
          },
        })
        expect(listed.status(), dialect).toBe(200)
        expect(((await listed.json()) as { records: unknown[] }).records, dialect).toHaveLength(3)

        // AND: per category, each group counts its own customers and blanks
        const grouped = await expensesAggregate(request, {
          groupBy: 'category',
          aggregate: 'customer:countDistinct,coupon:countEmpty',
        })
        expect(grouped.status(), dialect).toBe(200)
        const groups = ((await grouped.json()) as AggregateBody).groups ?? []
        const figures = Object.fromEntries(
          groups.map((g) => [
            g.name ?? '',
            [Number(g.aggregations?.countDistinct), Number(g.aggregations?.countEmpty)],
          ])
        )
        expect(figures, dialect).toEqual({ travel: [1, 1], meals: [2, 1], office: [2, 1] })

        // AND: over no record both counts are 0, never null
        const none = await expensesAggregate(request, {
          aggregate: 'customer:countDistinct,coupon:countEmpty',
          filter: JSON.stringify({
            and: [{ field: 'customer', operator: 'equals', value: 'Zoe' }],
          }),
        })
        expect(none.status(), dialect).toBe(200)
        const noneBody: AggregateBody = await none.json()
        expect(noneBody.aggregations?.countDistinct, dialect).toBe(0)
        expect(noneBody.aggregations?.countEmpty, dialect).toBe(0)
      }
    }
  )

  test(
    'API-TABLES-RECORDS-AGGREGATE-012: refuses with 400 bins on a field holding no number, both bin parameters at once, bins beside interval, more than 100 bins by count, bins making more than 500 groups, and a distinct or empty count without a field',
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedUser }) => {
      // GIVEN: the seven expenses, spanning -20 to 180
      await startServerWithSchema(expensesApp)
      await createAuthenticatedUser()
      await executeQuery(EXPENSE_ROWS)

      // WHEN: a client sends each malformed question below
      const refusals: readonly [Record<string, string>, RegExp][] = [
        [{ groupBy: 'customer', binWidth: '10' }, /customer/],
        [
          { groupBy: 'amount', binWidth: '50', binCount: '4' },
          /binWidth[\s\S]*binCount|binCount[\s\S]*binWidth/,
        ],
        [
          { groupBy: 'amount', binWidth: '50', interval: 'day' },
          /binWidth[\s\S]*interval|interval[\s\S]*binWidth/,
        ],
        [{ groupBy: 'amount', binCount: '101' }, /100/],
        [{ groupBy: 'amount', binWidth: '0' }, /binWidth/],
        // 200 ÷ 0.1 is 2,001 ranges, four times what one read may answer
        [{ groupBy: 'amount', binWidth: '0.1' }, /500/],
        [{ aggregate: ':countDistinct' }, /countDistinct/],
        [{ aggregate: '{"countEmpty":[]}' }, /countEmpty/],
      ]
      for (const [params, reason] of refusals) {
        const response = await expensesAggregate(request, params)
        // THEN: it is refused with a 400 naming what is wrong
        expect(response.status(), JSON.stringify(params)).toBe(400)
        expect(await response.text(), JSON.stringify(params)).toMatch(reason)
      }

      // AND (control): the same read with a width leaving 201 ranges is answered
      const answered = await expensesAggregate(request, { groupBy: 'amount', binWidth: '1' })
      expect(answered.status()).toBe(200)
      expect(((await answered.json()) as { bins?: { count: number } }).bins?.count).toBe(201)
    }
  )

  test(
    'API-TABLES-RECORDS-AGGREGATE-013: refuses with 404 bins, a distinct count or an empty count on a field the caller may not read, while a caller who may read it gets the figures',
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
    }) => {
      // GIVEN: the deals table, whose commission column only admins may read,
      // and a sales rep signed in as a member
      await startServerWithSchema(salesApp)
      await createAuthenticatedMember({ email: 'rep-013@example.com' })
      await seedDeals(executeQuery)

      // WHEN: the rep asks for the commissions in ranges, then counts them
      const binned = await aggregate(request, { groupBy: 'commission', binWidth: '100' })
      const counted = await aggregate(request, { aggregate: 'commission:countDistinct' })
      const blanks = await aggregate(request, { aggregate: 'commission:countEmpty' })

      // THEN: each is refused as if the field did not exist — a range or a
      // count of different values would print what the rule hides
      expect(binned.status()).toBe(404)
      expect(counted.status()).toBe(404)
      expect(blanks.status()).toBe(404)

      // AND (control): the same rep bins and counts a field she may read
      const value = await aggregate(request, {
        groupBy: 'value',
        binWidth: '5000',
        aggregate: 'stage:countDistinct',
      })
      expect(value.status()).toBe(200)
      expect(((await value.json()) as AggregateBody).aggregations?.countDistinct).toBe(4)

      // AND: an admin, who may read the commission, gets its ranges: 100 to
      // 1,000 in steps of 100, 25 deals each
      await createAuthenticatedAdmin({ email: 'admin-013@example.com' })
      const allowed = await aggregate(request, { groupBy: 'commission', binWidth: '100' })
      expect(allowed.status()).toBe(200)
      const groups = ((await allowed.json()) as AggregateBody).groups ?? []
      expect(groups.map((g) => g.name)).toEqual([
        '100',
        '200',
        '300',
        '400',
        '500',
        '600',
        '700',
        '800',
        '900',
        '1000',
      ])
      expect(groups.every((g) => g.count === 25)).toBe(true)
    }
  )

  test(
    'API-TABLES-RECORDS-AGGREGATE-REGRESSION: a dashboard reads true figures over a whole table, grouped, bucketed, filtered and permission-checked',
    { tag: ['@regression', '@domain:records-api'] },
    async ({
      page,
      playwright,
      startServerWithSchema,
      request,
      executeQuery,
      signUp,
      signIn,
      createAuthenticatedMember,
      createAuthenticatedAdmin,
      createAuthenticatedUser,
    }) => {
      await startServerWithSchema(salesApp, { env: { SOVRIUM_DB_QUERY_HEADER: 'on' } })
      await seedDeals(executeQuery)
      await signUp({ email: 'manager@example.com', password: 'Pipeline2026!', name: 'Inès Morel' })
      await signIn({ email: 'manager@example.com', password: 'Pipeline2026!' })

      await test.step('API-TABLES-RECORDS-AGGREGATE-001: figures over every record, no rows', async () => {
        const body: AggregateBody = await (
          await aggregate(request, {
            aggregate: 'value:count,value:sum,value:avg,value:min,value:max',
          })
        ).json()
        expect(Number(body.aggregations?.count)).toBe(DEAL_COUNT)
        expect(Number(body.aggregations?.sum)).toBe(sumOf(DEALS))
        expect(body.records).toBeUndefined()
      })

      await test.step('API-TABLES-RECORDS-AGGREGATE-002: one group per value with its own totals', async () => {
        const body: AggregateBody = await (
          await aggregate(request, { groupBy: 'source', aggregate: 'value:sum' })
        ).json()
        expect(countsByGroup(body)['Partner referral']).toBe(50)
        expect(sumsByGroup(body)['Partner referral']).toBe(
          sumOf(DEALS.filter((d) => d.source === 'Partner referral'))
        )
      })

      await test.step('API-TABLES-RECORDS-AGGREGATE-003: calendar buckets named by their first day', async () => {
        const body: AggregateBody = await (
          await aggregate(request, { groupBy: 'closed_at', interval: 'month' })
        ).json()
        expect(countsByGroup(body)).toEqual({
          '2026-01-01': 100,
          '2026-02-01': 100,
          '2026-03-01': 50,
        })
      })

      await test.step('API-TABLES-RECORDS-AGGREGATE-004: the list filter grammar narrows the figures', async () => {
        const won = DEALS.filter((d) => d.stage === 'won')
        const body: AggregateBody = await (
          await aggregate(request, {
            filter: JSON.stringify({ and: [{ field: 'stage', operator: 'equals', value: 'won' }] }),
            aggregate: 'value:sum',
          })
        ).json()
        expect(Number(body.aggregations?.sum)).toBe(sumOf(won))
      })

      await test.step('API-TABLES-RECORDS-AGGREGATE-008: a q search term narrows the figures as it narrows the list', async () => {
        const partner = DEALS.filter((d) => d.source === 'Partner referral')
        const body: AggregateBody = await (
          await aggregate(request, { q: 'Partner', aggregate: 'value:sum' })
        ).json()
        expect(Number(body.aggregations?.count)).toBe(partner.length)
        expect(Number(body.aggregations?.sum)).toBe(sumOf(partner))
        const listed = await request.get('/api/tables/deals/records', {
          params: { q: 'Partner', limit: '1' },
        })
        expect((await listed.json()).pagination.total).toBe(partner.length)
      })

      await test.step('API-TABLES-RECORDS-AGGREGATE-013: bins and value counts on a hidden field are a 404 for a member', async () => {
        await createAuthenticatedMember({ email: 'rep-013@example.com' })
        expect(
          (await aggregate(request, { groupBy: 'commission', binWidth: '100' })).status()
        ).toBe(404)
        expect((await aggregate(request, { aggregate: 'commission:countDistinct' })).status()).toBe(
          404
        )
        expect((await aggregate(request, { aggregate: 'commission:countEmpty' })).status()).toBe(
          404
        )
        const value = await aggregate(request, {
          groupBy: 'value',
          binWidth: '5000',
          aggregate: 'stage:countDistinct',
        })
        expect(((await value.json()) as AggregateBody).aggregations?.countDistinct).toBe(4)
        await createAuthenticatedAdmin({ email: 'admin-013@example.com' })
        const allowed = await aggregate(request, { groupBy: 'commission', binWidth: '100' })
        const groups = ((await allowed.json()) as AggregateBody).groups ?? []
        expect(groups.map((g) => g.name)).toEqual(
          Array.from({ length: 10 }, (_, n) => String((n + 1) * 100))
        )
        expect(groups.every((g) => g.count === 25)).toBe(true)
      })

      await test.step('API-TABLES-RECORDS-AGGREGATE-006: more than 500 groups is refused, not cut short', async () => {
        await seedDeals(
          executeQuery,
          Array.from({ length: 251 }, (_, n) => ({ ...dealAt(n), name: `Late deal ${n + 1}` }))
        )
        expect((await aggregate(request, { groupBy: 'name' })).status()).toBe(400)
      })

      await test.step('API-TABLES-RECORDS-AGGREGATE-005: a hidden field is a 404 for a member', async () => {
        await createAuthenticatedMember({ email: 'rep@example.com' })
        expect((await aggregate(request, { aggregate: 'commission:sum' })).status()).toBe(404)
        expect((await aggregate(request, { groupBy: 'commission' })).status()).toBe(404)
        expect((await aggregate(request, { aggregate: 'value:sum' })).status()).toBe(200)
      })

      await test.step('API-TABLES-RECORDS-AGGREGATE-007: a tenfold table costs the same, live and asked again', async () => {
        expect((await aggregate(request, VALUE_BY_SOURCE)).status()).toBe(200)
        const before = await liveThenAgain(request, executeQuery)
        await seedDeals(
          executeQuery,
          Array.from({ length: 4509 }, (_, n) => dealAt(n % 200))
        )
        const after = await liveThenAgain(request, executeQuery)
        expect(Number(after.body.aggregations?.count)).toBe(5010)
        expect(after.live.queries).toBe(before.live.queries)
        expect(after.live.rows).toBe(before.live.rows)
        expect(after.again.queries).toBe(before.again.queries)
        expect(after.again.rows).toBe(before.again.rows)
      })

      // The distribution criteria read seven expenses: one reboot serves all four.
      await startServerWithSchema(expensesApp, { freshDatabase: true })
      await createAuthenticatedUser({ email: 'bookkeeper@example.com' })
      await executeQuery(EXPENSE_ROWS)

      await test.step('API-TABLES-RECORDS-AGGREGATE-009: binWidth answers every range, empty ones at 0', async () => {
        const body: AggregateBody & { readonly bins?: unknown } = await (
          await expensesAggregate(request, { groupBy: 'amount', binWidth: '50' })
        ).json()
        expect(namesAndCountsOf(body)).toEqual([
          ['-50', 1],
          ['0', 2],
          ['50', 1],
          ['100', 0],
          ['150', 2],
          [null, 1],
        ])
        expect(body.bins).toEqual({ start: -50, width: 50, count: 5 })
        const rates = await expensesAggregate(request, { groupBy: 'rate', binWidth: '0.1' })
        expect(namesAndCountsOf(await rates.json())).toEqual([
          ['0.1', 1],
          ['0.2', 0],
          ['0.3', 1],
          [null, 5],
        ])
      })

      await test.step('API-TABLES-RECORDS-AGGREGATE-010: binCount cuts the span into equal ranges', async () => {
        const body: AggregateBody & { readonly bins?: unknown } = await (
          await expensesAggregate(request, {
            groupBy: 'amount',
            binCount: '4',
            aggregate: 'amount:avg',
          })
        ).json()
        expect(namesAndCountsOf(body)).toEqual([
          ['-20', 2],
          ['30', 2],
          ['80', 0],
          ['130', 2],
          [null, 1],
        ])
        expect(body.bins).toEqual({ start: -20, width: 50, count: 4 })
        expect(Number(body.groups?.[3]?.aggregations?.avg)).toBeCloseTo(177.5, 6)
        expect(body.groups?.[2]?.aggregations?.avg).toBeNull()
      })

      await test.step('API-TABLES-RECORDS-AGGREGATE-011: countDistinct and countEmpty, whole and per group', async () => {
        const body: AggregateBody = await (
          await expensesAggregate(request, {
            aggregate: 'customer:countDistinct,coupon:countEmpty,coupon:countDistinct',
          })
        ).json()
        expect(body.aggregations?.countDistinct).toEqual({ customer: 4, coupon: 3 })
        expect(Number(body.aggregations?.countEmpty)).toBe(3)
        const grouped: AggregateBody = await (
          await expensesAggregate(request, {
            groupBy: 'category',
            aggregate: 'customer:countDistinct,coupon:countEmpty',
          })
        ).json()
        const figures = Object.fromEntries(
          (grouped.groups ?? []).map((g) => [
            g.name ?? '',
            [Number(g.aggregations?.countDistinct), Number(g.aggregations?.countEmpty)],
          ])
        )
        expect(figures).toEqual({ travel: [1, 1], meals: [2, 1], office: [2, 1] })
      })

      await test.step('API-TABLES-RECORDS-AGGREGATE-012: malformed bins and fieldless counts are a 400', async () => {
        const malformed: readonly Record<string, string>[] = [
          { groupBy: 'customer', binWidth: '10' },
          { groupBy: 'amount', binWidth: '50', binCount: '4' },
          { groupBy: 'amount', binWidth: '50', interval: 'day' },
          { groupBy: 'amount', binCount: '101' },
          { groupBy: 'amount', binWidth: '0.1' },
          { aggregate: ':countDistinct' },
        ]
        for (const params of malformed) {
          expect((await expensesAggregate(request, params)).status(), JSON.stringify(params)).toBe(
            400
          )
        }
        const answered = await expensesAggregate(request, { groupBy: 'amount', binWidth: '1' })
        expect(((await answered.json()) as { bins?: { count: number } }).bins?.count).toBe(201)
      })

      // The view criteria read the deals through a public view and a view kept to admins.
      await startServerWithSchema(salesWithViewsApp, { freshDatabase: true })
      await seedDeals(executeQuery)

      await test.step('API-TABLES-RECORDS-AGGREGATE-020: a view answers its figures to exactly the callers its records answer', async () => {
        await page.goto('/')
        const visitor = await playwright.request.newContext({ baseURL: new URL(page.url()).origin })
        try {
          const figures = await visitor.get('/api/tables/deals/aggregate', {
            params: { view: 'won', aggregate: 'value:sum' },
          })
          expect(figures.status()).toBe(200)
          expect(Number(((await figures.json()) as AggregateBody).aggregations?.sum)).toBe(
            sumOf(WON)
          )
          const hidden = await visitor.get('/api/tables/deals/aggregate', {
            params: { view: 'won', aggregate: 'commission:sum' },
          })
          expect(hidden.status()).toBe(404)
          for (const view of ['large', 'forecast']) {
            const answers = await viewAnswers(visitor, view, 'value:sum')
            expect(answers.figures).toBe(answers.records)
            expect(answers.figures).not.toBe(200)
          }
        } finally {
          await visitor.dispose()
        }
        await createAuthenticatedMember()
        expect(await viewAnswers(request, 'won', 'value:sum')).toEqual({
          figures: 200,
          records: 200,
        })
        for (const view of ['large', 'forecast']) {
          expect(await viewAnswers(request, view, 'value:sum')).toEqual({
            figures: 404,
            records: 404,
          })
        }
      })

      await test.step('API-TABLES-RECORDS-AGGREGATE-019: the figures over a view cover its records only, a filter narrowing it', async () => {
        await createAuthenticatedAdmin()
        const body: AggregateBody = await (
          await aggregate(request, { view: 'won', aggregate: 'value:count,value:sum' })
        ).json()
        expect(Number(body.aggregations?.count)).toBe(WON.length)
        expect(Number(body.aggregations?.sum)).toBe(sumOf(WON))
        const outbound: AggregateBody = await (
          await aggregate(request, {
            view: 'won',
            aggregate: 'value:count',
            filter: JSON.stringify({
              and: [{ field: 'source', operator: 'equals', value: 'Outbound' }],
            }),
          })
        ).json()
        expect(Number(outbound.aggregations?.count)).toBe(
          WON.filter((d) => d.source === 'Outbound').length
        )
      })
    }
  )

  test(
    "API-TABLES-RECORDS-AGGREGATE-019: with a view named, answers the figures over the view's records only, its filters applied before the filter sent beside it",
    { tag: ['@spec', '@domain:records-api'] },
    async ({ startServerWithSchema, request, executeQuery, createAuthenticatedAdmin }) => {
      // GIVEN: the 250 deals, a view of the won ones, and an admin signed in
      await startServerWithSchema(salesWithViewsApp)
      await createAuthenticatedAdmin()
      await seedDeals(executeQuery)

      // WHEN: a "won revenue" KPI asks for the figures over the won view
      const response = await aggregate(request, { view: 'won', aggregate: 'value:count,value:sum' })

      // THEN: the count and the sum cover the won deals only, all of them
      expect(response.status()).toBe(200)
      const body: AggregateBody = await response.json()
      expect(Number(body.aggregations?.count)).toBe(WON.length)
      expect(Number(body.aggregations?.sum)).toBe(sumOf(WON))

      // AND: a filter sent beside the view narrows the view, never replaces it
      const outbound = await aggregate(request, {
        view: 'won',
        aggregate: 'value:count',
        filter: JSON.stringify({
          and: [{ field: 'source', operator: 'equals', value: 'Outbound' }],
        }),
      })
      const wonOutbound = WON.filter((d) => d.source === 'Outbound')
      expect(Number(((await outbound.json()) as AggregateBody).aggregations?.count)).toBe(
        wonOutbound.length
      )

      // AND (control): without the view, the same read counts every deal
      const whole: AggregateBody = await (
        await aggregate(request, { aggregate: 'value:count' })
      ).json()
      expect(Number(whole.aggregations?.count)).toBe(DEAL_COUNT)
    }
  )

  test(
    "API-TABLES-RECORDS-AGGREGATE-020: with a view named, answers every caller the status the view's records answer: a visitor the public view's figures over its own fields only, and a member a view kept to admins or one that does not exist as the records do",
    { tag: ['@spec', '@domain:records-api'] },
    async ({
      page,
      playwright,
      startServerWithSchema,
      request,
      executeQuery,
      createAuthenticatedMember,
    }) => {
      // GIVEN: the 250 deals, a public view of the won ones, and a view of the
      // large deals kept to admins
      await startServerWithSchema(salesWithViewsApp)
      await seedDeals(executeQuery)
      await page.goto('/')
      const visitor = await playwright.request.newContext({ baseURL: new URL(page.url()).origin })

      try {
        // WHEN: a visitor with no account asks for the won view's figures
        const visitorFigures = await visitor.get('/api/tables/deals/aggregate', {
          params: { view: 'won', aggregate: 'value:sum' },
        })

        // THEN: she gets them, over the won deals only
        expect(visitorFigures.status()).toBe(200)
        expect(Number(((await visitorFigures.json()) as AggregateBody).aggregations?.sum)).toBe(
          sumOf(WON)
        )

        // AND: a field the public view does not show is refused her, as the
        // whole table is, while the view's records stay open to her
        expect(
          (
            await visitor.get('/api/tables/deals/aggregate', {
              params: { view: 'won', aggregate: 'commission:sum' },
            })
          ).status()
        ).toBe(404)
        expect(await viewAnswers(visitor, 'won', 'value:sum')).toEqual({
          figures: 200,
          records: 200,
        })

        // AND: the view kept to admins and a view that does not exist answer
        // her figures as they answer her records
        for (const view of ['large', 'forecast']) {
          const answers = await viewAnswers(visitor, view, 'value:sum')
          expect(answers.figures, `visitor, view ${view}`).toBe(answers.records)
          expect(answers.figures).not.toBe(200)
        }
      } finally {
        await visitor.dispose()
      }

      // WHEN: a member, who reads the table, asks the same of each view
      await createAuthenticatedMember()

      // THEN: the won view answers both reads, and the admins' view and the
      // missing one refuse both alike, with the 404 the records answer
      expect(await viewAnswers(request, 'won', 'value:sum')).toEqual({ figures: 200, records: 200 })
      for (const view of ['large', 'forecast']) {
        expect(await viewAnswers(request, view, 'value:sum'), `member, view ${view}`).toEqual({
          figures: 404,
          records: 404,
        })
      }
    }
  )
})
