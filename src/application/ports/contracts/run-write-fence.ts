/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Effect } from 'effect'

/**
 * The run a journaled record write is made for, and the runtime that must still
 * own it for the write to be made.
 *
 * The run's write journal provides it around each write it enters
 * (`run-write-journal.ts`); the write's own transaction reads it and, before
 * anything else, checks in that transaction that the run is still owned by
 * `owner` (`webhook-outbox-queries.ts`). On PostgreSQL the check holds the run's
 * row until the commit, so a sweep closing the run waits for the write, and a
 * write that comes after the close finds the run gone from its owner: it then
 * calls {@link RunWriteFenceShape.noteLost} and rolls back, changing nothing.
 *
 * Unset by default: a write no run makes, or a run without a journal, is never
 * fenced and reads nothing for it.
 */
export interface RunWriteFenceShape {
  readonly runId: string
  /** The runtime's name the run must still be owned by (`RunOwner`). */
  readonly owner: string
  /** Told by the write's transaction that the run was no longer `owner`'s: it rolled back. */
  readonly noteLost: () => void
}

/** The fence of the write in scope (see {@link RunWriteFenceShape}); none by default. */
export const RunWriteFence = Context.Reference<RunWriteFenceShape | undefined>(
  'sovrium/RunWriteFence',
  { defaultValue: () => undefined }
)

/** Run `write` fenced by `fence`: made only while its run is still its owner's. */
export const fencedBy =
  (fence: RunWriteFenceShape) =>
  <A, E, R>(write: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    Effect.provideService(write, RunWriteFence, fence)

/**
 * Run `program` with no fence, whatever its caller was handed: background work
 * a fenced write starts (`tracked-background.ts`) belongs to no run's write, and
 * must neither lock that run's row nor be refused with it.
 */
export const withoutRunWriteFence = <A, E, R>(
  program: Effect.Effect<A, E, R>
): Effect.Effect<A, E, R> => Effect.provideService(program, RunWriteFence, undefined)
