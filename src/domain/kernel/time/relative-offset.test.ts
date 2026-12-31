/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { relativeOffset } from './relative-offset'

const SECOND = 1000
const MINUTE = 60 * SECOND
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

describe('relativeOffset', () => {
  test('under a minute is a zero count, never a negative zero', () => {
    expect(relativeOffset(-30 * SECOND)).toEqual({ count: 0, unit: 'minute' })
    expect(Object.is(relativeOffset(-30 * SECOND).count, -0)).toBe(false)
    expect(relativeOffset(0)).toEqual({ count: 0, unit: 'minute' })
  })

  test('picks the largest unit holding a whole one, truncated toward zero', () => {
    expect(relativeOffset(-(5 * MINUTE + 50 * SECOND))).toEqual({ count: -5, unit: 'minute' })
    expect(relativeOffset(3 * HOUR + 59 * MINUTE)).toEqual({ count: 3, unit: 'hour' })
    expect(relativeOffset(-26 * HOUR)).toEqual({ count: -1, unit: 'day' })
    expect(relativeOffset(3 * DAY + HOUR)).toEqual({ count: 3, unit: 'day' })
  })

  test('the unit boundaries belong to the larger unit', () => {
    expect(relativeOffset(HOUR)).toEqual({ count: 1, unit: 'hour' })
    expect(relativeOffset(-DAY)).toEqual({ count: -1, unit: 'day' })
  })
})
