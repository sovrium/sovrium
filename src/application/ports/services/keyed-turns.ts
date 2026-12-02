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

export class KeyedTurns extends Context.Service<
  KeyedTurns,
  {
    /** `effect`, run once every earlier piece of work under `key` has finished. */
    readonly inTurn: (
      key: string
    ) => <A, E, R>(effect: Effect.Effect<A, E, R>) => Effect.Effect<A, E, R>
  }
>()('KeyedTurns') {}
