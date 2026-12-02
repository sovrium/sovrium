/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Cause, Effect } from 'effect'
import { StorageError } from '@/application/ports/services/storage-service'

/** Any failure a storage driver raises, as the port's one error. */
export const toStorageError = (cause: unknown): StorageError => new StorageError({ cause })

/**
 * One call into a storage driver: a thunk of a Promise (the local disk and the
 * database drivers), or an Effect whose error channel holds the driver's own
 * failure (the S3 adapter, which runs in the caller's fiber so the request's
 * span and interruption reach it).
 */
export type DriverCall<A> = (() => Promise<A>) | Effect.Effect<A, unknown>

const isDriverEffect = <A>(run: DriverCall<A>): run is Effect.Effect<A, unknown> =>
  Effect.isEffect(run)

/** A driver call that may fail, with the failure as a `StorageError` carrying it. */
export const attemptStorage = <A>(run: DriverCall<A>): Effect.Effect<A, StorageError> =>
  isDriverEffect(run)
    ? Effect.mapError(run, toStorageError)
    : Effect.tryPromise({ try: run, catch: toStorageError })

/** `error` and the errors along its `cause` chain, at most five deep. */
export const causeChainOf = (error: unknown): readonly unknown[] => {
  const chain = (value: unknown, depth: number): readonly unknown[] =>
    depth > 4 || value === null || typeof value !== 'object'
      ? []
      : [value, ...chain((value as { readonly cause?: unknown }).cause, depth + 1)]
  return chain(error, 0)
}

/**
 * The store's error as a log may name it: the first error CODE along the cause
 * chain (`EISDIR`, `AccessDenied`), else the error's class name. Never the
 * message: on a local disk it carries the file's path, and so the file name.
 */
export const storeErrorLabel = (error: unknown): string => {
  const links = causeChainOf(error)
  const code = links
    .map((link) => (link as { readonly code?: unknown }).code)
    .find((value): value is string => typeof value === 'string' && value.length > 0)
  if (code !== undefined) return code
  const name = links
    .map((link) => (link as { readonly name?: unknown }).name)
    .findLast((value): value is string => typeof value === 'string' && value.length > 0)
  return name ?? 'unknown error'
}

/** The store's error code of a failed storage step's cause, as {@link storeErrorLabel} names it. */
export const storeCodeOf = (cause: Cause.Cause<unknown>): string =>
  storeErrorLabel(Cause.squash(cause))

/**
 * Run `effect` for what it does, never for its answer: a failure is handed to
 * `log` with its cause, and only then dropped. For a step whose caller already
 * answers for itself (a release, a discard, a clear, a housekeeping sweep);
 * each caller states at its call why its failure may be dropped there.
 */
export const logThenSwallow =
  (log: (cause: Cause.Cause<unknown>) => void) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<void, never, R> =>
    effect.pipe(
      Effect.tapCause((cause) => Effect.sync(() => log(cause))),
      // effect-swallow: the cause was handed to `log` just above, and every caller states at its call why its failure may be dropped.
      Effect.ignore
    )
