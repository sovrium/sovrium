/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Data } from 'effect'

/**
 * A deadline expired with an object-store request still in flight.
 *
 * Tagged rather than a bare `Error` so it stays distinguishable from a
 * rejection the object store itself produced once it reaches a caller's
 * `catch`: everything else on the S3 adapter's error channel is the peer's own
 * value, passed through untouched, and this is the one failure Sovrium
 * invented. The adapter raises it (`infrastructure/storage/s3-call-policy.ts`);
 * the upload routes and the owed-delete ledger read it through
 * {@link isAbandonedS3Request}.
 */
export class S3TimeoutError extends Data.TaggedError('S3TimeoutError')<{
  readonly operation: string
  readonly timeoutMs: number
  readonly message: string
  readonly cause?: unknown
}> {}

/** `error` and the errors along its `cause` chain, at most five deep. */
export const causeChainOf = (error: unknown): readonly unknown[] => {
  const chain = (value: unknown, depth: number): readonly unknown[] =>
    depth > 4 || value === null || typeof value !== 'object'
      ? []
      : [value, ...chain((value as { readonly cause?: unknown }).cause, depth + 1)]
  return chain(error, 0)
}

/**
 * Whether a failure, anywhere along its cause chain, is a deadline that gave
 * up on a request still in flight: an {@link S3TimeoutError}, or the abort of
 * a `withFetchTimeout` request. Such a request may still reach the store.
 */
export const isAbandonedS3Request = (error: unknown): boolean =>
  causeChainOf(error).some((link) => {
    const { _tag, name } = link as { readonly _tag?: unknown; readonly name?: unknown }
    return _tag === 'S3TimeoutError' || name === 'AbortError' || name === 'TimeoutError'
  })
