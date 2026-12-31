/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { INTERRUPTED_RUN_ERROR } from './automation-run-outcome-service'
import {
  failureEmailThreshold,
  leadingFailureStreak,
  notifiableFailureIds,
  type StreakRun,
} from './failure-streak-service'

/** Runs newest first, one minute apart, from compact status codes. */
const runs = (...statuses: readonly string[]): readonly StreakRun[] =>
  statuses.map((status, index) => ({
    id: `r${index}`,
    status: status === 'interrupted' ? 'failed' : status,
    error:
      status === 'interrupted' ? INTERRUPTED_RUN_ERROR : status === 'failed' ? 'HTTP 502' : null,
    completedAt: new Date(Date.UTC(2026, 10, 4, 12, 0) - index * 60_000),
  }))

describe('failureEmailThreshold', () => {
  test('reads the declared threshold', () => {
    expect(
      failureEmailThreshold([{ name: 'poll', notify: { afterConsecutiveFailures: 3 } }], 'poll')
    ).toBe(3)
  })

  test('is 1 for an automation declaring none, or not found', () => {
    expect(failureEmailThreshold([{ name: 'poll' }], 'poll')).toBe(1)
    expect(failureEmailThreshold(undefined, 'poll')).toBe(1)
  })
})

describe('leadingFailureStreak', () => {
  test('counts the failures since the last completed run, and dates the first', () => {
    const history = runs('failed', 'exhausted', 'timed-out', 'completed', 'failed')
    expect(leadingFailureStreak(history)).toEqual({
      length: 3,
      firstFailedAt: history[2]!.completedAt,
    })
  })

  test('skips interrupted runs and runs completed with errors', () => {
    const history = runs('failed', 'interrupted', 'completed-with-errors', 'failed', 'completed')
    expect(leadingFailureStreak(history).length).toBe(2)
  })

  test('is zero right after a completed run', () => {
    expect(leadingFailureStreak(runs('completed', 'failed'))).toEqual({
      length: 0,
      firstFailedAt: undefined,
    })
  })
})

describe('notifiableFailureIds', () => {
  test('marks the failures that end a streak at least as long as the threshold', () => {
    // newest first: f f f c f f
    const history = runs('failed', 'failed', 'failed', 'completed', 'failed', 'failed')
    expect([...notifiableFailureIds(history, 3)]).toEqual(['r0'])
    expect([...notifiableFailureIds(history, 2)]).toEqual(['r0', 'r1', 'r4'])
  })

  test('a threshold of 1 makes every final failure notifiable', () => {
    expect([...notifiableFailureIds(runs('failed', 'completed', 'failed'), 1)]).toEqual([
      'r0',
      'r2',
    ])
  })

  test('an interrupted run neither counts nor breaks the streak', () => {
    expect([...notifiableFailureIds(runs('failed', 'interrupted', 'failed'), 2)]).toEqual(['r0'])
  })
})
