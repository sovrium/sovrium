/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isLongLivedRenewalDue } from './long-lived-token-service'

const NOW = Date.parse('2026-09-23T12:00:00Z')
const inDays = (days: number) => new Date(NOW + days * 24 * 60 * 60 * 1000)

describe('isLongLivedRenewalDue', () => {
  test('renews inside the default 30-day window', () => {
    expect(isLongLivedRenewalDue(inDays(10), undefined, NOW)).toBe(true)
    expect(isLongLivedRenewalDue(inDays(59), undefined, NOW)).toBe(false)
  })

  test('honours a declared window', () => {
    expect(isLongLivedRenewalDue(inDays(10), 7, NOW)).toBe(false)
    expect(isLongLivedRenewalDue(inDays(5), 7, NOW)).toBe(true)
  })

  test('never renews an expired or expiry-less token', () => {
    expect(isLongLivedRenewalDue(inDays(-1), undefined, NOW)).toBe(false)
    expect(isLongLivedRenewalDue(undefined, undefined, NOW)).toBe(false)
  })
})
