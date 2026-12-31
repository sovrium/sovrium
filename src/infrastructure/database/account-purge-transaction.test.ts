/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  committedNothing,
  erasureFailureAttributes,
  ErasureNotCommitted,
} from './account-purge-transaction'

const refusal = Object.assign(new Error('violates a key'), {
  name: 'PostgresError',
  code: 'ERR_POSTGRES_SERVER_ERROR',
  errno: '23503',
  constraint: 'answers_assignment_fkey',
})
const connectionLost = Object.assign(new Error('Connection closed'), {
  name: 'PostgresError',
  code: 'ERR_POSTGRES_CONNECTION_CLOSED',
})

describe('committedNothing', () => {
  test('a failure before the commit committed nothing, whatever stopped it', () => {
    expect(committedNothing(refusal, false)).toBe(true)
    expect(committedNothing(connectionLost, false)).toBe(true)
  })

  test('a commit the database refused committed nothing', () => {
    expect(committedNothing(refusal, true)).toBe(true)
    expect(committedNothing({ code: 'SQLITE_FULL' }, true)).toBe(true)
  })

  test('a connection lost at the commit leaves it unknown', () => {
    expect(committedNothing(connectionLost, true)).toBe(false)
  })

  test('so does a socket that broke at the commit, whatever the length of its code', () => {
    const systemErrors = [
      { code: 'EPIPE', errno: -32, syscall: 'write' },
      { code: 'EPIPE' },
      { code: 'EBADF', errno: 9 },
      { code: 'ECONNRESET', errno: -54, syscall: 'read' },
    ]
    const wrapped = systemErrors.map((cause) => ({ name: 'DrizzleQueryError', cause }))
    expect([...systemErrors, ...wrapped].filter((cause) => committedNothing(cause, true))).toEqual(
      []
    )
  })

  test('so does a database that says it lost the connection, or was stopped', () => {
    const said = ['08006', '08007', '40003', '57P01', '57P02'].map((errno) => ({ errno }))
    expect(said.filter((cause) => committedNothing(cause, true))).toEqual([])
    expect(committedNothing({ errno: '40001' }, true)).toBe(true)
  })
})

describe('erasureFailureAttributes', () => {
  test('names what stopped the erasure, not that it stopped', () => {
    expect(erasureFailureAttributes('mia', new ErasureNotCommitted(refusal))).toEqual({
      'account.id': 'mia',
      'error.class': 'PostgresError',
      'db.error_code': '23503',
      'db.constraint': 'answers_assignment_fkey',
    })
  })
})
