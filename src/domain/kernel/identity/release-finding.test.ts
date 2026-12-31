/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  findingAfter,
  isWithinTheDay,
  keptFindingAt,
  outlivesFailure,
  type ReleaseFinding,
} from './release-finding'
import type { ReleaseStatus } from './release-status'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR
const FOUND = Date.UTC(2026, 11, 8, 9, 30)
const LATER = FOUND + DAY

const versions = { current: '0.48.2', latest: '0.49.0' } as const
const ALERT: ReleaseStatus = {
  level: 'security-update',
  ...versions,
  advisories: [
    {
      id: 'GHSA-r7q2-4m8x-9vfc',
      severity: 'high',
      summary: 'Session cookie accepted after sign-out',
      url: 'https://github.com/sovrium/sovrium/security/advisories/GHSA-r7q2-4m8x-9vfc',
      fixedIn: '0.49.0',
    },
  ],
}
const OTHER_ALERT: ReleaseStatus = { ...ALERT, latest: '0.50.0' }
const UPDATE: ReleaseStatus = { level: 'update-available', ...versions }
const HALF_READ: ReleaseStatus = {
  ...UPDATE,
  latest: '0.50.0',
  advisoriesUnread: { kind: 'rate-limited', reset: undefined },
}
const UP_TO_DATE: ReleaseStatus = { level: 'up-to-date', current: '0.48.2', latest: '0.48.2' }
const UNKNOWN: ReleaseStatus = {
  level: 'unknown',
  current: '0.48.2',
  cause: { kind: 'latest-unread', failure: { kind: 'network' } },
}

const found = (status: ReleaseStatus, checkedAt = FOUND): ReleaseFinding => ({ status, checkedAt })

/** A finding a later check failed to answer. */
const stays = (status: ReleaseStatus) => ({ status, checkedAt: FOUND, checkFailedAt: LATER })

describe('findingAfter', () => {
  test('an alert stays whole through a check that failed or did not read the advisories', () => {
    for (const check of [UNKNOWN, HALF_READ]) {
      expect(findingAfter(found(ALERT), found(check, LATER))).toEqual(stays(ALERT))
    }
  })

  test('an alert gives way to a check that read both, whatever that found', () => {
    for (const check of [UP_TO_DATE, UPDATE, OTHER_ALERT]) {
      expect(findingAfter(found(ALERT), found(check, LATER))).toEqual(found(check, LATER))
    }
  })

  test('an update stays through a check that could not tell, and gives way to any answer', () => {
    expect(findingAfter(found(UPDATE), found(UNKNOWN, LATER))).toEqual(stays(UPDATE))
    expect(findingAfter(found(HALF_READ), found(UNKNOWN, LATER))).toEqual(stays(HALF_READ))
    for (const check of [UP_TO_DATE, UPDATE, HALF_READ, ALERT]) {
      expect(findingAfter(found(UPDATE), found(check, LATER))).toEqual(found(check, LATER))
    }
  })

  test('up to date and unknown never stay, and nothing before is no obstacle', () => {
    for (const earlier of [found(UP_TO_DATE), found(UNKNOWN), undefined]) {
      expect(findingAfter(earlier, found(UNKNOWN, LATER))).toEqual(found(UNKNOWN, LATER))
    }
  })

  test('the failure moves with each further one, and goes with the next answer', () => {
    const once = findingAfter(found(ALERT), found(UNKNOWN, LATER))
    const twice = findingAfter(once, found(HALF_READ, LATER + DAY))
    expect(twice).toEqual({ status: ALERT, checkedAt: FOUND, checkFailedAt: LATER + DAY })
    const answered = findingAfter(twice, found(ALERT, LATER + 2 * DAY))
    expect(answered).toEqual(found(ALERT, LATER + 2 * DAY))
  })

  test('another engine version starts from nothing', () => {
    const upgraded = found({ ...UNKNOWN, current: '0.49.0' }, LATER)
    expect(findingAfter(found(ALERT), upgraded)).toEqual(upgraded)
  })

  test('a failure is never dated before the finding, a clock set back included', () => {
    expect(findingAfter(found(ALERT), found(UNKNOWN, FOUND - HOUR))).toEqual(found(ALERT))
  })
})

describe('keptFindingAt', () => {
  const nineDaysOn = FOUND + 9 * DAY

  test('an alert and an update are known however old, with no failure of their own', () => {
    for (const status of [ALERT, UPDATE]) {
      expect(keptFindingAt(found(status), FOUND, nineDaysOn)).toEqual(found(status))
      expect(keptFindingAt(found(status), undefined, nineDaysOn)).toEqual(found(status))
    }
  })

  test('a later check that did not answer is dated beside them', () => {
    expect(keptFindingAt(found(ALERT), LATER, nineDaysOn)).toEqual({
      status: ALERT,
      checkedAt: FOUND,
      checkFailedAt: LATER,
    })
  })

  test('up to date and unknown are known within the day only', () => {
    for (const status of [UP_TO_DATE, UNKNOWN]) {
      expect(keptFindingAt(found(status), FOUND, FOUND + DAY - 1)).toEqual(found(status))
      expect(keptFindingAt(found(status), FOUND, FOUND + DAY)).toBeUndefined()
      expect(keptFindingAt(found(status), FOUND + HOUR, FOUND + 2 * HOUR)).toBeUndefined()
    }
  })
})

describe('the day and what outlives it', () => {
  test('a day is 24 hours from the check, and never starts in the future', () => {
    expect(isWithinTheDay(FOUND, FOUND)).toBe(true)
    expect(isWithinTheDay(FOUND, FOUND + DAY - 1)).toBe(true)
    expect(isWithinTheDay(FOUND, FOUND + DAY)).toBe(false)
    expect(isWithinTheDay(FOUND + 1, FOUND)).toBe(false)
    expect(isWithinTheDay(undefined, FOUND)).toBe(false)
  })

  test('only bad news outlives a failed check', () => {
    expect([ALERT, UPDATE, HALF_READ].every((status) => outlivesFailure(found(status)))).toBe(true)
    expect([UP_TO_DATE, UNKNOWN].some((status) => outlivesFailure(found(status)))).toBe(false)
  })
})
