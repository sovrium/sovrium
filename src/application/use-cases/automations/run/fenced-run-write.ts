/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A journaled record write, fenced by the run's owner (`run-write-journal.ts`).
 *
 * The write is made only while the run is still owned by the runtime making it.
 * Its own transaction checks that first (`RunWriteFence`), so a run a sweep or
 * another server closed meanwhile, once this server's hold on it lapsed, has
 * nothing written for it: the write rolls back, the step is refused, and the run
 * is stopped here as if cancelled, its writes left to the road that closed it.
 * On PostgreSQL that check holds the run's row until the commit, so a close
 * waits for a write in flight. A write of a run this runtime still owns is never
 * cut short.
 */

import { Effect, MutableRef } from 'effect'
import { fencedBy } from '@/application/ports/contracts/run-write-fence'

/** A fenced write refused: the run is no longer this server's. */
export const NO_LONGER_OWNED =
  'The run was closed elsewhere while this server ran it (its hold had lapsed); the record write was not made.'

/** The run a write is made for, the runtime that must own it, and how to stop it here. */
export interface RunWriteOwner {
  readonly runId: string
  /** The runtime's name (`RunOwner`); none, nothing is fenced. */
  readonly owner?: string | undefined
  /** Stop the run here once its fence found it owned no more (the server's scheduler). */
  readonly stopRun?: ((runId: string) => Effect.Effect<unknown>) | undefined
}

/**
 * `write` fenced by `run`'s owner: when its transaction finds the run owned no
 * more, the refusal is logged with its cause, the run is stopped here and the
 * write fails with `refusal()`; any other failure is the write's own. The run's
 * own end is not written then (another road closed it), so this log line is the
 * only trace of the refused write.
 */
export const fencedRunWrite = <A, E, R, E2>(
  run: RunWriteOwner,
  write: Effect.Effect<A, E, R>,
  refusal: () => E2
): Effect.Effect<A, E | E2, R> => {
  const { owner, runId } = run
  if (owner === undefined) return write
  const lost = MutableRef.make(false)
  const stop = run.stopRun?.(runId) ?? Effect.void
  return fencedBy({ runId, owner, noteLost: () => MutableRef.set(lost, true) })(write).pipe(
    Effect.catch((error): Effect.Effect<never, E | E2> =>
      MutableRef.get(lost)
        ? Effect.logWarning(
            `Automation run ${runId}: a record write was refused, the run is no longer this runtime's`,
            error
          ).pipe(Effect.andThen(stop), Effect.andThen(Effect.fail(refusal())))
        : Effect.fail(error)
    ),
    Effect.withSpan('automations.fenced-run-write')
  )
}
