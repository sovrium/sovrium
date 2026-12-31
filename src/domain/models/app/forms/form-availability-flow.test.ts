/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  evaluateAvailabilityWindow,
  isDraftForm,
  judgeTimedRequest,
  timeLimitAmount,
  timeLimitMillis,
  timedFormNames,
} from './form-availability-flow'

const NOW = Date.parse('2026-05-22T12:00:00Z')

describe('evaluateAvailabilityWindow', () => {
  test('returns open when availability is undefined', () => {
    expect(evaluateAvailabilityWindow(undefined, NOW)).toEqual({ kind: 'open' })
  })

  test('returns open when no window fields are set', () => {
    expect(evaluateAvailabilityWindow({ maxSubmissions: 5 }, NOW)).toEqual({ kind: 'open' })
  })

  test('returns not-yet-open when now is before opensAt', () => {
    const opensAt = '2099-01-01T00:00:00Z'
    expect(evaluateAvailabilityWindow({ opensAt }, NOW)).toEqual({ kind: 'not-yet-open', opensAt })
  })

  test('returns open when now is at or after opensAt', () => {
    expect(evaluateAvailabilityWindow({ opensAt: '2020-01-01T00:00:00Z' }, NOW)).toEqual({
      kind: 'open',
    })
  })

  test('returns closed when now is at or after closesAt', () => {
    const closedAt = '1999-01-01T00:00:00Z'
    expect(evaluateAvailabilityWindow({ closesAt: closedAt }, NOW)).toEqual({
      kind: 'closed',
      closedAt,
    })
  })

  test('returns open when now is before closesAt', () => {
    expect(evaluateAvailabilityWindow({ closesAt: '2099-01-01T00:00:00Z' }, NOW)).toEqual({
      kind: 'open',
    })
  })

  test('returns open when now is inside the [opensAt, closesAt) window', () => {
    expect(
      evaluateAvailabilityWindow(
        { opensAt: '2020-01-01T00:00:00Z', closesAt: '2099-01-01T00:00:00Z' },
        NOW
      )
    ).toEqual({ kind: 'open' })
  })

  test('opensAt is checked before closesAt (not-yet-open wins)', () => {
    // Defensive: schema rejects opensAt >= closesAt, but the evaluator must
    // still report not-yet-open first if both were somehow violated.
    const opensAt = '2099-01-01T00:00:00Z'
    expect(evaluateAvailabilityWindow({ opensAt, closesAt: '1999-01-01T00:00:00Z' }, NOW)).toEqual({
      kind: 'not-yet-open',
      opensAt,
    })
  })

  test('treats an unparseable opensAt as no constraint', () => {
    expect(evaluateAvailabilityWindow({ opensAt: 'not-a-date' }, NOW)).toEqual({ kind: 'open' })
  })

  test('treats an unparseable closesAt as no constraint', () => {
    expect(evaluateAvailabilityWindow({ closesAt: 'not-a-date' }, NOW)).toEqual({ kind: 'open' })
  })

  test('boundary: now exactly at opensAt is open', () => {
    const opensAt = '2026-05-22T12:00:00Z'
    expect(evaluateAvailabilityWindow({ opensAt }, NOW)).toEqual({ kind: 'open' })
  })

  test('boundary: now exactly at closesAt is closed', () => {
    const closesAt = '2026-05-22T12:00:00Z'
    expect(evaluateAvailabilityWindow({ closesAt }, NOW)).toEqual({
      kind: 'closed',
      closedAt: closesAt,
    })
  })
})

describe('isDraftForm', () => {
  test('is true only for availability.draft: true', () => {
    expect(isDraftForm({ availability: { draft: true } })).toBe(true)
    expect(isDraftForm({ availability: { draft: false } })).toBe(false)
    expect(isDraftForm({ availability: {} })).toBe(false)
    expect(isDraftForm({})).toBe(false)
  })
})

describe('time limit', () => {
  test('timeLimitMillis reads minutes and hours', () => {
    expect(timeLimitMillis('20m')).toBe(1_200_000)
    expect(timeLimitMillis('2h')).toBe(7_200_000)
    expect(timeLimitMillis(undefined)).toBeUndefined()
    expect(timeLimitMillis('soon')).toBeUndefined()
  })

  test('judgeTimedRequest refuses no start and a late request, and says when the limit is reached', () => {
    const minute = 60_000
    expect(judgeTimedRequest(undefined, minute, 0)).toEqual({ kind: 'refused' })
    expect(judgeTimedRequest(0, minute, 40_000)).toEqual({ kind: 'open', reached: false })
    expect(judgeTimedRequest(0, minute, 70_000)).toEqual({ kind: 'open', reached: true })
    expect(judgeTimedRequest(0, minute, 90_000)).toEqual({ kind: 'open', reached: true })
    expect(judgeTimedRequest(0, minute, 90_001)).toEqual({ kind: 'refused' })
  })

  test('timeLimitAmount words whole hours as hours', () => {
    expect(timeLimitAmount(1_200_000)).toEqual({ amount: 20, unit: 'minute' })
    expect(timeLimitAmount(7_200_000)).toEqual({ amount: 2, unit: 'hour' })
    expect(timeLimitAmount(5_400_000)).toEqual({ amount: 90, unit: 'minute' })
  })
})

describe('timedFormNames', () => {
  test('names the declared forms with a time limit, and only those', () => {
    expect(
      timedFormNames([
        { name: 'entry-quiz', availability: { timeLimit: '20m' } },
        { name: 'contact' },
        { name: 'survey', availability: {} },
        { name: 'exam', availability: { timeLimit: '2h' } },
      ])
    ).toEqual(['entry-quiz', 'exam'])
    expect(timedFormNames([])).toEqual([])
  })
})
