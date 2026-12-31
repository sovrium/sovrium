/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  SpeechInputError,
  SpeechNotConfiguredError,
  SpeechProviderError,
  SpeechTimeoutError,
} from '@/application/ports/services/speech-service'
import {
  isTransientFailure,
  isTransientSpeechFailure,
  parseRetryAfterMs,
  requestedRetryDelayMs,
} from './retry-classification'
import type { ActionOutcome } from '../action-handlers/shared'

const httpFailure = (status: number, headers: Record<string, string> = {}): ActionOutcome => ({
  status: 'failure',
  error: `HTTP ${String(status)}`,
  output: { response: { status, headers } },
})

describe('isTransientFailure', () => {
  test('retries a failure with no HTTP response', () => {
    expect(isTransientFailure({ status: 'failure', error: 'ECONNREFUSED' })).toBe(true)
  })

  test('retries 408, 429 and 5xx', () => {
    expect(isTransientFailure(httpFailure(408))).toBe(true)
    expect(isTransientFailure(httpFailure(429))).toBe(true)
    expect(isTransientFailure(httpFailure(500))).toBe(true)
    expect(isTransientFailure(httpFailure(503))).toBe(true)
  })

  test('never retries a 409: a write refused at the record-event depth limit is refused again', () => {
    expect(isTransientFailure(httpFailure(409))).toBe(false)
  })

  test('does not retry any other 4xx', () => {
    expect(isTransientFailure(httpFailure(400))).toBe(false)
    expect(isTransientFailure(httpFailure(401))).toBe(false)
    expect(isTransientFailure(httpFailure(404))).toBe(false)
  })

  test('an explicit retryable flag wins over the response status', () => {
    expect(isTransientFailure({ status: 'failure', error: 'refused', retryable: false })).toBe(
      false
    )
    expect(isTransientFailure({ ...httpFailure(400), retryable: true })).toBe(true)
    expect(isTransientFailure({ ...httpFailure(503), retryable: false })).toBe(false)
  })
})

const provider = (statusCode: number) =>
  new SpeechProviderError({ statusCode, message: `speech ${String(statusCode)}` })

describe('isTransientSpeechFailure', () => {
  test('retries a speech endpoint answering 408, 429 or 5xx, and a timeout', () => {
    for (const status of [408, 429, 500, 502, 503]) {
      expect(isTransientSpeechFailure(provider(status))).toBe(true)
    }
    expect(isTransientSpeechFailure(new SpeechTimeoutError({ message: 't', timeoutMs: 1 }))).toBe(
      true
    )
  })

  test('does not retry any other 4xx from the speech endpoint', () => {
    for (const status of [400, 401, 403, 404, 413, 415, 422]) {
      expect(isTransientSpeechFailure(provider(status))).toBe(false)
    }
  })

  test('does not retry a refused recording or an unconfigured endpoint', () => {
    expect(isTransientSpeechFailure(new SpeechInputError({ message: 'not audio' }))).toBe(false)
    expect(isTransientSpeechFailure(new SpeechNotConfiguredError({ message: 'unset' }))).toBe(false)
  })
})

describe('parseRetryAfterMs', () => {
  test('reads delta-seconds', () => {
    expect(parseRetryAfterMs('2', 0)).toBe(2000)
  })

  test('reads an HTTP-date relative to now', () => {
    const now = Date.parse('2026-09-24T10:00:00Z')
    expect(parseRetryAfterMs('Thu, 24 Sep 2026 10:00:05 GMT', now)).toBe(5000)
  })

  test('returns undefined for an absent or unreadable value', () => {
    expect(parseRetryAfterMs(undefined, 0)).toBeUndefined()
    expect(parseRetryAfterMs('soon', 0)).toBeUndefined()
  })
})

describe('requestedRetryDelayMs', () => {
  test('reads Retry-After on a 429 or a 503, case-insensitively', () => {
    expect(requestedRetryDelayMs(httpFailure(429, { 'retry-after': '3' }), 0)).toBe(3000)
    expect(requestedRetryDelayMs(httpFailure(503, { 'Retry-After': '1' }), 0)).toBe(1000)
  })

  test('ignores Retry-After on any other status', () => {
    expect(requestedRetryDelayMs(httpFailure(500, { 'retry-after': '3' }), 0)).toBeUndefined()
  })
})
