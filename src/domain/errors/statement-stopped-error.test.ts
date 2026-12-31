/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  isQueryCanceledByDatabase,
  isStatementStopped,
  isStatementTimeout,
  StatementStoppedError,
} from './statement-stopped-error'

/** `bun:sql`'s error for a statement PostgreSQL stopped at `statement_timeout`. */
const timedOut = Object.assign(new Error('canceling statement due to statement timeout'), {
  code: 'ERR_POSTGRES_SERVER_ERROR',
  errno: '57014',
})

/** `bun:sql`'s error for a query it cancelled itself. */
const cancelledByDriver = Object.assign(new Error('Query cancelled'), {
  code: 'ERR_POSTGRES_QUERY_CANCELLED',
})

describe('a statement stopped before it finished', () => {
  test('a statement timeout (57014) is stopped, and counted as a timeout', () => {
    expect(isStatementStopped(timedOut)).toBe(true)
    expect(isStatementTimeout(timedOut)).toBe(true)
  })

  test('found under the wrappers a query error travels in', () => {
    const wrapped = new Error('Failed query', { cause: new Error('drizzle', { cause: timedOut }) })
    expect(isStatementStopped(wrapped)).toBe(true)
    expect(isStatementTimeout(wrapped)).toBe(true)
  })

  test('a cancel request, the driver cancelling, and a statement never sent are stopped, not timeouts', () => {
    const userRequest = Object.assign(new Error('canceling statement due to user request'), {
      errno: '57014',
    })
    expect(isStatementStopped(userRequest)).toBe(true)
    expect(isStatementTimeout(userRequest)).toBe(false)
    expect(isStatementStopped(cancelledByDriver)).toBe(true)
    expect(isStatementTimeout(cancelledByDriver)).toBe(false)
    expect(isStatementStopped(new StatementStoppedError('left'))).toBe(true)
    expect(new StatementStoppedError('deadline').reason).toBe('deadline')
  })

  test('a cancel by PostgreSQL itself is told by its code in any language, never by the driver or the engine', () => {
    const french = Object.assign(new Error("annulation de la requête à cause du délai d'attente"), {
      errno: '57014',
    })
    expect(isQueryCanceledByDatabase(french)).toBe(true)
    expect(isStatementTimeout(french)).toBe(false)
    expect(isQueryCanceledByDatabase(new Error('wrapped', { cause: timedOut }))).toBe(true)
    expect(isQueryCanceledByDatabase(cancelledByDriver)).toBe(false)
    expect(isQueryCanceledByDatabase(new StatementStoppedError('deadline'))).toBe(false)
  })

  test('any other failure is not', () => {
    const unique = Object.assign(new Error('duplicate key'), { errno: '23505' })
    expect(isStatementStopped(unique)).toBe(false)
    expect(isStatementStopped(new Error('boom'))).toBe(false)
    expect(isStatementStopped(undefined)).toBe(false)
  })
})
