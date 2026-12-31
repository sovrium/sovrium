/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isStatementTooLarge } from './statement-too-large-error'

/** A driver error as `bun:sqlite` raises it, wrapped as the engine wraps it. */
const sqliteError = (message: string) =>
  new Error('Database query failed', {
    cause: Object.assign(new Error(message), {
      name: 'SQLiteError',
      code: 'SQLITE_ERROR',
      errno: 1,
    }),
  })

/** A driver error as `bun:sql` raises it: the SQLSTATE on `errno`. */
const postgresError = (sqlState: string, message: string) =>
  Object.assign(new Error(message), {
    name: 'PostgresError',
    code: 'ERR_POSTGRES_SERVER_ERROR',
    errno: sqlState,
  })

describe('isStatementTooLarge', () => {
  test('recognises SQLite refusing a statement for its size, under a wrapper', () => {
    expect(
      isStatementTooLarge(sqliteError('Expression tree is too large (maximum depth 1000)'))
    ).toBe(true)
    expect(isStatementTooLarge(sqliteError('too many SQL variables'))).toBe(true)
    expect(isStatementTooLarge(sqliteError('parser stack overflow'))).toBe(true)
  })

  test('recognises PostgreSQL program limits a request can reach, and no other', () => {
    expect(isStatementTooLarge(postgresError('54001', 'stack depth limit exceeded'))).toBe(true)
    expect(isStatementTooLarge(postgresError('54023', 'cannot pass more than 100 arguments'))).toBe(
      true
    )
    expect(isStatementTooLarge(postgresError('54000', 'index row size exceeds maximum'))).toBe(
      false
    )
    expect(isStatementTooLarge(postgresError('23505', 'duplicate key value'))).toBe(false)
  })

  test('recognises a walk that ran out of depth, and no other RangeError', () => {
    expect(isStatementTooLarge(new RangeError('Maximum call stack size exceeded.'))).toBe(true)
    expect(isStatementTooLarge(new RangeError('Invalid array length'))).toBe(false)
  })

  test('leaves every other failure alone', () => {
    expect(isStatementTooLarge(sqliteError('no such column: price'))).toBe(false)
    expect(isStatementTooLarge(new Error('Expression tree is too large'))).toBe(false)
    expect(isStatementTooLarge(undefined)).toBe(false)
  })
})
