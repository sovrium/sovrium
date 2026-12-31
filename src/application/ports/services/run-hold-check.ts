/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Effect } from 'effect'

/**
 * Whether this server may start a run's next step, asked by the run loop before
 * each one (`action-loop.ts`).
 *
 * A server that stalled longer than its hold (a paused container, a process
 * blocked, a host put to sleep) may wake with a run a peer already closed as interrupted, before its
 * next renewal tells it so. On a shared PostgreSQL database the server's own
 * check (`run-hold-check-live.ts`) then renews its hold on the run once, if it
 * still holds it, and stops the run when it no longer does: the answer is
 * `false` and the step never starts. While the database cannot answer, the
 * answer waits (the run is never stopped because a check failed), and it is
 * `false` at once when the run is cancelled meanwhile. While the server's holds
 * are renewed on time it asks nothing, and answers `true` from memory.
 *
 * A run's clock starts when this server writes its hold, at its admission or
 * its resume ({@link RunHoldCheckShape.holdWriteStarts}): a host put to sleep
 * between a run's admission and its first step checks before that step too.
 *
 * Unset by default: a runtime with no shared database to lose a run to (a
 * SQLite server, a CLI verb, a unit test) starts every step.
 */
export interface RunHoldCheckShape {
  /** `true` when run `runId` may go on to its next step; `false` once it was stopped here. */
  readonly beforeNextStep: (runId: string) => Effect.Effect<boolean>
  /**
   * Read now, just before a statement that writes a run's hold from now (its
   * admission, its move to `running`, a resumed segment's claim); the effect it
   * answers, run once that statement landed, starts run `runId`'s stall clock at
   * that instant, so its first step is judged on the time since its admission.
   * It never moves a run's clock back, and asks the database nothing.
   */
  readonly holdWriteStarts: Effect.Effect<(runId: string) => Effect.Effect<void>>
}

/** What a runtime with no check notes when a hold is written: nothing. */
const NOTHING_TO_NOTE = (_runId: string): Effect.Effect<void> => Effect.void

/** The check before a run's next step (see {@link RunHoldCheckShape}); none by default. */
export const RunHoldCheck = Context.Reference<RunHoldCheckShape>('sovrium/RunHoldCheck', {
  defaultValue: () => ({
    beforeNextStep: () => Effect.succeed(true),
    holdWriteStarts: Effect.succeed(NOTHING_TO_NOTE),
  }),
})
