/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database as BunSqlite } from 'bun:sqlite'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { SQLiteDialect } from 'drizzle-orm/sqlite-core'
import { Effect, Layer } from 'effect'
import {
  ReadModelQueryRepository,
  type ReadModelQueryPlan,
} from '@/application/ports/repositories/tables/read-model-query-repository'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { Database, dialectOf } from '@/infrastructure/database/drizzle/layer'
import { readModelRowsStatement } from '@/infrastructure/database/table-queries/read-model-query-sql'
import { beyondOrganizations } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { ReadModelQueryRepositoryLive } from './read-model-query-repository-live'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * A planned read model compiled and run on a real SQLite database: the
 * percentile SQLite has no function for, interpolated as PostgreSQL's
 * `percentile_cont` interpolates; date buckets at their boundaries; and a
 * figure over a reader's rows only, the rows she may not read excluded inside
 * the same statement, never after it.
 */

let sqlite: BunSqlite
let db: PortableDb

beforeAll(() => {
  sqlite = new BunSqlite(':memory:')
  sqlite.exec(
    'CREATE TABLE scores (id INTEGER PRIMARY KEY, owner TEXT, score REAL, taken_on TEXT, deleted_at TEXT)'
  )
  const insert = sqlite.prepare(
    'INSERT INTO scores (id, owner, score, taken_on, deleted_at) VALUES (?, ?, ?, ?, ?)'
  )
  const rows: readonly (readonly [number, string, number, string, string | null])[] = [
    [1, 'ada', 1, '2026-03-31', null],
    [2, 'ada', 2, '2026-04-01', null],
    [3, 'ada', 3, '2026-06-30T23:59:59.000Z', null],
    [4, 'ada', 4, '2026-07-01T00:00:00.000Z', null],
    [5, 'ada', 10, '2026-12-31', null],
    [6, 'bob', 1000, '2027-01-01', null],
    [7, 'ada', 5000, '2026-05-05', '2026-05-06'],
  ]
  rows.forEach((row) => insert.run(...row))
  db = drizzle({ client: sqlite }) as unknown as PortableDb
})

afterAll(() => {
  sqlite?.close()
})

const basePlan: ReadModelQueryPlan = {
  table: 'scores',
  rows: undefined,
  fields: [],
  groups: [],
  computed: [],
  baseFields: [],
  includes: [],
  metrics: [],
  sort: [],
  limit: 100,
  offset: 0,
}

const run = (plan: ReadModelQueryPlan) =>
  Effect.runPromise(
    Effect.flatMap(ReadModelQueryRepository, (repo) => repo.run(plan)).pipe(
      Effect.provide(
        ReadModelQueryRepositoryLive.pipe(
          Layer.provide(
            Layer.succeed(Database, {
              client: db,
              dialect: beyondOrganizations(dialectOf('sqlite')),
            })
          )
        )
      ),
      withinReach(NEUTRAL_REACH)
    )
  )

/** PostgreSQL's `percentile_cont(p)`: rank `(n - 1) × p`, interpolated between its neighbours. */
const percentileCont = (values: readonly number[], fraction: number): number => {
  const sorted = values.toSorted((left, right) => left - right)
  const rank = (sorted.length - 1) * fraction
  const low = Math.floor(rank)
  const high = Math.min(low + 1, sorted.length - 1)
  return (sorted[low] ?? 0) + (rank - low) * ((sorted[high] ?? 0) - (sorted[low] ?? 0))
}

const ADA = { field: 'owner', operator: 'equals', value: 'ada' } as const

describe('ReadModelQueryRepositoryLive on SQLite', () => {
  test('interpolates each percentile as percentile_cont does, over her live rows only', async () => {
    const ops = ['p50', 'p75', 'p90', 'p95', 'p99'] as const
    const answer = await run({
      ...basePlan,
      rows: ADA,
      metrics: ops.map((op) => ({ name: op, op, field: 'score' })),
    })
    const row = answer.rows[0] ?? {}
    const fractions = { p50: 0.5, p75: 0.75, p90: 0.9, p95: 0.95, p99: 0.99 }
    ops.forEach((op) => {
      expect(row[op] as number).toBeCloseTo(percentileCont([1, 2, 3, 4, 10], fractions[op]), 9)
    })
  })

  test('interpolates a percentile within each group, over that group alone', async () => {
    const answer = await run({
      ...basePlan,
      groups: [{ field: 'owner' }],
      metrics: [{ name: 'p90', op: 'p90', field: 'score' }],
    })
    expect(answer.rows).toHaveLength(2)
    expect(answer.rows[0]?.['owner']).toBe('ada')
    expect(answer.rows[0]?.['p90'] as number).toBeCloseTo(percentileCont([1, 2, 3, 4, 10], 0.9), 9)
    expect(answer.rows[1]).toEqual({ owner: 'bob', p90: 1000 })
  })

  test('answers no percentile over no row', async () => {
    const answer = await run({
      ...basePlan,
      rows: { field: 'owner', operator: 'equals', value: 'nobody' },
      metrics: [{ name: 'median', op: 'p50', field: 'score' }],
    })
    expect(answer.rows[0]?.['median']).toBeNull()
  })

  test('takes a minimum and a maximum over her rows, never a row she may not read', async () => {
    const answer = await run({
      ...basePlan,
      rows: ADA,
      metrics: [
        { name: 'low', op: 'min', field: 'score' },
        { name: 'high', op: 'max', field: 'score' },
        { name: 'rows', op: 'count' },
      ],
    })
    expect(answer.rows[0]).toEqual({ low: 1, high: 10, rows: 5 })
  })

  test('cuts dates into quarters, months and years at their first day, the boundaries included', async () => {
    const quarters = await run({
      ...basePlan,
      groups: [{ field: 'taken_on', bucket: 'quarter' }],
      metrics: [{ name: 'rows', op: 'count' }],
    })
    expect(quarters.rows).toEqual([
      { taken_on: '2026-01-01', rows: 1 },
      { taken_on: '2026-04-01', rows: 2 },
      { taken_on: '2026-07-01', rows: 1 },
      { taken_on: '2026-10-01', rows: 1 },
      { taken_on: '2027-01-01', rows: 1 },
    ])
    const months = await run({
      ...basePlan,
      rows: ADA,
      groups: [{ field: 'taken_on', bucket: 'month' }],
      metrics: [{ name: 'rows', op: 'count' }],
    })
    expect(months.rows.map((row) => row['taken_on'])).toEqual([
      '2026-03-01',
      '2026-04-01',
      '2026-06-01',
      '2026-07-01',
      '2026-12-01',
    ])
    const years = await run({
      ...basePlan,
      groups: [{ field: 'taken_on', bucket: 'year' }],
      metrics: [{ name: 'rows', op: 'count' }],
    })
    expect(years.rows).toEqual([
      { taken_on: '2026-01-01', rows: 5 },
      { taken_on: '2027-01-01', rows: 1 },
    ])
    expect(years.total).toBe(2)
  })

  test('starts a week on Monday', async () => {
    const answer = await run({
      ...basePlan,
      rows: { field: 'id', operator: 'equals', value: 1 },
      groups: [{ field: 'taken_on', bucket: 'week' }],
      metrics: [{ name: 'rows', op: 'count' }],
    })
    // The first row is taken on a Tuesday.
    expect(answer.rows).toEqual([{ taken_on: '2026-03-30', rows: 1 }])
  })

  test('ranks every group in one pass: a window partitioned by the group keys, never a scan per group', () => {
    const plan: ReadModelQueryPlan = {
      ...basePlan,
      groups: [{ field: 'owner' }],
      metrics: [{ name: 'p90', op: 'p90', field: 'score' }],
    }
    const text = new SQLiteDialect().sqlToQuery(
      readModelRowsStatement(beyondOrganizations(dialectOf('sqlite')), plan, {
        count: 10,
        offset: 0,
      })
    ).sql
    expect(text).toContain('PARTITION BY "__rm_rows"."owner"')
    // One SELECT for the rows and one for the windowed source: no correlated subquery per group.
    expect(text.match(/SELECT/g)).toHaveLength(2)
  })

  test('gives each group the percentile_cont of its own values, and none to a group of no value', async () => {
    sqlite.exec(
      "INSERT INTO scores (id, owner, score, taken_on, deleted_at) VALUES (20, 'cy', NULL, '2026-01-01', NULL), (21, 'dee', 7, '2026-01-01', NULL), (22, 'dee', 9, '2026-01-01', NULL)"
    )
    try {
      const answer = await run({
        ...basePlan,
        groups: [{ field: 'owner' }],
        metrics: [
          { name: 'p50', op: 'p50', field: 'score' },
          { name: 'p75', op: 'p75', field: 'score' },
        ],
      })
      const byOwner = new Map(answer.rows.map((row) => [row['owner'], row]))
      expect(byOwner.get('ada')?.['p75'] as number).toBeCloseTo(
        percentileCont([1, 2, 3, 4, 10], 0.75),
        9
      )
      expect(byOwner.get('dee')?.['p50'] as number).toBeCloseTo(percentileCont([7, 9], 0.5), 9)
      expect(byOwner.get('bob')?.['p75']).toBe(1000)
      expect(byOwner.get('cy')).toEqual({ owner: 'cy', p50: null, p75: null })
    } finally {
      sqlite.exec('DELETE FROM scores WHERE id IN (20, 21, 22)')
    }
  })

  test('cuts a date-time at midnight in the zone named, a week from Monday, summer time included', async () => {
    sqlite.exec(
      "INSERT INTO scores (id, owner, score, taken_on, deleted_at) VALUES (30, 'paris', 1, '2026-03-01T23:30:00.000Z', NULL), (31, 'paris', 1, '2026-03-02T10:00:00.000Z', NULL), (32, 'paris', 1, '2026-07-05T22:30:00.000Z', NULL)"
    )
    try {
      const paris = { field: 'owner', operator: 'equals', value: 'paris' } as const
      const days = await run({
        ...basePlan,
        rows: paris,
        groups: [{ field: 'taken_on', bucket: 'day', zone: 'Europe/Paris' }],
        metrics: [{ name: 'rows', op: 'count' }],
      })
      // 23:30 UTC on 1 March is 00:30 on 2 March in Paris (UTC+1); 22:30 UTC on
      // 5 July is 00:30 on 6 July (UTC+2, summer time).
      expect(days.rows).toEqual([
        { taken_on: '2026-03-02', rows: 2 },
        { taken_on: '2026-07-06', rows: 1 },
      ])
      const utcDays = await run({
        ...basePlan,
        rows: paris,
        groups: [{ field: 'taken_on', bucket: 'day', zone: 'UTC' }],
        metrics: [{ name: 'rows', op: 'count' }],
      })
      expect(utcDays.rows.map((row) => row['taken_on'])).toEqual([
        '2026-03-01',
        '2026-03-02',
        '2026-07-05',
      ])
      const weeks = await run({
        ...basePlan,
        rows: paris,
        groups: [{ field: 'taken_on', bucket: 'week', zone: 'Europe/Paris' }],
        metrics: [{ name: 'rows', op: 'count' }],
      })
      expect(weeks.rows).toEqual([
        { taken_on: '2026-03-02', rows: 2 },
        { taken_on: '2026-07-06', rows: 1 },
      ])
    } finally {
      sqlite.exec('DELETE FROM scores WHERE id IN (30, 31, 32)')
    }
  })
})
