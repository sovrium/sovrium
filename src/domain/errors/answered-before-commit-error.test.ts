/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  AnsweredBeforeCommitError,
  answeredRollbackWarning,
  isAnsweredRollback,
} from './answered-before-commit-error'

const answered = { method: 'POST', route: '/api/forms/press-kit/submissions', status: 504 }

describe('isAnsweredRollback', () => {
  test('recognises the stopped write itself, and through the causes that wrap it', () => {
    const stopped = new AnsweredBeforeCommitError(answered)
    expect(stopped._tag).toBe('AnsweredBeforeCommit')
    expect(stopped).toBeInstanceOf(Error)
    expect(stopped.answered).toEqual(answered)
    expect(isAnsweredRollback(stopped)).toBe(true)
    expect(isAnsweredRollback(new Error('create failed', { cause: stopped }))).toBe(true)
    expect(isAnsweredRollback({ _tag: 'FieldStorageError', cause: stopped })).toBe(true)
  })

  test('a failure of any other kind is not one', () => {
    expect(isAnsweredRollback(new Error('the disk is full'))).toBe(false)
    expect(isAnsweredRollback(undefined)).toBe(false)
    expect(isAnsweredRollback('AnsweredBeforeCommit')).toBe(false)
  })

  test('a cycle of causes ends', () => {
    const looped: { cause?: unknown } = {}
    looped.cause = looped
    expect(isAnsweredRollback(looped)).toBe(false)
  })
})

describe('answeredRollbackWarning', () => {
  test('names the request and the status that answered it', () => {
    expect(answeredRollbackWarning(answered)).toBe(
      '[server] a write was stopped before its commit and nothing of it was kept: POST /api/forms/press-kit/submissions had been answered 504 in its place'
    )
  })
})
