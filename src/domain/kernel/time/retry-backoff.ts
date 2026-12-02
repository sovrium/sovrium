/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one wait between two attempts of a failed call: exponential backoff with
 * full jitter.
 *
 * Retry `n` (1 for the first retry, so the call's second attempt) may wait up
 * to `min(60 s, 1 s × 2^(n−1))`: 1 s, 2 s, 4 s … 60 s. The wait itself is a
 * random share of that bound, from nothing to all of it, so callers that failed
 * together do not all come back together. An automation step and a webhook
 * delivery share this curve; a `Retry-After` the answer carried replaces it
 * (the caller decides that, not this module).
 *
 * A development server can ask for every wait to be its whole bound
 * (`SOVRIUM_DEV_RETRY_DELAY=max`), which is how a test asserts the curve from
 * below as well as from above.
 *
 * Pure: the random source is a parameter.
 */

/** The bound of the first retry. */
export const RETRY_BASE_DELAY_MS = 1000

/** The bound no retry's wait goes past, however many came before it. */
export const RETRY_MAX_DELAY_MS = 60_000

/** `jitter`: a random share of the bound (every deployed instance); `max`: the whole bound. */
export type RetryDelayMode = 'jitter' | 'max'

/** The longest wait before retry `retryNumber` (1-based). */
export const retryDelayBoundMs = (retryNumber: number): number =>
  Math.min(RETRY_MAX_DELAY_MS, RETRY_BASE_DELAY_MS * 2 ** Math.max(0, retryNumber - 1))

/**
 * The wait before retry `retryNumber` (1-based), in whole milliseconds.
 *
 * @param random - a number in `[0, 1)`; `Math.random` at the edge, fixed in a test.
 */
export const retryDelayMs = (
  retryNumber: number,
  mode: RetryDelayMode,
  random: () => number
): number => {
  const bound = retryDelayBoundMs(retryNumber)
  if (mode === 'max') return bound
  return Math.round(Math.min(1, Math.max(0, random())) * bound)
}
