/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { PgDialect } from 'drizzle-orm/pg-core'
import { SQLiteDialect } from 'drizzle-orm/sqlite-core'
import { afterPosition, splitPage } from './drizzle-page-reads'

const POSITION = { timestamp: '2026-09-01T10:00:00.000Z', id: 'audit-2' } as const

describe('splitPage', () => {
  test('keeps the first rows and reports the extra one as a next page', () => {
    expect(splitPage(['a', 'b', 'c'], 2)).toEqual({ rows: ['a', 'b'], hasMore: true })
  })

  test('reports no next page when the read found no extra row', () => {
    expect(splitPage(['a', 'b'], 2)).toEqual({ rows: ['a', 'b'], hasMore: false })
    expect(splitPage([], 2)).toEqual({ rows: [], hasMore: false })
  })
})

describe('afterPosition', () => {
  test('binds the canonical ISO form of the cursor instant', () => {
    const query = new PgDialect().sqlToQuery(
      afterPosition({ timestamp: '2026-09-01T12:00:00+02:00', id: 'audit-2' }, false)
    )
    expect(query.params[0]).toBe(POSITION.timestamp)
  })

  test('on PostgreSQL compares the instant to the millisecond, then the id, all bound', () => {
    const query = new PgDialect().sqlToQuery(afterPosition(POSITION, false))
    expect(query.sql).toBe(
      `(date_trunc('milliseconds', "system_audit_log"."created_at") < CAST($1 AS timestamptz) OR ` +
        `(date_trunc('milliseconds', "system_audit_log"."created_at") = CAST($2 AS timestamptz) AND "system_audit_log"."id" < $3))`
    )
    expect(query.params).toEqual([POSITION.timestamp, POSITION.timestamp, POSITION.id])
  })

  test('on SQLite compares the stored ISO instant, then the id, all bound', () => {
    const query = new SQLiteDialect().sqlToQuery(afterPosition(POSITION, true))
    expect(query.sql).toBe(
      '("system_audit_log"."created_at" < ? OR ("system_audit_log"."created_at" = ? AND "system_audit_log"."id" < ?))'
    )
    expect(query.params).toEqual([POSITION.timestamp, POSITION.timestamp, POSITION.id])
  })
})
