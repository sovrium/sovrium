/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { StatementStoppedError } from '@/domain/errors/statement-stopped-error'
import { PageReadEndedError } from '@/presentation/api/runtime/page-read-width'
import {
  failedForNobody,
  requestNameOf,
  sectionFailureLine,
  sectionFailureLogger,
} from './page-section-failure'

/** A logger recording what it was called with. */
const recorder = () => {
  const calls: { readonly message: string; readonly cause: unknown }[] = []
  const log = (message: string, cause?: unknown): void => {
    calls.push({ message, cause })
  }
  return { calls, log }
}

describe('a failed section of a page sent in parts', () => {
  test('is logged naming the request by its id and the section by its position', () => {
    const { calls, log } = recorder()
    const cause = new Error('the source did not answer')
    const logFailed = sectionFailureLogger(
      { get: (key) => (key === 'requestId' ? 'req-7f3a' : undefined) },
      log
    )
    logFailed(2, 'could not be drawn', cause)
    expect(calls).toEqual([
      { message: '[page parts] requestId=req-7f3a section 2 could not be drawn', cause },
    ])
  })

  test('names every failure of the same request by the same id', () => {
    const { calls, log } = recorder()
    const logFailed = sectionFailureLogger({ get: () => 'req-1' }, log)
    logFailed(0, 'was not drawn in time')
    logFailed(3, 'was not drawn', new Error('x'))
    expect(calls.map(({ message }) => message)).toEqual([
      '[page parts] requestId=req-1 section 0 was not drawn in time',
      '[page parts] requestId=req-1 section 3 was not drawn',
    ])
  })

  test('a request carrying no id still says which section failed', () => {
    expect(sectionFailureLine(requestNameOf({ get: () => undefined }), 1, 'was not drawn')).toBe(
      '[page parts] requestId=unknown section 1 was not drawn'
    )
    const { calls, log } = recorder()
    sectionFailureLogger({ get: () => 42 }, log)(1, 'was not drawn')
    expect(calls[0]?.message).toContain('requestId=unknown')
  })
})

const quietRecorder = () => {
  const quiet: string[] = []
  return { quiet, note: (message: string) => quiet.push(message) }
}

describe('a section that failed only because its reader was gone', () => {
  test('a read not started once the answer was over is logged quietly, with its cause', () => {
    const { calls, log } = recorder()
    const { quiet, note } = quietRecorder()
    sectionFailureLogger({ get: () => 'req-2' }, log, note)(
      4,
      'could not be drawn',
      new Error('wrapped', { cause: new PageReadEndedError() })
    )
    expect(calls).toEqual([])
    expect(quiet).toHaveLength(1)
    expect(quiet[0]).toContain('[page parts] requestId=req-2 section 4 could not be drawn')
    expect(quiet[0]).toContain('its reader was gone')
    expect(quiet[0]).toContain('wrapped')
  })

  test('a statement never sent because the reader left is quiet; one stopped at the deadline is not', () => {
    const { calls, log } = recorder()
    const { quiet, note } = quietRecorder()
    const logFailed = sectionFailureLogger({ get: () => 'req-3' }, log, note)
    logFailed(1, 'could not be drawn', new StatementStoppedError('left'))
    logFailed(2, 'could not be drawn', new StatementStoppedError('deadline'))
    expect(quiet).toHaveLength(1)
    expect(calls.map(({ message }) => message)).toEqual([
      '[page parts] requestId=req-3 section 2 could not be drawn',
    ])
  })

  test('once the answer is over, any failure is quiet', () => {
    const { calls, log } = recorder()
    const { quiet, note } = quietRecorder()
    sectionFailureLogger(
      { get: () => 'req-4' },
      log,
      note,
      () => true
    )(0, 'was not drawn', new Error('the source did not answer'))
    expect(calls).toEqual([])
    expect(quiet).toHaveLength(1)
  })

  test('failedForNobody tells the reader leaving from a fault', () => {
    expect(failedForNobody(new PageReadEndedError())).toBe(true)
    expect(failedForNobody(new Error('x'))).toBe(false)
    expect(failedForNobody(undefined)).toBe(false)
  })
})
