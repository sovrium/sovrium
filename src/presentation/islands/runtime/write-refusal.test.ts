/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { busyWords, retryInWords } from './write-refusal'

describe('the wait a refused write names', () => {
  test('is the seconds the refusal gives, rounded up', () => {
    expect(retryInWords('12')).toBe('Too many requests, retry in 12 s.')
    expect(retryInWords('2.2')).toBe('Too many requests, retry in 3 s.')
  })

  test('is the time until an HTTP date the refusal gives', () => {
    const at = new Date(Date.now() + 20_000).toUTCString()
    // An HTTP date carries whole seconds: 19 or 20 seconds from now, never one
    expect(['Too many requests, retry in 19 s.', 'Too many requests, retry in 20 s.']).toContain(
      retryInWords(at)
    )
  })

  test('is one second when the refusal gives none, a past date or nonsense', () => {
    expect(retryInWords(null)).toBe('Too many requests, retry in 1 s.')
    expect(retryInWords(undefined)).toBe('Too many requests, retry in 1 s.')
    expect(retryInWords('0')).toBe('Too many requests, retry in 1 s.')
    expect(retryInWords(new Date(Date.now() - 60_000).toUTCString())).toBe(
      'Too many requests, retry in 1 s.'
    )
    expect(retryInWords('soon')).toBe('Too many requests, retry in 1 s.')
  })

  test('is never longer than the longest wait the engine asks for', () => {
    expect(retryInWords('86400')).toBe('Too many requests, retry in 60 s.')
    expect(retryInWords('Infinity')).toBe('Too many requests, retry in 60 s.')
    expect(busyWords('3600')).toBe('This app is busy right now. Try again in 60 s.')
  })

  test('is said in the page language when the page gives its words', () => {
    expect(retryInWords('5', { 'rateLimit.retryIn': 'Réessayez dans {seconds} s.' })).toBe(
      'Réessayez dans 5 s.'
    )
  })
})
