/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { RELEASE_DATABASE_FIELD, lendDatabase, releaseDatabase } from './database-loan'

type Fields = Record<string, unknown>
type TestInfo = Parameters<typeof lendDatabase>[0]

const testInfo = (fields: Fields = {}): { readonly info: TestInfo; readonly fields: Fields } => ({
  info: fields as unknown as TestInfo,
  fields,
})

const visible = (fields: Fields) => ({
  engine: fields._databaseEngine,
  path: fields._sqliteDbPath,
  name: fields._testDatabaseName,
})

describe('lending the test database to a fixture engine', () => {
  test('a SQLite loan points the fields at the file and puts back what was there', () => {
    const { info, fields } = testInfo({ _testDatabaseName: 'group_db' })
    const end = lendDatabase(info, { sqlitePath: '/tmp/a.db' })
    expect(visible(fields)).toEqual({ engine: 'sqlite', path: '/tmp/a.db', name: undefined })
    end()
    expect(visible(fields)).toEqual({ engine: undefined, path: undefined, name: 'group_db' })
    expect(RELEASE_DATABASE_FIELD in fields).toBe(false)
    expect('_databaseEngine' in fields).toBe(false)
  })

  test('a PostgreSQL loan clears a SQLite marker left by an earlier server', () => {
    const { info, fields } = testInfo({ _databaseEngine: 'sqlite', _sqliteDbPath: '/tmp/old.db' })
    const end = lendDatabase(info, { name: 'reload_db' })
    expect(visible(fields)).toEqual({ engine: undefined, path: undefined, name: 'reload_db' })
    end()
    expect(visible(fields)).toEqual({ engine: 'sqlite', path: '/tmp/old.db', name: undefined })
  })

  test('nothing is lent while a server runs', () => {
    const { info, fields } = testInfo({ _serverUrl: 'http://127.0.0.1:1', _testDatabaseName: 's' })
    const end = lendDatabase(info, { sqlitePath: '/tmp/a.db' })
    expect(visible(fields).name).toBe('s')
    end()
    expect(visible(fields).name).toBe('s')
  })

  test('a loan over a running server takes the fields and gives them back', () => {
    const { info, fields } = testInfo({ _serverUrl: 'http://127.0.0.1:1', _testDatabaseName: 's' })
    const end = lendDatabase(info, { name: 'reload_db' }, { overServer: true })
    expect(visible(fields).name).toBe('reload_db')
    end()
    expect(visible(fields).name).toBe('s')
  })

  test('a server taking the database back ends the loan', () => {
    const { info, fields } = testInfo()
    lendDatabase(info, { name: 'desktop_db' })
    releaseDatabase(info)
    expect(visible(fields)).toEqual({ engine: undefined, path: undefined, name: undefined })
  })

  test('a later loan takes over, and an earlier fixture torn down leaves it in place', () => {
    const { info, fields } = testInfo({ _testDatabaseName: 'own' })
    const endFirst = lendDatabase(info, { name: 'first' })
    const endSecond = lendDatabase(info, { sqlitePath: '/tmp/second.db' })
    expect(visible(fields).path).toBe('/tmp/second.db')
    endFirst()
    expect(visible(fields).path).toBe('/tmp/second.db')
    endSecond()
    expect(visible(fields)).toEqual({ engine: undefined, path: undefined, name: 'own' })
  })
})
