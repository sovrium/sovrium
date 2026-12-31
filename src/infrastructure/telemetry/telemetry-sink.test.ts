/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { afterEach, beforeEach, describe, expect, spyOn, test } from 'bun:test'
import { TRIGGER_GUARD_SQLSTATE } from '@/domain/errors/declared-trigger-error'
import { emitTelemetryLog, stderrTextOf } from './telemetry-sink'

/** A write's failure as a repository raises it: a wrapper over drizzle's over the driver's. */
const failedWrite = (driver: Record<string, unknown>): Error => {
  const query = 'update "parcels" set "deleted_at" = $1 where "id" = $2'
  const drizzle = Object.assign(new Error(`Failed query: ${query}`), {
    query,
    params: ['2026-11-16', 7],
    cause: Object.assign(new Error(String(driver['message'])), {
      name: 'PostgresError',
      code: 'ERR_POSTGRES_SERVER_ERROR',
      ...driver,
    }),
  })
  return new Error('Failed to delete records', { cause: drizzle })
}

const inTrigger = (errno: string, message: string): Error =>
  failedWrite({
    errno,
    message,
    where: 'PL/pgSQL function sovrium_trg_aaaaaaaaaaaa.parcel_road() line 14 at RAISE',
  })

const FAILED = 'The database trigger running "parcel_road" of "parcels" failed'
const GUARD_LINE =
  'A database trigger of "parcels" kept something past the write (a session setting, a temporary table, a large object or an advisory lock): the write was refused and nothing was stored.'

describe('stderrTextOf', () => {
  test("a trigger's raised sentence is written as the trigger and the code", () => {
    expect(
      stderrTextOf(inTrigger('P0001', 'The fragile parcel P-FRAGILE-4410 stays on its shelf'))
    ).toBe('The database trigger running "parcel_road" of "parcels" refused the write (P0001).')
  })

  test("a failure quoting a value is written as the trigger and the code: neither the value nor the database's message", () => {
    const text = stderrTextOf(
      inTrigger('22P02', 'invalid input syntax for type integer: "P-HEAVY-7781"')
    )
    expect(text).toBe(`${FAILED} (22P02).`)
  })

  test("the guard's code raised inside a trigger is written as that trigger's failure", () => {
    expect(
      stderrTextOf(inTrigger(TRIGGER_GUARD_SQLSTATE, 'The parcel P-TWICE-9034 was weighed twice'))
    ).toBe(`${FAILED} (${TRIGGER_GUARD_SQLSTATE}).`)
  })

  test("the guard's own refusal is written as the guard's sentence", () => {
    expect(
      stderrTextOf(failedWrite({ errno: TRIGGER_GUARD_SQLSTATE, message: 'what the error said' }))
    ).toBe(GUARD_LINE)
  })

  test('an unrelated cause is written whole', () => {
    const text = stderrTextOf(failedWrite({ errno: '08006', message: 'connection failure' }))
    expect(text).toContain('Failed to delete records')
    expect(text).toContain('Caused by:')
    expect(text).toContain('connection failure')
  })
})

describe('emitTelemetryLog', () => {
  const written: string[] = []
  const stderr = { restore: (): void => {} }

  beforeEach(() => {
    written.length = 0
    const spy = spyOn(process.stderr, 'write').mockImplementation((chunk) => {
      written.push(String(chunk))
      return true
    })
    stderr.restore = () => spy.mockRestore()
  })

  afterEach(() => {
    stderr.restore()
  })

  test("writes one bounded line for a trigger's failure, never the chain", () => {
    emitTelemetryLog(
      'debug',
      '[tables] batch soft-delete failed',
      inTrigger('22P02', 'invalid input syntax for type integer: "P-HEAVY-7781"')
    )
    const text = written.join('')
    expect(text).toContain(`${FAILED} (22P02).`)
    expect(text).not.toContain('P-HEAVY-7781')
    expect(text).not.toContain('Caused by:')
  })

  test('hands the reporter the cause it was given: the reporter bounds what it sends', () => {
    const reported: unknown[] = []
    const report = (error: unknown): Promise<void> => {
      reported.push(error)
      return Promise.resolve()
    }
    const failure = inTrigger('22P02', 'invalid input syntax for type integer: "P-HEAVY-7781"')
    const fault = failedWrite({ errno: '08006', message: 'connection failure' })
    emitTelemetryLog('debug', '[tables] batch soft-delete failed', failure, { report })
    emitTelemetryLog('debug', '[tables] batch soft-delete failed', fault, { report })
    expect(reported).toEqual([failure, fault])
    expect(reported[0]).toBe(failure)
  })

  test('writes the whole chain of any other cause', () => {
    emitTelemetryLog(
      'debug',
      '[tables] batch soft-delete failed',
      failedWrite({ errno: '08006', message: 'connection failure' })
    )
    expect(written.join('')).toContain('connection failure')
  })
})
