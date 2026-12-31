/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import {
  decideStepRetry,
  resolveRetryForAction,
  toResolvedRetry,
  type RetryWaitPolicy,
  type StepRetryDecision,
} from './retry-schedule'

/**
 * What follows a failed, transient attempt of an automation step.
 *
 * The literals below ARE the contract: attempt `n` (`n ≥ 2`) waits a random
 * share of `min(60 s, 1 s × 2^(n−2))`; a `Retry-After` replaces that wait,
 * unless it would end past the run's deadline; nothing is waited after the
 * last attempt.
 */

const half: RetryWaitPolicy = { mode: 'jitter', random: () => 0.5 }
const max: RetryWaitPolicy = { mode: 'max', random: () => 0 }

const decide = (input: {
  readonly attempt: number
  readonly maxAttempts?: number
  readonly retryAfterMs?: number
  readonly deadlineAt?: number
  readonly policy?: RetryWaitPolicy
}): StepRetryDecision =>
  decideStepRetry({
    attempt: input.attempt,
    maxAttempts: input.maxAttempts ?? 10,
    retryAfterMs: input.retryAfterMs,
    now: 1_000_000,
    deadlineAt: input.deadlineAt,
    policy: input.policy ?? half,
  })

const waits = (policy: RetryWaitPolicy, maxAttempts: number): readonly (number | 'stop')[] =>
  Array.from({ length: maxAttempts }, (_, index) => {
    const decision = decide({ attempt: index + 1, maxAttempts, policy })
    return decision._tag === 'Wait' ? decision.delayMs : 'stop'
  })

describe('the backoff curve of a step', () => {
  test('max waits the whole bound: 1 s, 2 s, 4 s, then stop after the last attempt', () => {
    expect(waits(max, 4)).toEqual([1000, 2000, 4000, 'stop'])
  })

  test('the bound stops growing at 60 s', () => {
    expect(waits(max, 10)).toEqual([
      1000,
      2000,
      4000,
      8000,
      16_000,
      32_000,
      60_000,
      60_000,
      60_000,
      'stop',
    ])
  })

  test('jitter takes the random share of each bound', () => {
    expect(waits(half, 4)).toEqual([500, 1000, 2000, 'stop'])
    expect(waits({ mode: 'jitter', random: () => 0 }, 3)).toEqual([0, 0, 'stop'])
  })

  test('one attempt in all never waits', () => {
    expect(waits(max, 1)).toEqual(['stop'])
  })
})

describe('Retry-After replaces the curve', () => {
  test('the wait asked is waited exactly, not added to the curve', () => {
    expect(decide({ attempt: 1, retryAfterMs: 2000, policy: max })).toEqual({
      _tag: 'Wait',
      delayMs: 2000,
    })
  })

  test('a wait far past 30 s is honoured when the deadline allows it', () => {
    expect(decide({ attempt: 1, retryAfterMs: 120_000, deadlineAt: 1_000_000 + 900_000 })).toEqual({
      _tag: 'Wait',
      delayMs: 120_000,
    })
  })

  test('a wait that would end past the deadline stops the step at once', () => {
    expect(decide({ attempt: 1, retryAfterMs: 20_000, deadlineAt: 1_000_000 + 5000 })).toEqual({
      _tag: 'Stop',
    })
  })

  test('a wait that ends exactly at the deadline is still waited', () => {
    expect(decide({ attempt: 1, retryAfterMs: 5000, deadlineAt: 1_000_000 + 5000 })).toEqual({
      _tag: 'Wait',
      delayMs: 5000,
    })
  })

  test('the last attempt waits for nothing, whatever it was asked', () => {
    expect(decide({ attempt: 3, maxAttempts: 3, retryAfterMs: 1000 })).toEqual({ _tag: 'Stop' })
  })
})

describe('toResolvedRetry', () => {
  test('reads maxAttempts only, floored', () => {
    expect(toResolvedRetry({ maxAttempts: 3, delayMs: 200, strategy: 'fixed' })).toEqual({
      maxAttempts: 3,
    })
    expect(toResolvedRetry({ maxAttempts: 3.9 })?.maxAttempts).toBe(3)
  })

  test('a non-retry config is rejected', () => {
    expect(toResolvedRetry(undefined)).toBeUndefined()
    expect(toResolvedRetry({ delayMs: 100 })).toBeUndefined()
    expect(toResolvedRetry({ maxAttempts: 0 })).toBeUndefined()
  })

  test("an action's own retry replaces the automation's", () => {
    expect(resolveRetryForAction({ retry: { maxAttempts: 5 } }, { maxAttempts: 2 })).toEqual({
      maxAttempts: 5,
    })
    expect(resolveRetryForAction({}, { maxAttempts: 2 })).toEqual({ maxAttempts: 2 })
    expect(resolveRetryForAction({}, undefined)).toBeUndefined()
  })
})
