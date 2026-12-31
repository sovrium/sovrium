/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Deferred, Effect, Fiber } from 'effect'
import { withBackgroundMaintenanceSlot, withMaintenanceSlot } from './postgres-connection-budget'

/**
 * A stand-in for the slot's connections: each holder opens one when it starts
 * and closes it however it ends, and the most ever open at once is recorded.
 * `opened(name, nth)` completes once `name` has opened its `nth` connection:
 * the tests wait on it, never on the clock, before acting on a holder.
 */
const connections = () => {
  const events: string[] = []
  const state = { open: 0, most: 0 }
  const opens = new Map<string, number>()
  const signals = new Map<string, Deferred.Deferred<void>>()
  const signal = (key: string) => {
    const existing = signals.get(key)
    if (existing !== undefined) return existing
    const created = Deferred.makeUnsafe<void>()
    signals.set(key, created)
    return created
  }
  const opened = (name: string, nth = 1) => Deferred.await(signal(`${name} #${nth}`))
  const holding = <A, E>(name: string, body: Effect.Effect<A, E>) =>
    Effect.acquireUseRelease(
      Effect.sync(() => {
        state.open += 1
        state.most = Math.max(state.most, state.open)
        events.push(`open ${name}`)
        const nth = (opens.get(name) ?? 0) + 1
        opens.set(name, nth)
        Deferred.doneUnsafe(signal(`${name} #${nth}`), Effect.void)
      }),
      () => body,
      () =>
        Effect.sync(() => {
          state.open -= 1
          events.push(`close ${name}`)
        })
    )
  return { events, state, holding, opened }
}

describe('the maintenance slot', () => {
  test('a short-lived client interrupts the background build, which starts again after it', async () => {
    const { events, state, holding, opened } = connections()
    const finishBuild = Deferred.makeUnsafe<void>()
    await Effect.runPromise(
      Effect.gen(function* () {
        const build = yield* Effect.forkChild(
          withBackgroundMaintenanceSlot(holding('build', Deferred.await(finishBuild)))
        )
        yield* opened('build')
        yield* withMaintenanceSlot(holding('dry run', Effect.sleep('5 millis')))
        yield* opened('build', 2)
        yield* Deferred.succeed(finishBuild, undefined)
        yield* Fiber.join(build)
      })
    )
    expect(events).toEqual([
      'open build',
      'close build',
      'open dry run',
      'close dry run',
      'open build',
      'close build',
    ])
    expect(state.most).toBe(1)
  })

  test('a short-lived client queued before the build begins still goes first', async () => {
    const { events, state, holding, opened } = connections()
    const finishFirst = Deferred.makeUnsafe<void>()
    await Effect.runPromise(
      Effect.gen(function* () {
        const first = yield* Effect.forkChild(
          withMaintenanceSlot(holding('migration', Deferred.await(finishFirst)))
        )
        yield* opened('migration')
        // Started immediately, each fork runs until it suspends: the build is
        // queued for the slot before the dry run, and both before it is free.
        const build = yield* Effect.forkChild(
          withBackgroundMaintenanceSlot(holding('build', Effect.sleep('5 millis'))),
          { startImmediately: true }
        )
        const dryRun = yield* Effect.forkChild(
          withMaintenanceSlot(holding('dry run', Effect.void)),
          { startImmediately: true }
        )
        yield* Deferred.succeed(finishFirst, undefined)
        yield* Fiber.join(first)
        yield* Fiber.join(dryRun)
        yield* Fiber.join(build)
      })
    )
    expect(events.filter((event) => event.startsWith('open'))).toEqual([
      'open migration',
      'open dry run',
      'open build',
    ])
    expect(state.most).toBe(1)
  })

  test('interrupting the background build closes its connection before it returns', async () => {
    const { events, state, holding, opened } = connections()
    await Effect.runPromise(
      Effect.gen(function* () {
        const build = yield* Effect.forkChild(
          withBackgroundMaintenanceSlot(holding('build', Effect.never))
        )
        yield* opened('build')
        yield* Fiber.interrupt(build)
        expect(state.open).toBe(0)
        yield* withMaintenanceSlot(holding('dry run', Effect.void))
      })
    )
    expect(events).toEqual(['open build', 'close build', 'open dry run', 'close dry run'])
  })

  test('a build that ends gives the slot up and does not start again', async () => {
    const { events, holding } = connections()
    await Effect.runPromise(
      Effect.gen(function* () {
        yield* withBackgroundMaintenanceSlot(holding('build', Effect.void))
        yield* withMaintenanceSlot(holding('dry run', Effect.void))
      })
    )
    expect(events).toEqual(['open build', 'close build', 'open dry run', 'close dry run'])
  })
})
