/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, test, expect } from 'bun:test'
import { parseAiConfirmationTtlMs, DEFAULT_AI_CONFIRMATION_TTL_MS } from './ai-confirmation-ttl'

describe('parseAiConfirmationTtlMs', () => {
  test('default is 5 minutes when unset or blank', () => {
    expect(DEFAULT_AI_CONFIRMATION_TTL_MS).toBe(300_000)
    expect(parseAiConfirmationTtlMs({})).toBe(300_000)
    expect(parseAiConfirmationTtlMs({ AI_CONFIRMATION_TTL_MS: '' })).toBe(300_000)
    expect(parseAiConfirmationTtlMs({ AI_CONFIRMATION_TTL_MS: '   ' })).toBe(300_000)
  })

  test('parses a positive whole number of milliseconds verbatim', () => {
    expect(parseAiConfirmationTtlMs({ AI_CONFIRMATION_TTL_MS: '500' })).toBe(500)
    expect(parseAiConfirmationTtlMs({ AI_CONFIRMATION_TTL_MS: '60000' })).toBe(60_000)
    expect(parseAiConfirmationTtlMs({ AI_CONFIRMATION_TTL_MS: ' 1200 ' })).toBe(1200)
  })

  // The full-string digit match is the point. `Number.parseInt` reads a prefix
  // and discards the rest, so `'5m'` would resolve to 5 MILLISECONDS — a bound
  // so tight every confirmation expires before the user can answer, and the
  // operator who wrote "5m" meaning five minutes would never see why.
  test('a prefix-shaped value falls back rather than reading its prefix', () => {
    expect(parseAiConfirmationTtlMs({ AI_CONFIRMATION_TTL_MS: '5m' })).toBe(300_000)
    expect(parseAiConfirmationTtlMs({ AI_CONFIRMATION_TTL_MS: '30s' })).toBe(300_000)
    expect(parseAiConfirmationTtlMs({ AI_CONFIRMATION_TTL_MS: '1_000' })).toBe(300_000)
  })

  // The fallback direction is load-bearing: the captured-identity rule for AI confirmations's capture semantic is
  // defensible only while the window is BOUNDED, so a value that cannot be
  // understood must never resolve to "no expiry".
  test('a malformed or non-positive value yields the bound, never an unbounded one', () => {
    expect(parseAiConfirmationTtlMs({ AI_CONFIRMATION_TTL_MS: 'never' })).toBe(300_000)
    expect(parseAiConfirmationTtlMs({ AI_CONFIRMATION_TTL_MS: '0' })).toBe(300_000)
    expect(parseAiConfirmationTtlMs({ AI_CONFIRMATION_TTL_MS: '-1' })).toBe(300_000)
    expect(parseAiConfirmationTtlMs({ AI_CONFIRMATION_TTL_MS: 'Infinity' })).toBe(300_000)
  })
})
