/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  MAX_SAVE_RETRIES,
  classifySaveFailure,
  isConflictError,
  isRetriableSaveError,
  latestUpdatedAtToken,
  saveRetryDelayMs,
  shouldRetrySave,
} from './save-retry-policy'

describe('saveRetryDelayMs', () => {
  test('waits longer before each successive retry', () => {
    const delays = [0, 1, 2].map(saveRetryDelayMs)
    expect(delays).toEqual([500, 1000, 2000])
  })

  test('grows by more than half each step, so a constant-interval loop is distinguishable', () => {
    // The E2E oracle for "increasing delay" is a 1.5x floor between successive
    // gaps; a policy that only crept upward would satisfy the name and fail the
    // criterion.
    expect(saveRetryDelayMs(1)).toBeGreaterThan(saveRetryDelayMs(0) * 1.5)
    expect(saveRetryDelayMs(2)).toBeGreaterThan(saveRetryDelayMs(1) * 1.5)
  })

  test('treats a negative counter as the first retry rather than shrinking below the base', () => {
    expect(saveRetryDelayMs(-1)).toBe(500)
  })
})

describe('isRetriableSaveError', () => {
  test('retries a server-side failure', () => {
    expect(isRetriableSaveError({ status: 500 })).toBe(true)
    expect(isRetriableSaveError({ status: 503 })).toBe(true)
  })

  test('retries a failure that never reached a response', () => {
    // A dropped connection throws before any status exists — the single case
    // where repeating the identical request is most likely to succeed.
    expect(isRetriableSaveError(new Error('Failed to fetch'))).toBe(true)
    expect(isRetriableSaveError(undefined)).toBe(true)
  })

  test('does not retry a request the server rejected on its merits', () => {
    // Repeating these byte-for-byte cannot change the answer.
    expect(isRetriableSaveError({ status: 400 })).toBe(false)
    expect(isRetriableSaveError({ status: 403 })).toBe(false)
    expect(isRetriableSaveError({ status: 409 })).toBe(false)
  })
})

describe('isConflictError', () => {
  test('recognises only the stale-write refusal', () => {
    expect(isConflictError({ status: 409 })).toBe(true)
    expect(isConflictError({ status: 500 })).toBe(false)
    expect(isConflictError(new Error('boom'))).toBe(false)
  })
})

describe('shouldRetrySave', () => {
  test('spends its budget on transient failures and then stops', () => {
    const transient = { status: 500 }
    expect(shouldRetrySave(0, transient)).toBe(true)
    expect(shouldRetrySave(MAX_SAVE_RETRIES - 1, transient)).toBe(true)
    expect(shouldRetrySave(MAX_SAVE_RETRIES, transient)).toBe(false)
  })

  test('spends none of it on a conflict', () => {
    expect(shouldRetrySave(0, { status: 409 })).toBe(false)
  })
})

describe('classifySaveFailure', () => {
  test('separates a refused save from a broken one, so the UI can offer opposite remedies', () => {
    const conflict = Object.assign(new Error('The record was modified'), { status: 409 })
    expect(classifySaveFailure(conflict)).toEqual({
      message: 'The record was modified',
      isConflict: true,
    })

    const failure = Object.assign(new Error('Internal error'), { status: 500 })
    expect(classifySaveFailure(failure)).toEqual({ message: 'Internal error', isConflict: false })
  })

  test('names a non-Error throw rather than surfacing "undefined" to the user', () => {
    expect(classifySaveFailure('boom')).toEqual({
      message: 'Failed to save changes',
      isConflict: false,
    })
  })
})

describe('latestUpdatedAtToken', () => {
  test('keeps the more recent of two tokens regardless of argument order', () => {
    const older = '2026-01-01T00:00:00.000Z'
    const newer = '2026-01-01T00:00:01.000Z'
    expect(latestUpdatedAtToken(older, newer)).toBe(newer)
    expect(latestUpdatedAtToken(newer, older)).toBe(newer)
  })

  test('falls back to whichever token exists', () => {
    const token = '2026-01-01T00:00:00.000Z'
    expect(latestUpdatedAtToken(undefined, token)).toBe(token)
    expect(latestUpdatedAtToken(token, undefined)).toBe(token)
    expect(latestUpdatedAtToken(undefined, undefined)).toBeUndefined()
  })

  test('lets a parseable token win over an unparseable one', () => {
    const token = '2026-01-01T00:00:00.000Z'
    expect(latestUpdatedAtToken('not-a-date', token)).toBe(token)
    expect(latestUpdatedAtToken(token, 'not-a-date')).toBe(token)
  })
})
