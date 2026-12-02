/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Live `KeyedTurns`: a one-permit lock per key, made when the first piece of
 * work asks for the key and dropped when the last one holding or waiting on it
 * finishes, so the map holds only the keys in flight.
 *
 * The state is built by the layer, not held by the module: a server started
 * again, or a second one booted in the same process, starts with no key held.
 */

import { Effect, Layer, Ref, Semaphore } from 'effect'
import { KeyedTurns } from '@/application/ports/services/keyed-turns'

/** A key's lock and how many pieces of work hold or wait on it. */
interface Turn {
  readonly lock: Semaphore.Semaphore
  readonly users: number
}

export const KeyedTurnsLive = Layer.effect(
  KeyedTurns,
  Effect.gen(function* () {
    const turns = yield* Ref.make<ReadonlyMap<string, Turn>>(new Map())
    const enter = (key: string) =>
      Ref.modify(turns, (held): readonly [Semaphore.Semaphore, ReadonlyMap<string, Turn>] => {
        const turn = held.get(key) ?? { lock: Semaphore.makeUnsafe(1), users: 0 }
        return [turn.lock, new Map(held).set(key, { ...turn, users: turn.users + 1 })]
      })
    const leave = (key: string) =>
      Ref.update(turns, (held) => {
        const turn = held.get(key)
        if (turn === undefined) return held
        const next = new Map(held)
        if (turn.users <= 1) next.delete(key)
        else next.set(key, { ...turn, users: turn.users - 1 })
        return next
      })
    return KeyedTurns.of({
      inTurn:
        (key) =>
        <A, E, R>(effect: Effect.Effect<A, E, R>) =>
          Effect.acquireUseRelease(
            enter(key),
            (lock) => lock.withPermits(1)(effect),
            () => leave(key)
          ),
    })
  })
)
