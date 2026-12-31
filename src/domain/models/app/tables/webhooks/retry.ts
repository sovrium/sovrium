/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { isBusyStatus, parseRetryAfterMs } from '@/domain/kernel/time/busy-retry-delay'
import { retryDelayMs, type RetryDelayMode } from '@/domain/kernel/time/retry-backoff'

// ─── Webhook Retry Policy ───────────────────────────────────────────────────

/** The most retries one delivery may make after its first attempt. */
const MAX_RETRY_ATTEMPTS = 10

/**
 * Webhook retry configuration for failed deliveries.
 *
 * Only how hard to try is configured: at most ten retries. How long each
 * retry waits is the engine's, the one curve of {@link computeRetryDelay}.
 *
 * @example
 * ```typescript
 * { maxAttempts: 5 }
 * ```
 */
export const WebhookRetrySchema = Schema.Struct({
  /** Number of retry attempts after initial failure, 0 to 10. 0 disables retries. Default: 3. */
  maxAttempts: Schema.Finite.pipe(
    Schema.annotate({
      title: 'Max Attempts',
      description:
        'Number of retry attempts after the initial delivery failure, from 0 (no retries) to 10. Required once a `retry` block is present; 3 is what applies when the whole block is omitted. A value above 10 is refused when the config is validated. Each retry waits a random share of one, two, four… up to sixty seconds, or the `Retry-After` a busy receiver names (at most one hour).',
      defaultNote: '3, when `retry` is omitted entirely',
    }),
    Schema.check(
      Schema.isInt(),
      Schema.isGreaterThanOrEqualTo(0),
      Schema.isLessThanOrEqualTo(MAX_RETRY_ATTEMPTS)
    )
  ),
}).pipe(
  Schema.annotate({
    identifier: 'WebhookRetry',
    title: 'Webhook Retry Policy',
    description: 'Retry configuration for failed webhook deliveries.',
  })
)

/** @public */
export type WebhookRetry = Schema.Schema.Type<typeof WebhookRetrySchema>

// ─── Retry Policy Resolution ────────────────────────────────────────────────

/** Default number of retry attempts when `retry` is omitted. */
const DEFAULT_MAX_ATTEMPTS = 3

/** The longest `Retry-After` a delivery waits; a receiver asking for more waits this long. */
export const WEBHOOK_RETRY_AFTER_MAX_MS = 3_600_000

/** The one backoff a delivery's retries follow, as the delivery log names it. */
export const WEBHOOK_RETRY_STRATEGY = 'exponential'

/**
 * A fully-resolved retry policy, produced by {@link resolveRetryPolicy} from an
 * optional {@link WebhookRetry} config. How long each retry waits is not part
 * of it: every delivery follows the one curve of {@link computeRetryDelay}.
 *
 * @public
 */
export interface ResolvedRetryPolicy {
  /** Retry attempts after the initial delivery (0 = no retries). */
  readonly maxAttempts: number
}

/**
 * Resolve an optional webhook retry config into a concrete policy: 3 retries
 * when `retry` is omitted.
 *
 * Pure function — no side effects, deterministic.
 *
 * @public
 */
export const resolveRetryPolicy = (retry: WebhookRetry | undefined): ResolvedRetryPolicy => ({
  maxAttempts: retry?.maxAttempts ?? DEFAULT_MAX_ATTEMPTS,
})

/**
 * The delay in milliseconds before retry `retryNumber` of a delivery (1-based:
 * 1 = first retry, 2 = second retry, ...).
 *
 * A `429` or `503` whose `Retry-After` reads as a wait is waited exactly that
 * long, at most {@link WEBHOOK_RETRY_AFTER_MAX_MS}. Any other failure waits a
 * random share of `min(60 s, 1 s × 2^(retryNumber−1))`: exponential backoff
 * with full jitter, the whole bound in `max` mode.
 *
 * Pure function — the clock and the random source are parameters.
 *
 * @public
 */
export const computeRetryDelay = (input: {
  readonly retryNumber: number
  readonly httpStatus: number | undefined
  readonly retryAfter: string | undefined
  readonly now: number
  readonly mode: RetryDelayMode
  readonly random: () => number
}): number => {
  const asked =
    input.httpStatus !== undefined && isBusyStatus(input.httpStatus)
      ? parseRetryAfterMs(input.retryAfter, input.now)
      : undefined
  return asked === undefined
    ? retryDelayMs(input.retryNumber, input.mode, input.random)
    : Math.min(asked, WEBHOOK_RETRY_AFTER_MAX_MS)
}
