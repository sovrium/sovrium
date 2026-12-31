/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import { sql } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { SQLiteDialect } from 'drizzle-orm/sqlite-core'
import { isInValueSetOn } from './value-set-membership'

/** More keys than SQLite (32,766) or PostgreSQL (65,535) allow as placeholders. */
const MANY = Array.from({ length: 70_000 }, (_, index) => `key-${index}`)

describe('isInValueSetOn', () => {
  test('binds the whole set as ONE parameter on PostgreSQL', () => {
    const query = new PgDialect().sqlToQuery(
      isInValueSetOn('postgres', sql.identifier('key'), MANY)
    )
    expect(query.sql).toBe('"key" IN (SELECT jsonb_array_elements_text($1::text::jsonb))')
    expect(query.params).toEqual([JSON.stringify(MANY)])
  })

  test('binds the whole set as ONE parameter on SQLite', () => {
    const query = new SQLiteDialect().sqlToQuery(
      isInValueSetOn('sqlite', sql.identifier('key'), MANY)
    )
    expect(query.sql).toBe('"key" IN (SELECT value FROM json_each(?))')
    expect(query.params).toEqual([JSON.stringify(MANY)])
  })

  test('matches exactly the members past the placeholder limit on a real SQLite', () => {
    const database = new Database(':memory:')
    database.run('CREATE TABLE files (key TEXT)')
    database.run(
      "INSERT INTO files (key) VALUES ('key-0'), ('key-69999'), ('outside'), ('key-\"quoted')"
    )
    const predicate = new SQLiteDialect().sqlToQuery(
      isInValueSetOn('sqlite', sql.identifier('key'), [...MANY, 'key-"quoted'])
    )
    const rows = database
      .query(`SELECT key FROM files WHERE ${predicate.sql} ORDER BY key`)
      .all(...(predicate.params as string[])) as { key: string }[]
    expect(rows.map((row) => row.key)).toEqual(['key-"quoted', 'key-0', 'key-69999'])
    database.close()
  })

  test('an empty set matches nothing', () => {
    const database = new Database(':memory:')
    database.run("CREATE TABLE files (key TEXT); INSERT INTO files (key) VALUES ('a')")
    const predicate = new SQLiteDialect().sqlToQuery(
      isInValueSetOn('sqlite', sql.identifier('key'), [])
    )
    const rows = database
      .query(`SELECT key FROM files WHERE ${predicate.sql}`)
      .all(...(predicate.params as string[]))
    expect(rows).toEqual([])
    database.close()
  })
})
