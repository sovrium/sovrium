/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { AsyncLocalStorage } from 'node:async_hooks'

/**
 * Where the reads of the work in progress may go, decided once per request,
 * and whether that request has written.
 *
 * A read-only statement may be answered by a healthy read replica only inside
 * a request the routing admitted (`replica-read-routing.ts`), until that
 * request writes: once it has written, the rest of it reads the primary, and
 * it is answered with the read-your-writes marker. Once the request has been
 * answered, work it started that outlives it (a background run, a deferred
 * event, a cache it fills) reads the primary too. `withPrimaryReads` puts a
 * piece of work on the primary whatever the request allowed (the auth
 * library's reads: sign-in and the session check); a write made inside it
 * still counts as the request's. Outside any scope (a scheduler tick, an
 * automation run started outside a request, a migration) everything goes to
 * the primary.
 *
 * Held per async context, never in a process-wide variable, so two requests in
 * flight never see each other's choice.
 */
interface ReadScope {
  /** Whether this scope's read-only statements may leave the primary. */
  readonly replica: boolean
  /** Whether a statement of this scope (or one nested in it) wrote. */
  wrote: boolean
  /** Whether the request that opened this scope has been answered. */
  ended: boolean
  /** The scope this one was opened in, which a write is reported to as well. */
  readonly parent?: ReadScope
}

const scope = new AsyncLocalStorage<ReadScope>()

const opened = (replica: boolean): ReadScope => ({
  replica,
  wrote: false,
  ended: false,
  ...(scope.getStore() === undefined ? {} : { parent: scope.getStore() }),
})

/**
 * Run the work of one request, its read-only statements allowed onto a read
 * replica when `replica` is true, and tell whether it wrote. Once `work` has
 * settled, nothing it left running reads a replica.
 */
export const trackRequestReads = async <T>(
  replica: boolean,
  work: () => Promise<T>
): Promise<{ readonly result: T; readonly wrote: boolean }> => {
  const state = opened(replica)
  try {
    const result = await scope.run(state, work)
    return { result, wrote: state.wrote }
  } finally {
    state.ended = true
  }
}

/** Run `work` with its read-only statements allowed onto a read replica. */
export const withReplicaReads = <T>(work: () => T): T => scope.run(opened(true), work)

/** Run `work` with every statement on the primary, whatever the request allowed. */
export const withPrimaryReads = <T>(work: () => T): T => scope.run(opened(false), work)

/** Whether the work in progress may read a replica: admitted, not yet written, not yet answered. */
export const replicaReadsAllowed = (): boolean => {
  const current = scope.getStore()
  return current !== undefined && current.replica && !current.wrote && !current.ended
}

/** Record that the work in progress wrote: the rest of its request reads the primary. */
export const noteWrite = (): void => {
  const mark = (state: ReadScope | undefined): void => {
    if (state === undefined) return
    state.wrote = true
    mark(state.parent)
  }
  mark(scope.getStore())
}
