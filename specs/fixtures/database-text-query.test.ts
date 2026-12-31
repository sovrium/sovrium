/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { rmSync } from 'node:fs'
import { afterEach, describe, expect, test } from 'bun:test'
import { SqliteTestManager, generateSqliteFilePath, migrateSqliteFile } from './database'
import {
  databaseTextQuery,
  sqliteDatabaseText,
  sqliteDatabaseTextQuery,
} from './database-text-query'

describe('databaseTextQuery', () => {
  test('reads every table in ONE statement, whatever the table count', () => {
    const tables = Array.from({ length: 120 }, (_, index) => ({
      table_schema: index % 2 === 0 ? 'system' : 'public',
      table_name: `table_${index}`,
    }))
    const query = databaseTextQuery(tables) ?? ''
    expect(query.split('UNION ALL')).toHaveLength(120)
    expect(query).not.toContain(';')
    expect(query.trimEnd()).toEndWith('ORDER BY ordinal')
  })

  test('keeps the listed order through an ordinal per table', () => {
    const query =
      databaseTextQuery([
        { table_schema: 'system', table_name: 'b' },
        { table_schema: 'public', table_name: 'a' },
      ]) ?? ''
    expect(query).toContain(
      `SELECT 0 AS ordinal, coalesce(string_agg(t::text, ' '), '') AS text FROM "system"."b" t`
    )
    expect(query).toContain(
      `SELECT 1 AS ordinal, coalesce(string_agg(t::text, ' '), '') AS text FROM "public"."a" t`
    )
  })

  test('a double quote in a name stays inside its identifier', () => {
    expect(databaseTextQuery([{ table_schema: 'public', table_name: 'odd"name' }])).toContain(
      'FROM "public"."odd""name" t'
    )
  })

  test('no table, no statement', () => {
    expect(databaseTextQuery([])).toBeUndefined()
  })
})

describe('sqliteDatabaseText', () => {
  const made: string[] = []

  /** A file holding the engine's own tables, as a booted server leaves it. */
  const migratedFile = async () => {
    const path = generateSqliteFilePath({ workerIndex: 0 })
    made.push(path)
    await migrateSqliteFile(path)
    const manager = new SqliteTestManager(path)
    return manager.executeQuery.bind(manager)
  }

  afterEach(() => {
    for (const path of made.splice(0)) {
      for (const suffix of ['', '-wal', '-shm']) rmSync(`${path}${suffix}`, { force: true })
    }
  })

  test('finds a value planted in an engine table, and only once it is there', async () => {
    const executeQuery = await migratedFile()
    expect(await sqliteDatabaseText(executeQuery)).not.toContain('sid-4f2a')
    await executeQuery(
      "INSERT INTO system_user_access (id, user_id, table_slug, record_ids, role, created_at) VALUES ('g1', 'u1', 'clients', '[\"kept sid-4f2a here\"]', 'member', 1)"
    )
    expect(await sqliteDatabaseText(executeQuery)).toContain('kept sid-4f2a here')
  })

  test('finds a value planted in ANY column of ANY table, whatever its type', async () => {
    const executeQuery = await migratedFile()
    await executeQuery([
      'CREATE TABLE "odd""name" (id INTEGER PRIMARY KEY, "a ""b""" TEXT, n INTEGER, bytes BLOB, up TEXT GENERATED ALWAYS AS (upper("a ""b""")) VIRTUAL)',
      "INSERT INTO \"odd\"\"name\" (\"a \"\"b\"\"\", n, bytes) VALUES (NULL, NULL, NULL), ('first-row', 9007199254740993, NULL), ('before' || char(0) || 'after-nul', 0, CAST('in-bytes' AS BLOB)), ('last-row', 0, x'00ff10ab')",
      'CREATE VIRTUAL TABLE notes USING fts5(body)',
      "INSERT INTO notes (body) VALUES ('Searchable-Value')",
    ])
    const text = await sqliteDatabaseText(executeQuery)
    for (const planted of [
      'first-row',
      'FIRST-ROW',
      '9007199254740993',
      'after-nul',
      'in-bytes',
      '00ff10ab',
      'last-row',
      'Searchable-Value',
    ]) {
      expect(text).toContain(planted)
    }
  })

  test('every table of the file is in the statement', async () => {
    const executeQuery = await migratedFile()
    const statements: string[] = []
    await sqliteDatabaseText((sql) => {
      statements.push(String(sql))
      return executeQuery(sql)
    })
    const { rows } = await executeQuery("SELECT name FROM sqlite_master WHERE type = 'table'")
    expect(rows.length).toBeGreaterThan(50)
    expect(statements).toHaveLength(2)
    for (const { name } of rows) expect(statements[1]).toContain(`FROM "${name}"`)
  })

  test('refuses to answer when there was nothing to read', () => {
    expect(() => sqliteDatabaseTextQuery([])).toThrow('no table to read')
    expect(() => sqliteDatabaseTextQuery([{ table_name: 'v', column_name: null }])).toThrow(
      'no column for table v'
    )
  })
})
