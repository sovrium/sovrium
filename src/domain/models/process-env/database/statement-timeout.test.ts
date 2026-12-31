/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { statementTimeoutOf } from './statement-timeout'

describe('the statement timeout of a request', () => {
  test('by default it is the deadline of the request it serves', () => {
    expect(statementTimeoutOf({})).toEqual({ by: 'request-deadline' })
    expect(statementTimeoutOf({ API_TIMEOUT_MS: '3000' })).toEqual({ by: 'request-deadline' })
  })

  test('DATABASE_STATEMENT_TIMEOUT_MS wins, shorter or longer than the deadline', () => {
    expect(statementTimeoutOf({ DATABASE_STATEMENT_TIMEOUT_MS: '2000' })).toEqual({
      by: 'DATABASE_STATEMENT_TIMEOUT_MS',
      ms: 2000,
    })
    expect(
      statementTimeoutOf({ DATABASE_STATEMENT_TIMEOUT_MS: '90000', API_TIMEOUT_MS: '30000' })
    ).toEqual({ by: 'DATABASE_STATEMENT_TIMEOUT_MS', ms: 90_000 })
  })

  test('a blank variable is unset', () => {
    expect(statementTimeoutOf({ DATABASE_STATEMENT_TIMEOUT_MS: '  ' })).toEqual({
      by: 'request-deadline',
    })
  })
})
