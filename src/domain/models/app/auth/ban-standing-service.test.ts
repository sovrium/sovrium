/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { isBanInForce } from './ban-standing-service'

const NOW = Date.parse('2026-10-03T12:00:00.000Z')

describe('isBanInForce', () => {
  test('an account never banned, or unbanned, is not banned', () => {
    expect(isBanInForce(null, null, NOW)).toBe(false)
    expect(isBanInForce(undefined, undefined, NOW)).toBe(false)
    expect(isBanInForce(false, '2027-01-01T00:00:00.000Z', NOW)).toBe(false)
  })

  test('a ban with no end date holds', () => {
    expect(isBanInForce(true, null, NOW)).toBe(true)
    expect(isBanInForce(true, undefined, NOW)).toBe(true)
  })

  test('a ban holds until its end date, and is lifted once it has passed', () => {
    expect(isBanInForce(true, new Date('2026-10-04T00:00:00.000Z'), NOW)).toBe(true)
    expect(isBanInForce(true, '2026-10-04T00:00:00.000Z', NOW)).toBe(true)
    expect(isBanInForce(true, new Date('2026-10-02T00:00:00.000Z'), NOW)).toBe(false)
    expect(isBanInForce(true, Date.parse('2026-10-02T00:00:00.000Z'), NOW)).toBe(false)
    expect(isBanInForce(true, NOW, NOW)).toBe(false)
  })

  test('an end date that cannot be read keeps the ban', () => {
    expect(isBanInForce(true, 'not a date', NOW)).toBe(true)
    expect(isBanInForce(true, {}, NOW)).toBe(true)
  })
})
