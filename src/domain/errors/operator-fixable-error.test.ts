/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Database } from 'bun:sqlite'
import { describe, expect, test } from 'bun:test'
import {
  isOperatorFix,
  OPERATOR_FIX_GUIDANCE,
  OPERATOR_FIXES,
  operatorFixOf,
} from './operator-fixable-error'

/** A real `bun:sqlite` failure, so the SQLite markers are measured, not assumed. */
const sqliteFailure = (setup: readonly string[], failing: string): unknown => {
  const db = new Database(':memory:')
  try {
    setup.forEach((statement) => db.run(statement))
    db.run(failing)
    return undefined
  } catch (error) {
    return error
  } finally {
    db.close()
  }
}

/** A PostgreSQL failure with `errno` as its SQLSTATE, wrapped as a boundary sees it. */
const pg = (errno: string): unknown => wrapped({ name: 'PostgresError', errno })

/** A Sovrium wrapper over a drizzle wrapper over `driver`, as a boundary sees it. */
const wrapped = (driver: unknown): unknown => ({
  name: 'DatabaseError',
  message: 'Database operation failed',
  cause: { name: 'DrizzleQueryError', query: 'select 1', params: [], cause: driver },
})

describe('operatorFixOf', () => {
  test('names the environment fixes by the tag of the boot refusal', () => {
    expect(operatorFixOf({ _tag: 'MissingRequiredEnvVarError', cause: 'X' })).toBe('missing-env')
    expect(operatorFixOf({ _tag: 'InvalidEnvVarError', cause: 'X' })).toBe('invalid-env')
    expect(operatorFixOf({ _tag: 'InvalidOperatorTimezoneError', cause: 'X' })).toBe('invalid-env')
    expect(operatorFixOf({ _tag: 'PostureFlagEnvError', message: 'X' })).toBe('invalid-env')
  })

  test('reads through an engine failure to the value it carries', () => {
    const engine = Object.assign(new Error('start failed'), {
      failure: { _tag: 'MissingRequiredEnvVarError', cause: 'X' },
    })
    expect(operatorFixOf(engine)).toBe('missing-env')
  })

  test('a dropped table on SQLite is schema drift, through every wrapper', () => {
    const driver = sqliteFailure([], 'SELECT * FROM stock_levels')
    expect(operatorFixOf(driver)).toBe('database-schema-drift')
    expect(operatorFixOf(wrapped(driver))).toBe('database-schema-drift')
  })

  test('a missing column on SQLite stays a defect', () => {
    const driver = sqliteFailure(['CREATE TABLE t (a TEXT)'], 'SELECT b FROM t')
    expect(operatorFixOf(wrapped(driver))).toBeUndefined()
  })

  test('PostgreSQL codes by SQLSTATE and by class', () => {
    expect(operatorFixOf(pg('42P01'))).toBe('database-schema-drift')
    expect(operatorFixOf(pg('08006'))).toBe('database-unreachable')
    expect(operatorFixOf(pg('28P01'))).toBe('database-unreachable')
    expect(operatorFixOf(pg('53100'))).toBe('database-resources')
    expect(operatorFixOf(pg('42703'))).toBeUndefined()
    expect(operatorFixOf(pg('XX000'))).toBeUndefined()
  })

  test('connection and file codes', () => {
    expect(operatorFixOf(wrapped({ code: 'ECONNREFUSED' }))).toBe('database-unreachable')
    expect(operatorFixOf({ code: 'ENOTFOUND' })).toBe('database-unreachable')
    expect(operatorFixOf({ code: 'ERR_POSTGRES_CONNECTION_REFUSED' })).toBe('database-unreachable')
    expect(operatorFixOf({ code: 'SQLITE_FULL' })).toBe('database-resources')
    expect(operatorFixOf({ code: 'SQLITE_READONLY' })).toBe('database-resources')
    expect(operatorFixOf({ code: 'SQLITE_CANTOPEN' })).toBe('database-resources')
  })

  test('a corrupt or foreign database file, an unknown code and a plain throw are defects', () => {
    expect(operatorFixOf({ code: 'SQLITE_NOTADB' })).toBeUndefined()
    expect(operatorFixOf({ code: 'SQLITE_CORRUPT' })).toBeUndefined()
    expect(operatorFixOf({ code: 'SOMETHING_ELSE' })).toBeUndefined()
    expect(operatorFixOf(new Error('boom'))).toBeUndefined()
    expect(operatorFixOf(undefined)).toBeUndefined()
    expect(operatorFixOf('no such table: x')).toBeUndefined()
  })

  test('a self-referential chain ends', () => {
    const loop: { cause?: unknown } = {}
    loop.cause = loop
    expect(operatorFixOf(loop)).toBeUndefined()
  })
})

describe('the vocabulary', () => {
  test('every code has guidance and is recognised', () => {
    OPERATOR_FIXES.forEach((fix) => {
      expect(OPERATOR_FIX_GUIDANCE[fix].length).toBeGreaterThan(0)
      expect(isOperatorFix(fix)).toBe(true)
    })
    expect(isOperatorFix('database')).toBe(false)
    expect(isOperatorFix(undefined)).toBe(false)
  })
})
