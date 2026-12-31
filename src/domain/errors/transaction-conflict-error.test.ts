/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { transactionConflictOf } from './transaction-conflict-error'

/** A write aborted by PostgreSQL with `sqlState`, as drizzle hands it up from `bun:sql`. */
const aborted = (sqlState: string) =>
  new Error('Failed query: UPDATE "posts" SET "status" = $1', {
    cause: Object.assign(new Error('could not complete the transaction'), {
      name: 'PostgresError',
      code: 'ERR_POSTGRES_SERVER_ERROR',
      errno: sqlState,
    }),
  })

describe('transactionConflictOf', () => {
  test.each(['40P01', '40001'])('reads %s through the query wrapper', (sqlState) => {
    expect(transactionConflictOf(aborted(sqlState))).toBe(sqlState)
  })

  test('reads a SQLSTATE a driver puts on code', () => {
    expect(transactionConflictOf(Object.assign(new Error('x'), { code: '40001' }))).toBe('40001')
  })

  test('answers undefined for any other failure', () => {
    expect(transactionConflictOf(aborted('08006'))).toBeUndefined()
    expect(transactionConflictOf(aborted('23505'))).toBeUndefined()
    expect(transactionConflictOf(new Error('boom'))).toBeUndefined()
    expect(transactionConflictOf(undefined)).toBeUndefined()
  })
})
