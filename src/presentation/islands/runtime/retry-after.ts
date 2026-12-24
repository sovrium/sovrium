/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The longest a read waits on a busy answer before asking again. Longer than
 * any wait the engine asks for itself (a minute), so a `Retry-After` the
 * instance or a proxy in front of it names is honoured as given, and short
 * enough that the browser's timer cannot overflow (about 24 days) and fire at
 * once.
 */
export const MAX_READ_WAIT_S = 3600

/**
 * The whole seconds a `Retry-After` value asks for, whether it names a number
 * of seconds or an HTTP date, and never more than `cap`. `0` when it asks for
 * no wait: absent, unreadable, negative, or a date already passed. One reader
 * for the reads and the writes of a page, which differ only in their cap. Kept
 * out of `query-client.ts`, which every page loads: only the islands that
 * show a refusal pay for it.
 */
export const retryAfterSeconds = (value: unknown, cap: number): number => {
  const given = Number(value)
  const seconds = Number.isNaN(given) ? (Date.parse(String(value)) - Date.now()) / 1000 : given
  return seconds > 0 ? Math.min(cap, Math.ceil(seconds)) : 0
}

/**
 * The seconds a read answered busy was told to wait (`503` with
 * `Retry-After`, seconds or a date, carried on its error's `cause`), at most
 * {@link MAX_READ_WAIT_S}, else `0`: a `503` without the header, or with one
 * asking for no wait, is a fault, not the instance's busy answer.
 */
export const busySeconds = (error: unknown): number => {
  const cause = (error as { readonly cause?: { status?: unknown; retryAfter?: unknown } })?.cause
  return cause?.status === 503 ? retryAfterSeconds(cause.retryAfter, MAX_READ_WAIT_S) : 0
}
