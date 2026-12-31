/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  READ_ONLY_TRANSACTION_SQLSTATE,
  RetentionSweepFailure,
  describeSweepFailure,
  isReadOnlyRefusal,
} from './read-write-sweep'

/** What `bun:sql` raises when PostgreSQL refuses a write in a read-only transaction. */
const readOnlyRefusal = () =>
  Object.assign(new Error('cannot execute DELETE in a read-only transaction'), {
    name: 'PostgresError',
    code: 'ERR_POSTGRES_SERVER_ERROR',
    errno: READ_ONLY_TRANSACTION_SQLSTATE,
  })

/** The same refusal once Drizzle has wrapped it, as the sweeps see it. */
const wrapped = (cause: unknown) =>
  Object.assign(new Error('Failed query: delete from "system"."activity_logs"'), {
    name: 'DrizzleQueryError',
    cause,
  })

describe('isReadOnlyRefusal', () => {
  test('recognises SQLSTATE 25006 on the driver error itself', () => {
    expect(isReadOnlyRefusal(readOnlyRefusal())).toBe(true)
  })

  test('recognises the refusal anywhere down a cause chain', () => {
    expect(isReadOnlyRefusal(wrapped(readOnlyRefusal()))).toBe(true)
    expect(
      isReadOnlyRefusal(
        new RetentionSweepFailure({
          table: 'system.activity_logs',
          attempted: 12,
          cause: wrapped(readOnlyRefusal()),
        })
      )
    ).toBe(true)
  })

  test('falls back on the server wording when a driver drops the code', () => {
    expect(isReadOnlyRefusal(new Error('cannot execute UPDATE in a read-only transaction'))).toBe(
      true
    )
  })

  test('is false for any other failure, including a constraint violation', () => {
    expect(isReadOnlyRefusal(Object.assign(new Error('duplicate key'), { errno: '23505' }))).toBe(
      false
    )
    expect(isReadOnlyRefusal(undefined)).toBe(false)
    expect(isReadOnlyRefusal('a string')).toBe(false)
  })
})

describe('describeSweepFailure', () => {
  test('names the table and the rows due when the executor said, and the read-only mode', () => {
    const line = describeSweepFailure(
      '[activity-log-retention] scheduled retention sweep failed',
      new RetentionSweepFailure({
        table: 'system.activity_logs',
        attempted: 1204,
        cause: wrapped(readOnlyRefusal()),
      })
    )
    expect(line).toBe(
      '[activity-log-retention] scheduled retention sweep failed: system.activity_logs, 1204 row(s) were due — the database refused the write as read-only (SQLSTATE 25006) although the sweep opened its transaction READ WRITE, which a standby or a server in recovery does; the next scheduled sweep runs regardless'
    )
  })

  test('says only what it knows for a failure with no table and no read-only mark', () => {
    expect(describeSweepFailure('[form-drafts] scheduled sweep failed', new Error('boom'))).toBe(
      '[form-drafts] scheduled sweep failed; the next scheduled sweep runs regardless'
    )
  })
})

describe('RetentionSweepFailure', () => {
  test('carries the table, the rows due and the driver error as its cause', () => {
    const cause = readOnlyRefusal()
    const failure = new RetentionSweepFailure({ table: 'events', attempted: 3, cause })
    expect(failure.name).toBe('RetentionSweepFailure')
    expect(failure.table).toBe('events')
    expect(failure.attempted).toBe(3)
    expect(failure.cause).toBe(cause)
    expect(failure.message).toBe('events: the delete of 3 due row(s) was refused')
  })
})
