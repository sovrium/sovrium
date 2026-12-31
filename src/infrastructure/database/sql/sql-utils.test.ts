/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { sql, type SQL } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/bun-sqlite'
import { PgDialect } from 'drizzle-orm/pg-core'
import { SQLiteDialect } from 'drizzle-orm/sqlite-core'
import { bindJsonbOn, bindTextArrayOn } from './sql-utils'

/**
 * Standing rule S3: a runtime value is BOUND, never spliced into SQL text.
 * Each test compiles the fragment through drizzle's own dialect and asserts
 * the statement text and the bound parameters together — the text alone
 * cannot show that a value travelled as data.
 *
 * The PostgreSQL casts (`$1::text::jsonb`, `$1::text[]`) are what make bun:sql
 * store structure rather than a JSON string; that half is measured against a
 * real server by the record, form, analytics and audit-log E2E specs, which
 * read the stored values back through JSON operators.
 */

let originalDatabaseUrl: string | undefined

beforeEach(() => {
  originalDatabaseUrl = process.env.DATABASE_URL
})

afterEach(() => {
  if (originalDatabaseUrl === undefined) delete process.env.DATABASE_URL
  else process.env.DATABASE_URL = originalDatabaseUrl
})

const usePostgres = (): void => {
  process.env.DATABASE_URL = 'postgres://test:test@localhost:5432/test'
}

const useSqlite = (): void => {
  delete process.env.DATABASE_URL
}

const pg = (fragment: SQL) => new PgDialect().sqlToQuery(sql`${fragment}`)
const lite = (fragment: SQL) => new SQLiteDialect().sqlToQuery(sql`${fragment}`)

const INJECTION = { note: "'); DROP TABLE t; --" }

describe('bindJsonbOn', () => {
  test('PostgreSQL binds the serialised value as text parsed into jsonb', () => {
    usePostgres()
    const query = pg(bindJsonbOn('postgres', INJECTION))
    expect(query.sql).toBe('$1::text::jsonb')
    expect(query.params).toEqual([JSON.stringify(INJECTION)])
  })

  test('a JS null is the JSON value null, still bound', () => {
    usePostgres()
    const query = pg(bindJsonbOn('postgres', null))
    expect(query.sql).toBe('$1::text::jsonb')
    expect(query.params).toEqual(['null'])
  })

  test('SQLite binds plain JSON text', () => {
    useSqlite()
    const query = lite(bindJsonbOn('sqlite', INJECTION))
    expect(query.sql).toBe('?')
    expect(query.params).toEqual([JSON.stringify(INJECTION)])
  })

  test('SQLite stores the value byte-for-byte', () => {
    useSqlite()
    const db = drizzle({ client: new Database(':memory:') })
    db.run(sql`CREATE TABLE t (j TEXT)`)
    const value = { quote: "it's", backslash: '\\', unicode: 'é😀', nested: [1, null] }
    db.run(sql`INSERT INTO t (j) VALUES (${bindJsonbOn('sqlite', value)})`)
    expect(db.all<{ j: string }>(sql`SELECT j FROM t`)).toEqual([{ j: JSON.stringify(value) }])
  })
})

describe('bindTextArrayOn', () => {
  test('PostgreSQL binds ONE array parameter, each element as text', () => {
    const query = pg(bindTextArrayOn('postgres', ["O'Brien", 1, true]))
    expect(query.sql).toBe('$1::text[]')
    expect(query.params).toEqual([["O'Brien", '1', 'true']])
  })

  test('an empty and a one-element array stay arrays on PostgreSQL', () => {
    expect(pg(bindTextArrayOn('postgres', [])).params).toEqual([[]])
    expect(pg(bindTextArrayOn('postgres', ['solo'])).params).toEqual([['solo']])
  })

  test('SQLite binds the array as JSON text', () => {
    const query = lite(bindTextArrayOn('sqlite', ["O'Brien", 'b']))
    expect(query.sql).toBe('?')
    expect(query.params).toEqual(['["O\'Brien","b"]'])
  })
})
