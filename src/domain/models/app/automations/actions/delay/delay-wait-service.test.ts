/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  MAX_DELAY_MS,
  PARK_THRESHOLD_MS,
  declaresParkingDelay,
  parseDelayDurationMs,
  resolveUntilInstantMs,
} from './delay-wait-service'

describe('parseDelayDurationMs', () => {
  test('reads each unit', () => {
    expect(parseDelayDurationMs('250ms')).toBe(250)
    expect(parseDelayDurationMs('30s')).toBe(30_000)
    expect(parseDelayDurationMs('5m')).toBe(300_000)
    expect(parseDelayDurationMs('24h')).toBe(86_400_000)
    expect(parseDelayDurationMs('90d')).toBe(MAX_DELAY_MS)
  })

  test('reads a year as 365 days, which is past the longest wait', () => {
    expect(parseDelayDurationMs('1y')).toBe(365 * 86_400_000)
    expect(parseDelayDurationMs('1y')).toBeGreaterThan(MAX_DELAY_MS)
  })

  test('a malformed or absent value is no wait at all', () => {
    expect(parseDelayDurationMs('soon')).toBe(0)
    expect(parseDelayDurationMs(undefined)).toBe(0)
    expect(parseDelayDurationMs(60)).toBe(0)
  })

  test('one minute is the most a wait sleeps in place', () => {
    expect(parseDelayDurationMs('1m')).toBe(PARK_THRESHOLD_MS)
  })
})

describe('resolveUntilInstantMs', () => {
  test('an instant with an offset or Z is that instant, whatever the zone', () => {
    expect(resolveUntilInstantMs('2026-11-07T09:00:00Z', 'Asia/Tokyo')).toBe(
      Date.parse('2026-11-07T09:00:00Z')
    )
    expect(resolveUntilInstantMs('2026-11-07T09:00:00+02:00', 'UTC')).toBe(
      Date.parse('2026-11-07T07:00:00Z')
    )
  })

  test('a date-time without an offset is wall-clock time in the operator zone', () => {
    expect(resolveUntilInstantMs('2026-11-07T09:00', 'Asia/Tokyo')).toBe(
      Date.parse('2026-11-07T00:00:00Z')
    )
    expect(resolveUntilInstantMs('2026-07-01T09:00', 'Europe/Paris')).toBe(
      Date.parse('2026-07-01T07:00:00Z')
    )
  })

  test('a bare date is its midnight in the operator zone', () => {
    expect(resolveUntilInstantMs('2026-11-07', 'Asia/Tokyo')).toBe(
      Date.parse('2026-11-06T15:00:00Z')
    )
    expect(resolveUntilInstantMs('2026-11-07', 'UTC')).toBe(Date.parse('2026-11-07T00:00:00Z'))
  })

  test('text that names no instant answers nothing', () => {
    expect(resolveUntilInstantMs('', 'UTC')).toBeUndefined()
    expect(resolveUntilInstantMs('next tuesday', 'UTC')).toBeUndefined()
  })
})

describe('declaresParkingDelay', () => {
  const wait = { name: 'w', type: 'delay', operator: 'wait', props: { duration: '1h' } }

  test('a top-level wait, or one nested in a loop or a path, needs the sweep', () => {
    expect(declaresParkingDelay({ automations: [{ actions: [wait] }] })).toBe(true)
    const loop = { type: 'loop', operator: 'each', props: { actions: [wait] } }
    expect(declaresParkingDelay({ automations: [{ actions: [loop] }] })).toBe(true)
    const path = { type: 'path', operator: 'branch', props: { paths: [{ actions: [wait] }] } }
    expect(declaresParkingDelay({ automations: [{ actions: [path] }] })).toBe(true)
  })

  test('a webhook delay needs it only with a timeout, a queue never', () => {
    const hook = { type: 'delay', operator: 'webhook', props: {} }
    expect(declaresParkingDelay({ automations: [{ actions: [hook] }] })).toBe(false)
    const timed = { ...hook, props: { timeout: '2h' } }
    expect(declaresParkingDelay({ automations: [{ actions: [timed] }] })).toBe(true)
    const queue = { type: 'delay', operator: 'queue', props: { interval: '1s' } }
    expect(declaresParkingDelay({ automations: [{ actions: [queue] }] })).toBe(false)
  })

  test('a reusable action template counts too; an app with no delay does not', () => {
    expect(declaresParkingDelay({ actions: [{ name: 't', action: wait }] })).toBe(true)
    expect(declaresParkingDelay({ automations: [{ actions: [{ type: 'code' }] }] })).toBe(false)
    expect(declaresParkingDelay({})).toBe(false)
  })
})
