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
 *
 * A place in line is a link in a chain per key: taking it notes the place
 * taken last under the key (its signal) and becomes the last itself; running
 * in it waits for that signal; leaving it gives its own signal, and drops the
 * key once no later place was taken. So a key's entry lives only while a
 * place under it is held.
 */

import { Deferred, Effect, Layer, Ref, Semaphore } from 'effect'
import { KeyedTurns, type PlaceInLine } from '@/application/ports/services/keyed-turns'

/** A key's lock and how many pieces of work hold or wait on it. */
interface Turn {
  readonly lock: Semaphore.Semaphore
  readonly users: number
}

/** Per key, the signal of the place taken last in its line. */
type Lines = ReadonlyMap<string, Deferred.Deferred<void>>

/**
 * The place whose signal is `done`, behind `ahead` (the place taken before it, if any).
 *
 * A place left while the one ahead is still held (its work never ran, or was
 * stopped while it waited) gives its signal only once `ahead` gives its own,
 * from a fiber of its own: the places behind it keep waiting for every earlier
 * place, never only for this one.
 */
const placeOf = (
  lines: Ref.Ref<Lines>,
  key: string,
  ahead: Deferred.Deferred<void> | undefined,
  done: Deferred.Deferred<void>
): PlaceInLine => {
  const signal = Effect.andThen(
    Ref.update(lines, (held) => {
      if (held.get(key) !== done) return held
      const next = new Map(held)
      next.delete(key)
      return next
    }),
    Deferred.succeed(done, undefined)
  ).pipe(Effect.asVoid)
  const leave =
    ahead === undefined
      ? signal
      : Effect.flatMap(Deferred.isDone(ahead), (aheadLeft) =>
          aheadLeft
            ? signal
            : Effect.asVoid(Effect.forkDetach(Effect.andThen(Deferred.await(ahead), signal)))
        )
  return {
    run: <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      Effect.ensuring(
        Effect.andThen(ahead === undefined ? Effect.void : Deferred.await(ahead), effect),
        leave
      ),
    leave,
  }
}

/** Take a place behind the last one taken under each of `keys`, all in one change of `lines`. */
const placesOver =
  (lines: Ref.Ref<Lines>) =>
  (keys: readonly string[]): Effect.Effect<readonly PlaceInLine[]> =>
    Effect.gen(function* () {
      const signals = yield* Effect.forEach(keys, () => Deferred.make<void>())
      const aheads = yield* Ref.modify(
        lines,
        (held): readonly [readonly (Deferred.Deferred<void> | undefined)[], Lines] => {
          const next = new Map(held)
          const before = keys.map((key, index) => {
            const ahead = next.get(key)
            next.set(key, signals[index] as Deferred.Deferred<void>)
            return ahead
          })
          return [before, next]
        }
      )
      return keys.map((key, index) =>
        placeOf(lines, key, aheads[index], signals[index] as Deferred.Deferred<void>)
      )
    })

export const KeyedTurnsLive = Layer.effect(
  KeyedTurns,
  Effect.gen(function* () {
    const turns = yield* Ref.make<ReadonlyMap<string, Turn>>(new Map())
    const lines = yield* Ref.make<Lines>(new Map())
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
      placesInLine: placesOver(lines),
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
