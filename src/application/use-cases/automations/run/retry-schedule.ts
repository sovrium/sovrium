/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The retry policy of the automation run loop: the normalised retry config,
 * the rule picking an action's own config over its automation's, and what
 * follows one failed attempt — another attempt after which wait, or none.
 *
 * Every retry waits on one curve, exponential backoff with full jitter
 * (`@/domain/kernel/time/retry-backoff`): attempt `n` (`n ≥ 2`) starts after a
 * random share of `min(60 s, 1 s × 2^(n−2))`. A `429` or `503` that names a
 * `Retry-After` is waited exactly that long instead, unless the wait would end
 * past the run's deadline, in which case the step stops there.
 */

import { retryDelayMs, type RetryDelayMode } from '@/domain/kernel/time/retry-backoff'

/** Normalised retry config: how many attempts in all, the first one included. */
export interface ResolvedRetryConfig {
  readonly maxAttempts: number
}

/** How the waits of one run are drawn: the mode the server runs in, and the random source. */
export interface RetryWaitPolicy {
  readonly mode: RetryDelayMode
  /** A number in `[0, 1)`; `Math.random` at the edge, fixed in a test. */
  readonly random: () => number
}

/** What follows a failed attempt worth another try. */
export type StepRetryDecision =
  { readonly _tag: 'Stop' } | { readonly _tag: 'Wait'; readonly delayMs: number }

const STOP: StepRetryDecision = { _tag: 'Stop' }

/**
 * Decide what follows a failed, transient attempt.
 *
 * - The last attempt allowed is followed by nothing: no wait is spent after it.
 * - A `Retry-After` (`retryAfterMs`) is waited exactly, never on top of the
 *   curve; when it would end after `deadlineAt` the step stops at once, with
 *   the failure it answered.
 * - Otherwise the wait is the curve's, for the retry this would be (the failed
 *   attempt's number: attempt 1 failing asks for the first retry).
 *
 * Pure given its input.
 */
export const decideStepRetry = (input: {
  readonly attempt: number
  readonly maxAttempts: number
  readonly retryAfterMs: number | undefined
  readonly now: number
  readonly deadlineAt: number | undefined
  readonly policy: RetryWaitPolicy
}): StepRetryDecision => {
  if (input.attempt >= input.maxAttempts) return STOP
  if (input.retryAfterMs !== undefined) {
    const endsLate =
      input.deadlineAt !== undefined && input.now + input.retryAfterMs > input.deadlineAt
    return endsLate ? STOP : { _tag: 'Wait', delayMs: input.retryAfterMs }
  }
  return {
    _tag: 'Wait',
    delayMs: retryDelayMs(input.attempt, input.policy.mode, input.policy.random),
  }
}

/**
 * Coerce a raw `retry` object (from `automation.retry` or `action.retry`)
 * into the {@link ResolvedRetryConfig} shape, or undefined if the input is
 * not a usable retry config. `maxAttempts` is the only field read.
 */
export const toResolvedRetry = (raw: unknown): ResolvedRetryConfig | undefined => {
  if (raw === null || typeof raw !== 'object') return undefined
  const r = raw as Record<string, unknown>
  const maxAttempts = typeof r['maxAttempts'] === 'number' ? r['maxAttempts'] : undefined
  if (maxAttempts === undefined || !Number.isFinite(maxAttempts) || maxAttempts < 1) {
    return undefined
  }
  return { maxAttempts: Math.floor(maxAttempts) }
}

/**
 * Resolve the retry policy for one action: a per-action `retry` REPLACES the
 * automation-level one; falling back to the automation-level config when the
 * action does not declare its own. Returns undefined when neither is set.
 */
export const resolveRetryForAction = (
  rawAction: Readonly<Record<string, unknown>>,
  automationRetry: ResolvedRetryConfig | undefined
): ResolvedRetryConfig | undefined => {
  const actionRetry = toResolvedRetry(rawAction['retry'])
  return actionRetry ?? automationRetry
}
