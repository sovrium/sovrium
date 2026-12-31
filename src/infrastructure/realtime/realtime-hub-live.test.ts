/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Context, Duration, Effect, Exit, Layer, Scope } from 'effect'
import { TestClock } from 'effect/testing'
import { getChannelListenerCount, addChannelListener } from './channel-manager'
import { registerConnection } from './connection-counter'
import { currentRealtimeHub } from './current-realtime-hub'
import { joinPresence, presenceChannel } from './presence-manager'
import { makeRealtimeHubLayer, RealtimeHub, type RealtimeHubTiming } from './realtime-hub-live'

const SECOND = 1000

/** The sweeps every second; every presence entry counts as stale; a reader that counts its calls. */
const testTiming = (reads: { count: number }): RealtimeHubTiming => ({
  reapEveryMs: SECOND,
  // Negative: an entry joined a moment ago is already past it, so one reap drops it.
  presenceStaleAfterMs: -60 * SECOND,
  recheckEveryMs: SECOND,
  readLiveSessions: async (ids) => {
    reads.count += 1
    return new Set(ids)
  },
})

/**
 * Build the hub under an explicit scope, so "closing the scope" — what a
 * server's stop does to its runtime — is an observable event.
 */
const buildHub = (timing: RealtimeHubTiming) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make()
    const context = yield* Scope.provide(Layer.build(makeRealtimeHubLayer(timing)), scope)
    return { scope, hub: Context.get(context, RealtimeHub) }
  })

/** Let forked fibers and settled promises run, without moving the test clock. */
const settle = Effect.promise(() => new Promise<void>((resolve) => setTimeout(resolve, 0)))

const runWithTestClock = (program: Effect.Effect<void>) =>
  Effect.runPromise(Effect.provide(program, TestClock.layer()))

describe('RealtimeHubLive — one hub per server', () => {
  test('a second server built in the same process starts with an empty hub', async () => {
    await runWithTestClock(
      Effect.gen(function* () {
        const reads = { count: 0 }
        const first = yield* buildHub(testTiming(reads))
        expect(currentRealtimeHub()).toBe(first.hub)
        addChannelListener('app:a:table:orders', () => undefined)
        joinPresence({
          appId: 'a',
          connectionId: 'c1',
          pagePath: '/orders',
          entry: { id: 'u1', name: 'U', pagePath: '/orders', joinedAt: '2026-01-01T00:00:00Z' },
        })
        expect(registerConnection('u1', 's1').accepted).toBe(true)
        expect(getChannelListenerCount('app:a:table:orders')).toBe(1)

        yield* Scope.close(first.scope, Exit.void)
        expect(currentRealtimeHub()).toBeUndefined()

        const second = yield* buildHub(testTiming(reads))
        expect(second.hub).not.toBe(first.hub)
        expect(currentRealtimeHub()).toBe(second.hub)
        expect(getChannelListenerCount('app:a:table:orders')).toBe(0)
        expect(second.hub.connections.count('u1')).toBe(0)
        // The first server's entry did not survive into the second: a join sees itself only.
        const member = joinPresence({
          appId: 'a',
          connectionId: 'c2',
          pagePath: '/orders',
          entry: { id: 'u2', name: 'V', pagePath: '/orders', joinedAt: '2026-01-01T00:00:00Z' },
        })
        expect(member.snapshot.map((entry) => entry.id)).toEqual(['u2'])
        yield* Scope.close(second.scope, Exit.void)
      })
    )
  })

  test('a hub built beside a running one does not take its events', async () => {
    await runWithTestClock(
      Effect.gen(function* () {
        const reads = { count: 0 }
        const server = yield* buildHub(testTiming(reads))
        const render = yield* buildHub(testTiming(reads))
        expect(currentRealtimeHub()).toBe(server.hub)
        yield* Scope.close(server.scope, Exit.void)
        expect(currentRealtimeHub()).toBe(render.hub)
        yield* Scope.close(render.scope, Exit.void)
        expect(currentRealtimeHub()).toBeUndefined()
      })
    )
  })
})

describe('RealtimeHubLive — the sweeps stop with the server', () => {
  test('the presence reaper reaps on schedule, and not after the scope closes', async () => {
    await runWithTestClock(
      Effect.gen(function* () {
        const { scope, hub } = yield* buildHub(testTiming({ count: 0 }))
        const leaves: string[] = []
        hub.channels.addListener(presenceChannel('a', '/p'), (event) => {
          if (event.type === 'leave') leaves.push(String(event.userId))
        })
        const entry = { name: 'U', pagePath: '/p', joinedAt: '2026-01-01T00:00:00Z' }
        hub.presence.join({
          appId: 'a',
          connectionId: 'c1',
          pagePath: '/p',
          entry: { ...entry, id: 'u1' },
        })
        yield* settle
        yield* TestClock.adjust(Duration.millis(SECOND))
        expect(leaves).toEqual(['u1'])

        yield* Scope.close(scope, Exit.void)
        // A join on the released hub stays: nothing sweeps it any more.
        hub.channels.addListener(presenceChannel('a', '/p'), (event) => {
          if (event.type === 'leave') leaves.push(String(event.userId))
        })
        hub.presence.join({
          appId: 'a',
          connectionId: 'c2',
          pagePath: '/p',
          entry: { ...entry, id: 'u2' },
        })
        yield* TestClock.adjust(Duration.millis(10 * SECOND))
        yield* settle
        expect(leaves).toEqual(['u1'])
      })
    )
  })

  test('the grant re-check runs once per interval, not once per two', async () => {
    await runWithTestClock(
      Effect.gen(function* () {
        const reads = { count: 0 }
        const { scope, hub } = yield* buildHub(testTiming(reads))
        const registration = hub.connections.register('u1', 's1')
        if (!registration.accepted) throw new Error('connection refused')
        registration.bind({ close: () => undefined, recheck: async () => true })
        yield* settle
        // One interval at a time: each one sweeps exactly once.
        for (const expected of [1, 2, 3, 4]) {
          yield* TestClock.adjust(Duration.millis(SECOND))
          yield* settle
          expect(reads.count).toBe(expected)
        }
        yield* Scope.close(scope, Exit.void)
      })
    )
  })

  test('the presence reaper runs once per interval, not once per two', async () => {
    await runWithTestClock(
      Effect.gen(function* () {
        const { scope, hub } = yield* buildHub(testTiming({ count: 0 }))
        const leaves: string[] = []
        hub.channels.addListener(presenceChannel('a', '/p'), (event) => {
          if (event.type === 'leave') leaves.push(String(event.userId))
        })
        const entry = { name: 'U', pagePath: '/p', joinedAt: '2026-01-01T00:00:00Z' }
        // One interval at a time: each one reaps the entry that joined during it.
        for (const [index, id] of ['u1', 'u2', 'u3'].entries()) {
          hub.presence.join({
            appId: 'a',
            connectionId: id,
            pagePath: '/p',
            entry: { ...entry, id },
          })
          yield* settle
          yield* TestClock.adjust(Duration.millis(SECOND))
          yield* settle
          expect(leaves).toHaveLength(index + 1)
        }
        yield* Scope.close(scope, Exit.void)
      })
    )
  })

  test('the grant re-check runs on schedule, and not after the scope closes', async () => {
    await runWithTestClock(
      Effect.gen(function* () {
        const reads = { count: 0 }
        const { scope, hub } = yield* buildHub(testTiming(reads))
        const registration = hub.connections.register('u1', 's1')
        if (!registration.accepted) throw new Error('connection refused')
        registration.bind({ close: () => undefined, recheck: async () => true })
        yield* settle
        yield* TestClock.adjust(Duration.millis(SECOND))
        yield* settle
        expect(reads.count).toBe(1)

        yield* Scope.close(scope, Exit.void)
        // The released hub is empty; register again so a sweep WOULD read if one ran.
        const again = hub.connections.register('u1', 's1')
        if (!again.accepted) throw new Error('connection refused')
        again.bind({ close: () => undefined, recheck: async () => true })
        yield* TestClock.adjust(Duration.millis(10 * SECOND))
        yield* settle
        expect(reads.count).toBe(1)
      })
    )
  })
})
