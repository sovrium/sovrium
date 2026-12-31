/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The turns of the refinements of one AI field, on one server.
 *
 * At most one refinement of a field runs at a time, and at most one waits
 * behind it. A request that arrives while one already waits replaces it: the
 * replaced one ends without running, because the one replacing it reads the
 * same, latest record when its turn comes. So a rapid series of edits never
 * queues more than one refinement per field, and none that a newer source
 * makes useless reaches the provider. A request is never dropped while the
 * field has no newer one: the turn is handed to the waiting request when the
 * running one ends, on every outcome, an interruption included.
 */

import { Deferred, Effect } from 'effect'

/** Which field a refinement belongs to. */
export interface RefinementTurnKey {
  readonly appId: string
  readonly tableName: string
  readonly recordId: string
  readonly fieldName: string
}

interface Waiter {
  /** `true` when replaced by a newer request, `false` when handed the turn. */
  readonly settled: Deferred.Deferred<boolean>
  handed: boolean
}

interface Turn {
  waiting: Waiter | undefined
}

const keyOf = (key: RefinementTurnKey): string =>
  [key.appId, key.tableName, key.recordId, key.fieldName].join('\u0000')

/** End the running refinement's turn: hand it to the waiting one, or free the field. */
const releaseIn = (turns: Map<string, Turn>, key: string): void => {
  const turn = turns.get(key)
  if (turn === undefined) return
  const next = turn.waiting
  if (next === undefined) {
    turns.delete(key)
    return
  }
  turn.waiting = undefined
  next.handed = true
  Deferred.doneUnsafe(next.settled, Effect.succeed(false))
}

/** A turn table: one per server (`ServerState`), one per test in the unit tests. */
export const makeRefinementTurns = () => {
  const turns = new Map<string, Turn>()
  const release = (key: string): void => releaseIn(turns, key)

  const runHolding = <A, E, R>(key: string, run: Effect.Effect<A, E, R>) =>
    run.pipe(Effect.ensuring(Effect.sync(() => release(key))))

  const waitThenRun = <A, E, R>(
    key: string,
    turn: Turn,
    run: Effect.Effect<A, E, R>
  ): Effect.Effect<A | undefined, E, R> => {
    const waiter: Waiter = { settled: Deferred.makeUnsafe<boolean>(), handed: false }
    const replaced = turn.waiting
    turn.waiting = waiter
    if (replaced !== undefined) Deferred.doneUnsafe(replaced.settled, Effect.succeed(true))
    // Only the wait is interruptible: a turn handed over is always run or given back.
    return Effect.uninterruptibleMask((restore) =>
      restore(Deferred.await(waiter.settled)).pipe(
        Effect.onInterrupt(() =>
          Effect.sync(() => {
            // A waiter that leaves gives back its place, or the turn it was handed.
            if (turn.waiting === waiter) turn.waiting = undefined
            else if (waiter.handed) release(key)
          })
        ),
        Effect.flatMap((superseded) =>
          superseded ? Effect.undefined : runHolding(key, restore(run))
        )
      )
    )
  }

  return {
    inTurn: <A, E, R>(
      key: RefinementTurnKey,
      run: Effect.Effect<A, E, R>
    ): Effect.Effect<A | undefined, E, R> =>
      Effect.suspend(() => {
        const id = keyOf(key)
        const turn = turns.get(id)
        if (turn !== undefined) return waitThenRun(id, turn, run)
        turns.set(id, { waiting: undefined })
        return runHolding(id, run)
      }),
    hasSuccessor: (key: RefinementTurnKey): boolean => turns.get(keyOf(key))?.waiting !== undefined,
  }
}

/** One server's turn table (`ServerState`): its refinements take turns with each other only. */
export type RefinementTurns = ReturnType<typeof makeRefinementTurns>
