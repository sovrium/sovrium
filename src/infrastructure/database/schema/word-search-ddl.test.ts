/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { parseWordSearchQuery } from '@/domain/models/app/tables/word-search-service'
import {
  pgWordSearchIndexName,
  pgWordSearchVectorExpression,
  pgWordSearchVectorSql,
  toPgWordTsQuery,
  toSqliteWordMatch,
} from './word-search-ddl'

describe('word-search DDL and query strings', () => {
  const terms = parseWordSearchQuery('time "Connection refused"')

  test('PostgreSQL: prefix words and phrases are ANDed', () => {
    expect(toPgWordTsQuery(terms)).toBe(`'time':* & ('connection' <-> 'refused')`)
  })

  test('SQLite: every term is quoted inside one column filter per field', () => {
    expect(toSqliteWordMatch(terms, ['body'])).toBe(
      `({"body"} : ("time"* AND "connection refused"))`
    )
    expect(toSqliteWordMatch(terms.slice(0, 1), ['a', 'b'])).toBe(
      `({"a"} : ("time"*)) OR ({"b"} : ("time"*))`
    )
  })

  test('the index expression and name are the ones the query repeats', () => {
    expect(pgWordSearchVectorExpression('body')).toBe(
      `to_tsvector('simple', regexp_replace(coalesce("body", ''), '[^[:alnum:]]+', ' ', 'g'))`
    )
    expect(pgWordSearchIndexName('logs', 'body')).toBe('idx_logs_body_fulltext')
  })

  test('the query fragment renders byte for byte as the index expression', () => {
    const { sql: text, params } = new PgDialect().sqlToQuery(sql`${pgWordSearchVectorSql('body')}`)
    expect(text).toBe(pgWordSearchVectorExpression('body'))
    expect(params).toEqual([])
  })
})
