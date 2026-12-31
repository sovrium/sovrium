/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { rmSync } from 'node:fs'
import { afterEach, describe, expect, test } from 'bun:test'
import { SqliteTestManager, generateSqliteFilePath, migrateSqliteFile } from './database'
import { bootEngine, runsOnSqlite, startedDatabaseLine, useSqliteFile } from './default-database'

const SQLITE = { E2E_DATABASE: 'sqlite' }
const testInfo = (fields: Record<string, unknown> = {}) => ({ workerIndex: 0, ...fields })

describe('bootEngine', () => {
  test('without the variable, only a named engine is reported', () => {
    expect(bootEngine(testInfo(), undefined, {})).toBeUndefined()
    expect(bootEngine(testInfo(), { databaseEngine: 'sqlite' }, {})).toBe('sqlite')
    // An unnamed boot after a SQLite one goes back to PostgreSQL.
    expect(bootEngine(testInfo({ _databaseEngine: 'sqlite' }), {}, {})).toBeUndefined()
  })

  test('a boot that names no database gets the requested one', () => {
    expect(bootEngine(testInfo(), undefined, SQLITE)).toBe('sqlite')
    expect(bootEngine(testInfo(), { env: { LOG_LEVEL: 'debug' } }, SQLITE)).toBe('sqlite')
    expect(bootEngine(testInfo(), {}, { E2E_DATABASE: 'postgres' })).toBeUndefined()
  })

  test('a boot that names its database keeps it, whatever the spelling', () => {
    expect(bootEngine(testInfo(), { databaseEngine: 'postgres' }, SQLITE)).toBe('postgres')
    for (const named of [
      { useDatabase: false },
      { rawDatabaseUrl: ':memory:' },
      { database: { url: 'postgres://h/db' } },
      { env: { DATABASE_URL: 'postgres://h/db' } },
    ]) {
      expect(bootEngine(testInfo(), named, SQLITE)).toBeUndefined()
    }
  })

  test('a restart stays on the PostgreSQL database the test already has', () => {
    expect(bootEngine(testInfo({ _testDatabaseName: 'db_1' }), {}, SQLITE)).toBeUndefined()
  })
})

describe('runsOnSqlite', () => {
  test('follows what was booted before what was asked', () => {
    expect(runsOnSqlite(testInfo({ _databaseEngine: 'sqlite' }), {})).toBe(true)
    expect(runsOnSqlite(testInfo({ _testDatabaseName: 'db_1' }), SQLITE)).toBe(false)
  })

  test('before anything is booted, follows the variable', () => {
    expect(runsOnSqlite(testInfo(), {})).toBe(false)
    expect(runsOnSqlite(testInfo(), SQLITE)).toBe(true)
  })
})

describe('the file a first query prepares', () => {
  const made: string[] = []

  afterEach(() => {
    for (const path of made.splice(0)) {
      for (const suffix of ['', '-wal', '-shm']) rmSync(`${path}${suffix}`, { force: true })
    }
  })

  test('is allocated once per test and recorded for the server to adopt', () => {
    const info = testInfo()
    const path = useSqliteFile(info)
    expect(useSqliteFile(info)).toBe(path)
    expect(info as Record<string, unknown>).toMatchObject({
      _databaseEngine: 'sqlite',
      _sqliteDbPath: path,
    })
  })

  test('holds the engine tables, as a PostgreSQL clone does', async () => {
    const path = generateSqliteFilePath({ workerIndex: 0 })
    made.push(path)
    await migrateSqliteFile(path)
    const users = await new SqliteTestManager(path).executeQuery(
      'SELECT COUNT(*) AS count FROM auth_user'
    )
    expect(users.rows).toEqual([{ count: 0 }])
  })
})

describe('startedDatabaseLine', () => {
  test('names the database of the URL the server was handed, never its credentials', () => {
    expect(startedDatabaseLine('postgres://user:secret@h:5432/db_1', 'A')).toBe(
      '[e2e-database] server started on postgres (db_1) in "A"'
    )
    expect(startedDatabaseLine('file:/tmp/a.db', 'B')).toBe(
      '[e2e-database] server started on sqlite (file:/tmp/a.db) in "B"'
    )
    expect(startedDatabaseLine('', 'C')).toBe(
      '[e2e-database] server started on sqlite (the default file of its data directory) in "C"'
    )
  })
})
