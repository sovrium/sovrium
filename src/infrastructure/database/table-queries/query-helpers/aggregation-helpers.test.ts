/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { PgDialect } from 'drizzle-orm/pg-core'
import { SQLiteDialect } from 'drizzle-orm/sqlite-core'
import { dialectOf } from '@/infrastructure/database/drizzle/layer'
import {
  buildAggregationSelects,
  buildPageClause,
  countAsIntSelectClause,
  parseAggregationResult,
} from './aggregation-helpers'
import type { SQL } from 'drizzle-orm'

describe('parseAggregationResult', () => {
  test('keeps numeric results and leaves out a min or max over text', () => {
    const parsed = parseAggregationResult(
      { min_label_name: 'Hiring', max_label_priority: '5', sum_label_priority: 7 },
      { min: ['label_name'], max: ['label_priority'], sum: ['label_priority'] }
    )
    expect(parsed.min).toEqual({})
    expect(parsed.max).toEqual({ label_priority: 5 })
    expect(parsed.sum).toEqual({ label_priority: 7 })
  })

  test('answers a min or max over a date as its ISO string, on either dialect', () => {
    const parsed = parseAggregationResult(
      { min_due: new Date('2026-10-02T00:00:00.000Z'), max_due: '2026-11-20' },
      { min: ['due'], max: ['due'] }
    )
    expect(parsed.min).toEqual({ due: '2026-10-02T00:00:00.000Z' })
    expect(parsed.max).toEqual({ due: '2026-11-20' })
  })
  test('answers null, never 0, for any aggregate over no values', () => {
    const parsed = parseAggregationResult(
      { min_deleted_at: null, max_deleted_at: null, sum_hours: null, avg_hours: null },
      { min: ['deleted_at'], max: ['deleted_at'], sum: ['hours'], avg: ['hours'] }
    )
    expect(parsed).toEqual({
      min: { deleted_at: null },
      max: { deleted_at: null },
      sum: { hours: null },
      avg: { hours: null },
    })
  })
})

const ENGINES = { postgres: new PgDialect(), sqlite: new SQLiteDialect() } as const
const rendered = (kind: keyof typeof ENGINES, fragment: Readonly<SQL>) =>
  ENGINES[kind].sqlToQuery(fragment as SQL).sql

describe('the aggregation clauses, per engine', () => {
  test('a count reads back as text, then as an integer', () => {
    expect(buildAggregationSelects(dialectOf('postgres'), { count: true })).toEqual([
      'COUNT(*)::text as count',
    ])
    expect(buildAggregationSelects(dialectOf('sqlite'), { count: true })).toEqual([
      'CAST(COUNT(*) AS TEXT) as count',
    ])
    expect(rendered('postgres', countAsIntSelectClause(dialectOf('postgres')))).toBe(
      'count(*)::int'
    )
    expect(rendered('sqlite', countAsIntSelectClause(dialectOf('sqlite')))).toBe(
      'CAST(COUNT(*) AS INTEGER)'
    )
  })

  test('an offset with no limit needs the LIMIT -1 sentinel on SQLite only', () => {
    expect(rendered('postgres', buildPageClause(dialectOf('postgres'), undefined, 20))).toBe(
      ' OFFSET $1'
    )
    expect(rendered('sqlite', buildPageClause(dialectOf('sqlite'), undefined, 20))).toBe(
      ' LIMIT -1 OFFSET ?'
    )
    expect(rendered('sqlite', buildPageClause(dialectOf('sqlite'), 10, 20))).toBe(
      ' LIMIT ? OFFSET ?'
    )
  })
})
