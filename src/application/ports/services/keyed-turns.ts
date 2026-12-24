/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One piece of work at a time PER KEY: two pieces of work under one key run
 * one after the other, two under different keys run at once.
 *
 * Held by the server, from its start: the Live layer builds the state with the
 * server's runtime, and a key's entry lives only while work holds or waits on
 * it, so the state never outgrows the work in flight.
 */

import { Context, type Effect } from 'effect'

/**
 * A place in a key's line, taken when it was asked for: what is run in it
 * starts once every place taken earlier under the key has been left.
 */
export interface PlaceInLine {
  /** `effect`, once every earlier place is left; the place is left when it ends, however. */
  readonly run: <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
  /** Leave the place without running anything (at most once; `run` leaves it too). */
  readonly leave: Effect.Effect<void>
}

export class KeyedTurns extends Context.Service<
  KeyedTurns,
  {
    /** `effect`, run once every earlier piece of work under `key` has finished. */
    readonly inTurn: (
      key: string
    ) => <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
    /**
     * A place in each key's line, all taken NOW and at once: unlike
     * {@link inTurn}, the order is the order the places were taken, not the
     * order the work later reaches the line, and no other caller's places fall
     * between two of these (so two callers never wait on each other). A place
     * must be run or left, or every later one waits.
     */
    readonly placesInLine: (keys: readonly string[]) => Effect.Effect<readonly PlaceInLine[]>
  }
>()('KeyedTurns') {}
