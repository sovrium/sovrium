/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { logAnsweredError, type SanitizerLog } from './error-sanitizer-log'

/** A sanitizer log that keeps every line it is handed, by level. */
const recording = () => {
  const lines: string[] = []
  const errors: { readonly message: string; readonly cause: unknown }[] = []
  const reports: unknown[] = []
  const log: SanitizerLog = {
    error: (message, cause) => {
      lines.push(`error ${message}`)
      errors.push({ message, cause })
    },
    report: (error) => {
      reports.push(error)
    },
    warn: (message) => {
      lines.push(`warn ${message}`)
    },
    debug: (message) => {
      lines.push(`debug ${message}`)
    },
  }
  return { lines, errors, reports, log }
}

/** A failure inside a declared trigger, as a write's repository raises it. */
const inTrigger = (errno: string, message: string) => ({
  name: 'DrizzleQueryError',
  message: 'Failed query: update "parcels" set "deleted_at" = $1',
  query: 'update "parcels" set "deleted_at" = $1',
  params: [],
  cause: {
    name: 'PostgresError',
    code: 'ERR_POSTGRES_SERVER_ERROR',
    errno,
    message,
    where: 'PL/pgSQL function sovrium_trg_cccccccccccc.parcel_road() line 14 at RAISE',
  },
})

describe('logAnsweredError: a failure inside a declared trigger', () => {
  test('is reported once, and written once as its bounded line with no cause', () => {
    const { errors, reports, lines, log } = recording()
    const failure = inTrigger('22P02', 'invalid input syntax for type integer: "P-HEAVY-7781"')
    logAnsweredError(
      { error: failure, requestId: 'req-3', answered: '500 INTERNAL_ERROR', callerSide: undefined },
      log
    )
    expect(reports).toEqual([failure])
    expect(reports[0]).toBe(failure)
    expect(errors).toEqual([
      {
        message:
          '[API Error] requestId=req-3 The database trigger running "parcel_road" of "parcels" failed (22P02).',
        cause: undefined,
      },
    ])
    expect(lines.join('\n')).not.toContain('P-HEAVY-7781')
  })

  test("a raised sentence is the caller's answer: neither reported nor written as an error", () => {
    const { errors, reports, lines, log } = recording()
    logAnsweredError(
      {
        error: inTrigger('P0001', 'The fragile parcel P-FRAGILE-4410 stays on its shelf'),
        requestId: 'req-4',
        answered: '400 VALIDATION_ERROR',
        callerSide: 'trigger-refusal',
      },
      log
    )
    expect(reports).toEqual([])
    expect(errors).toEqual([])
    expect(lines.join('\n')).not.toContain('P-FRAGILE-4410')
  })
})

describe('logAnsweredError: the debug detail', () => {
  test('a caller-side answer leaves no debug line holding its message or its details', () => {
    const { lines, log } = recording()
    const refused = {
      _tag: 'ValidationError',
      message: 'The fragile parcel P-FRAGILE-4410 stays on its shelf',
      details: [{ field: 'label', value: 'P-FRAGILE-4410' }],
    }
    logAnsweredError(
      {
        error: refused,
        requestId: 'req-1',
        answered: '400 VALIDATION_ERROR',
        callerSide: 'tagged:ValidationError',
      },
      log
    )
    const written = lines.join('\n')
    expect(written).not.toContain('P-FRAGILE-4410')
    expect(written).not.toContain('stays on its shelf')
    expect(lines).toContain('debug [API Error - error _tag] ValidationError')
    expect(lines).toContain(
      'warn [API Error] requestId=req-1 answered 400 VALIDATION_ERROR (tagged:ValidationError)'
    )
  })

  test('a server-side answer keeps its message and details at debug level', () => {
    const { lines, log } = recording()
    logAnsweredError(
      {
        error: { _tag: 'DatabaseError', message: 'connection lost', details: { attempt: 2 } },
        requestId: 'req-2',
        answered: '500 INTERNAL_ERROR',
        callerSide: undefined,
      },
      log
    )
    expect(lines).toContain('debug [API Error - error message] connection lost')
    expect(lines).toContain('debug [API Error - error details] {"attempt":2}')
  })
})
