/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { sql, type SQL } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { SQLiteDialect } from 'drizzle-orm/sqlite-core'
import {
  buildPercentileSelects,
  parsePercentileResult,
  rankForPercentiles,
} from './percentile-selects'

const sqlite = new SQLiteDialect()

/** Run a statement against an in-memory SQLite and answer its rows. */
const run = (db: Database, statement: SQL): readonly Record<string, unknown>[] => {
  const query = sqlite.sqlToQuery(statement)
  return db.query(query.sql).all(...(query.params as never[])) as Record<string, unknown>[]
}

const seeded = (rows: readonly (readonly [string, number | null])[]): Database => {
  const db = new Database(':memory:')
  db.run('CREATE TABLE t (route TEXT, ms DECIMAL)')
  const insert = db.prepare('INSERT INTO t (route, ms) VALUES (?, ?)')
  rows.forEach(([route, ms]) => insert.run(route, ms))
  return db
}

describe('percentiles on SQLite', () => {
  const hundred = Array.from({ length: 100 }, (_, n) => ['a', ((n * 37) % 100) + 1] as const)

  test('interpolate between the two values around the rank, empty values unranked', () => {
    const db = seeded([...hundred, ['a', null]])
    const spec = { p50: ['ms'], p95: ['ms'], p99: ['ms'] }
    const selects = sql.join([...buildPercentileSelects(spec, 'sqlite')], sql`, `)
    const [row] = run(
      db,
      sql`SELECT ${selects} FROM ${rankForPercentiles(sql`"t"`, spec, [], 'sqlite')}`
    )
    const figures = parsePercentileResult(row ?? {}, spec)
    expect(figures.p50?.ms).toBeCloseTo(50.5, 9)
    expect(figures.p95?.ms).toBeCloseTo(95.05, 9)
    expect(figures.p99?.ms).toBeCloseTo(99.01, 9)
  })

  test('rank each group apart, and answer null over no values', () => {
    const db = seeded([
      ...[10, 20, 30, 40, 50, 60, 70, 80, 90, 100, 110].map((ms) => ['orders', ms] as const),
      ...[400, 100, 300, 200].map((ms) => ['checkout', ms] as const),
      ['export', null],
    ])
    const spec = { p95: ['ms'] }
    const route = sql`${sql.identifier('route')}`
    const selects = sql.join([...buildPercentileSelects(spec, 'sqlite')], sql`, `)
    const source = rankForPercentiles(sql`"t"`, spec, [route], 'sqlite')
    const rows = run(
      db,
      sql`SELECT ${route} AS g, ${selects} FROM ${source} GROUP BY ${route} ORDER BY g`
    )
    const byRoute = Object.fromEntries(
      rows.map((row) => [String(row['g']), parsePercentileResult(row, spec).p95?.ms])
    )
    expect(byRoute['orders']).toBeCloseTo(105, 9)
    expect(byRoute['checkout']).toBeCloseTo(385, 9)
    expect(byRoute['export']).toBeNull()
  })
})

describe('percentiles on PostgreSQL', () => {
  test('use the ordered-set aggregate and leave the relation as it is', () => {
    const pg = new PgDialect()
    const spec = { p90: ['ms'] }
    const [select] = buildPercentileSelects(spec, 'postgres')
    expect(pg.sqlToQuery(select as SQL).sql).toBe(
      'percentile_cont(0.9) WITHIN GROUP (ORDER BY CAST("ms" AS double precision)) AS "p90_ms"'
    )
    const from = sql`"t"`
    expect(rankForPercentiles(from, spec, [], 'postgres')).toBe(from)
  })

  test('refuse a field name that is not a column name', () => {
    expect(() => buildPercentileSelects({ p50: ['ms"; DROP TABLE t; --'] }, 'postgres')).toThrow()
  })
})
