/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, type Effect, type Exit } from 'effect'

/**
 * The reads a server is computing now, so that an identical read arriving
 * meanwhile waits for that computation instead of starting its own.
 *
 * This is sharing, not keeping: an entry lives exactly as long as its
 * computation, and is forgotten the moment it settles. Nothing here outlives
 * a read, and no answer is ever served from it after the fact: the answers a
 * server keeps between writes are the read-set cache's (`read-set-cache.ts`).
 *
 * The store knows nothing of what makes two reads identical. Its key and its
 * stamp are written by the one program that consults it
 * (`application/use-cases/tables/shared-answer.ts`): the read whole, who it is
 * computed for, and the write generations it was started under.
 *
 * One exception, and only after the fact of a page: a page's
 * read its page stopped waiting for, still running when the page was sent, is
 * held once it settles, for the one identical read of the same reader (her
 * island's, after load), until that read takes it or the page's own wait ends.
 * It is a hand-over, not keeping: taken once, voided by a write, never past the
 * page's wait, never written to the read-set cache, and kept apart from the
 * computations in flight ({@link ReadsInFlightShape.held}). A read in time
 * holds nothing.
 *
 * The default shares nothing: a process that installed no store (a CLI verb, a
 * static build, a unit test) computes every read on its own.
 */

/** A shared computation that failed: every reader waiting on it is given the same cause. */
export class SharedReadFailed extends Data.TaggedError('SharedReadFailed')<{
  readonly cause: unknown
}> {}

/**
 * Readers who joined a computation stopped at its request's deadline: answered
 * busy, and nothing starts it again for them.
 */
export class SharedReadBusy extends Data.TaggedError('SharedReadBusy')<{
  readonly reason: 'deadline'
}> {}

/**
 * How a computation that cannot be handed on ended: stopped at its request's
 * deadline (`deadline`); refused for its reader's budget, hers alone
 * (`budget`); or failed otherwise (`failed`: a server error, a statement the
 * database cancelled), with its answer as text when it wrote one, or what it
 * failed with.
 */
export type SharedEnd =
  | { readonly kind: 'deadline' }
  | { readonly kind: 'budget' }
  | {
      readonly kind: 'failed'
      readonly answer?: () => Promise<string>
      readonly cause?: unknown
    }

/** What one computation answered, as text a reader who joined it can be answered with. */
export interface SharedAnswer {
  /**
   * The answer as text, written only when a reader who joined asks for it,
   * and once for all of them; `undefined` when it cannot be handed to anyone
   * else (it is not the reader's data, or it is a failure: a server error, a
   * deadline, a refusal for budget).
   */
  readonly answer: (() => Promise<string>) | undefined
  /** Whether the reader who started it left before it was answered: those who joined read again. */
  readonly left: boolean
  /** How it ended when its answer cannot be handed on, when its starter says. */
  readonly ended?: SharedEnd
  /**
   * Set only for a page's read its page stopped waiting for: whom its answer is
   * held for once it settles, and until when. Absent for every read in time.
   */
  readonly heldFor?: HeldFor
  /**
   * Set only for a page's own read that settled before its page said whether
   * it stopped waiting for it: handed how to hold its answer, it holds it
   * (`heldFor`, as above) if and when its page says so; never for a read the
   * page took in time.
   */
  readonly heldOnceLate?: (hold: (heldFor: HeldFor) => void) => void
}

/** Whom a late page read's answer is held for, and until when (`AbortSignal` aborted). */
export interface HeldFor {
  /** The reader's account, or the guest's for a visitor: only she takes it. */
  readonly owner: string
  /** The page's own wait (`stopsWaiting`): the answer is dropped when it ends. */
  readonly until: AbortSignal
}

/** How a computation ended: `undefined` when it was interrupted before it could say. */
export type SharedOutcome = Exit.Exit<SharedAnswer, SharedReadFailed> | undefined

/** A computation in flight, or a late page answer held for its reader. */
export interface ReadInFlight {
  /** The write generations it was started under, as its starter wrote them. */
  readonly stamp: string
  /** Waits for it to settle; never fails, and always settles. */
  readonly settled: Effect.Effect<SharedOutcome>
  /** A held answer's life: aborted when its page's wait ends. Absent for a computation. */
  readonly until?: AbortSignal
}

export interface ReadsInFlightShape {
  /** Whether this process shares reads at all. */
  readonly shares: boolean
  /** The computation in flight under `key`, if there is one now. Never a held answer. */
  readonly find: (key: string) => ReadInFlight | undefined
  /**
   * The late page answer held under `key` for `owner` ({@link HeldFor}), if
   * there is one now. Held answers sit apart from the computations in flight:
   * one held for a reader never stops the others of the same key from sharing
   * a computation, and a store that holds nothing answers without a lookup.
   */
  readonly held: (key: string, owner: string) => ReadInFlight | undefined
  /**
   * Run `compute` as the computation of `key`, stamped `stamp`: from now
   * until it settles, {@link find} hands it to whoever asks for `key`. A later
   * computation under the same key takes its place for those who ask next; the
   * one it replaced still settles for those already waiting on it. When it
   * settles with an answer that says {@link SharedAnswer} `heldFor`, the
   * answer is held under `key` for that reader with the same stamp, within the
   * store's bounds, until it is taken or its page's wait ends.
   */
  readonly lead: <R>(
    key: string,
    stamp: string,
    compute: Effect.Effect<SharedAnswer, SharedReadFailed, R>
  ) => Effect.Effect<SharedAnswer, SharedReadFailed, R>
  /**
   * Let go of `entry`, a held answer {@link held} handed (taken, voided by a
   * write, or already answered by joining), if it is still held: no one is
   * handed it again.
   */
  readonly drop: (entry: ReadInFlight) => void
}

/** The store of a process that shares nothing. */
export const NO_READS_IN_FLIGHT: ReadsInFlightShape = {
  shares: false,
  find: () => undefined,
  held: () => undefined,
  lead: (_key, _stamp, compute) => compute,
  drop: () => undefined,
}

/** The reads this process is computing now. Without a Live, none is shared. */
export const ReadsInFlight = Context.Reference<ReadsInFlightShape>('sovrium/ReadsInFlight', {
  defaultValue: () => NO_READS_IN_FLIGHT,
})
