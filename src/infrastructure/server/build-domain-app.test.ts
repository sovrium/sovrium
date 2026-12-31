/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Context, Effect, Layer, ManagedRuntime } from 'effect'
import { boundUntilBooted, heldUntilBooted, releasedOnFailure } from './build-domain-app'

class Hub extends Context.Service<Hub, { readonly installed: true }>()('TestHub') {}

/** A runtime whose one layer is a resource, and what happened to it. */
const runtimeWithResource = () => {
  const events: string[] = []
  const runtime = ManagedRuntime.make(
    Layer.effect(
      Hub,
      Effect.acquireRelease(
        Effect.sync(() => {
          events.push('acquired')
          return { installed: true as const }
        }),
        () => Effect.sync(() => void events.push('released'))
      )
    )
  )
  return { events, runtime }
}

/** A listener that records being closed. */
const listenerOf = (events: string[]) => ({
  stop: (force?: boolean) => {
    events.push(`listener closed (force: ${String(force)})`)
    return Promise.resolve()
  },
})

describe('releasedOnFailure', () => {
  test('a boot that fails after the runtime was built releases what it acquired', async () => {
    const { events, runtime } = runtimeWithResource()
    await runtime.context()
    const exit = await Effect.runPromiseExit(
      Effect.fail('refused').pipe(releasedOnFailure(runtime))
    )
    expect(exit._tag).toBe('Failure')
    expect(events).toEqual(['acquired', 'released'])
  })

  test('a boot that dies closes its listener first, then releases the runtime', async () => {
    const { events, runtime } = runtimeWithResource()
    await runtime.context()
    const exit = await Effect.runPromiseExit(
      Effect.die(new Error('boom')).pipe(releasedOnFailure(runtime, listenerOf(events)))
    )
    expect(exit._tag).toBe('Failure')
    expect(events).toEqual(['acquired', 'listener closed (force: true)', 'released'])
  })

  test('a listener that will not close does not hide the failure, and the runtime is still released', async () => {
    const { events, runtime } = runtimeWithResource()
    await runtime.context()
    const stubborn = { stop: () => Promise.reject(new Error('busy')) }
    const exit = await Effect.runPromiseExit(
      Effect.fail('refused').pipe(releasedOnFailure(runtime, stubborn))
    )
    expect(exit._tag).toBe('Failure')
    expect(events).toEqual(['acquired', 'released'])
  })

  test('a boot that succeeds keeps its runtime', async () => {
    const { events, runtime } = runtimeWithResource()
    await runtime.context()
    const answer = await Effect.runPromise(
      Effect.succeed('served').pipe(releasedOnFailure(runtime, listenerOf(events)))
    )
    expect(answer).toBe('served')
    expect(events).toEqual(['acquired'])
    await runtime.dispose()
    expect(events).toEqual(['acquired', 'released'])
  })
})

/** A built domain whose desktop-session end and runtime release are recorded. */
const domainOf = (events: string[]) => ({
  runtime: {
    dispose: () => {
      events.push('runtime released')
      return Promise.resolve()
    },
  },
  desktopSessions: {
    end: Effect.sync(() => void events.push('desktop sessions ended')),
    handOver: Effect.sync(() => void events.push('desktop sessions handed over')),
  },
})

describe('a real boot holds its domain and listener until it is done', () => {
  test('a step after the bind fails: listener closed, desktop sessions ended, then the runtime', async () => {
    const events: string[] = []
    const exit = await Effect.runPromiseExit(
      Effect.scoped(
        Effect.gen(function* () {
          yield* heldUntilBooted(Effect.succeed(domainOf(events)))
          yield* boundUntilBooted(Effect.succeed({ server: listenerOf(events) }))
          return yield* Effect.fail('the deferred maintenance failed')
        })
      )
    )
    expect(exit._tag).toBe('Failure')
    expect(events).toEqual([
      'listener closed (force: true)',
      'desktop sessions ended',
      'runtime released',
    ])
  })

  test('the bind fails: desktop sessions ended before the runtime is released', async () => {
    const events: string[] = []
    const exit = await Effect.runPromiseExit(
      Effect.scoped(
        Effect.gen(function* () {
          yield* heldUntilBooted(Effect.succeed(domainOf(events)))
          return yield* boundUntilBooted(Effect.fail('the port is taken'))
        })
      )
    )
    expect(exit._tag).toBe('Failure')
    expect(events).toEqual(['desktop sessions ended', 'runtime released'])
  })

  test('a boot that is interrupted after the bind releases the same way', async () => {
    const events: string[] = []
    const exit = await Effect.runPromiseExit(
      Effect.scoped(
        Effect.gen(function* () {
          yield* heldUntilBooted(Effect.succeed(domainOf(events)))
          yield* boundUntilBooted(Effect.succeed({ server: listenerOf(events) }))
          return yield* Effect.interrupt
        })
      )
    )
    expect(exit._tag).toBe('Failure')
    expect(events).toEqual([
      'listener closed (force: true)',
      'desktop sessions ended',
      'runtime released',
    ])
  })

  test("a boot that succeeds keeps both: the server's stops release them", async () => {
    const events: string[] = []
    const answer = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* heldUntilBooted(Effect.succeed(domainOf(events)))
          yield* boundUntilBooted(Effect.succeed({ server: listenerOf(events) }))
          return 'served'
        })
      )
    )
    expect(answer).toBe('served')
    expect(events).toEqual([])
  })
})
