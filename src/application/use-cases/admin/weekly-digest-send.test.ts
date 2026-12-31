/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { resolveDigestPeriod } from './weekly-digest-send'

const now = new Date('2026-09-25T08:00:00.000Z')

describe('resolveDigestPeriod', () => {
  test('with no earlier summary, the period is the seven days that end now', () => {
    expect(resolveDigestPeriod(undefined, now)).toEqual({
      from: new Date('2026-09-18T08:00:00.000Z'),
      to: now,
    })
  })

  test('otherwise it starts exactly where the last summary ended, however long ago', () => {
    const periodEnd = new Date('2026-09-10T23:30:00.000Z')
    expect(resolveDigestPeriod({ periodEnd }, now)).toEqual({ from: periodEnd, to: now })
  })

  test('a last summary ending after now never yields a period that ends before it starts', () => {
    const periodEnd = new Date('2026-09-25T08:00:05.000Z')
    const period = resolveDigestPeriod({ periodEnd }, now)
    expect(period.from.getTime()).toBeLessThanOrEqual(period.to.getTime())
  })

  test('an unreadable last period end gives a finite baseline week, never NaN', () => {
    const period = resolveDigestPeriod({ periodEnd: new Date(Number.NaN) }, now)
    expect(period).toEqual({ from: new Date('2026-09-18T08:00:00.000Z'), to: now })
    expect(Number.isFinite(period.from.getTime())).toBe(true)
    expect(() => period.from.toISOString()).not.toThrow()
  })
})
