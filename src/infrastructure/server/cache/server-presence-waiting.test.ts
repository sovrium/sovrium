/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Duration, Effect, Exit, Fiber, Option, Scope } from 'effect'
import { TestClock } from 'effect/testing'
import { makeServerPresence } from './server-presence'
import {
  ALONE_AFTER_MS,
  OWN_WORD_WITHIN_MS,
  PRESENCE_EVERY_MS,
  SERVERS_CHANNEL,
  newRun,
  type ServerPresenceHandles,
} from './server-presence-state'
import { admitWriteOf, wakeWaiters } from './server-presence-writes'

/**
 * What a write waiting on the server's word costs, and when it is let go: the
 * waiters are woken by what the server says, not by the clock, and judged at
 * the instant a word is proven, however late the loop would come back to them.
 */

type Notify = ServerPresenceHandles['pool']['notify']
type Listen = NonNullable<ServerPresenceHandles['listener']>['listen']
type Heard = (payload: string) => void

/** A listener every word said through `notify` is delivered to, as PostgreSQL does. */
const channel = () => {
  const listeners = new Set<Heard>()
  return {
    deliver: (payload: string) => listeners.forEach((heard) => heard(payload)),
    listener: {
      listen: ((_name: string, heard: Heard, relisten: () => void) => {
        listeners.add(heard)
        relisten()
        return Promise.resolve({ unlisten: () => Promise.resolve(void listeners.delete(heard)) })
      }) as unknown as Listen,
    },
  }
}

const range = (n: number) => Array.from({ length: n }, (_, index) => index)

describe('writes waiting on the server’s word', () => {
  test('500 of them are woken by the server’s words and turns, not every few milliseconds', async () => {
    const clock = { now: 1000 }
    const reads = { count: 0 }
    const said = { count: 0 }
    const { listener } = channel()
    const handles: ServerPresenceHandles = {
      id: 'a',
      now: () => {
        reads.count += 1
        return clock.now
      },
      wallNow: () => clock.now,
      // Its words go out but never come back: no write can be taken for the whole test.
      pool: {
        notify: (() => {
          said.count += 1
          return Promise.resolve()
        }) as Notify,
      },
      listener,
      complain: () => undefined,
    }
    const waiters = 500
    const seconds = 2
    const settle = Effect.promise(() => Bun.sleep(0))
    const measured = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const presence = yield* makeServerPresence(handles)
          const fibers = yield* Effect.forEach(range(waiters), () =>
            Effect.forkChild(presence.admitWrite)
          )
          yield* settle
          const before = { reads: reads.count, said: said.count }
          // Time passes in 10 ms steps, on the presence's clock and on Effect's alike.
          yield* Effect.forEach(
            range((seconds * 1000) / 10),
            () =>
              Effect.andThen(
                Effect.sync(() => {
                  clock.now += 10
                }),
                Effect.andThen(TestClock.adjust('10 millis'), settle)
              ),
            { discard: true }
          )
          const after = { reads: reads.count, said: said.count }
          const pending = yield* Effect.forEach(fibers, (fiber) =>
            Effect.sync(() => fiber.pollUnsafe() === undefined)
          )
          yield* Fiber.interruptAll(fibers)
          return {
            readsPerWaiter: (after.reads - before.reads) / waiters,
            words: after.said - before.said,
            stillWaiting: pending.filter(Boolean).length,
          }
        })
      ).pipe(Effect.provide(TestClock.layer({ warningDelay: 0 })))
    )

    expect(measured.stillWaiting).toBe(waiters)
    // The server said a word each turn: that, and nothing else, is what woke the waiters.
    const turns = (seconds * 1000) / PRESENCE_EVERY_MS
    expect(measured.words).toBeGreaterThanOrEqual(turns - 1)
    // One word a turn, however many writes asked for one at the same instant.
    expect(measured.words).toBeLessThanOrEqual(turns + 1)
    // A look reads the clock a handful of times; a 5 ms re-check would have looked 400 times.
    const looksPerWaiter = (2 * turns + measured.words) * 4
    expect(measured.readsPerWaiter).toBeLessThanOrEqual(looksPerWaiter)
    expect(measured.readsPerWaiter).toBeLessThan((seconds * 1000) / 5)
  })

  test('a write is let go the instant a word is proven, though the loop then lags 600 ms', async () => {
    const clock = { now: 1000 }
    const link = { up: true, lagging: false }
    const { deliver, listener } = channel()
    const handles: ServerPresenceHandles = {
      id: 'a',
      now: () => clock.now,
      wallNow: () => clock.now,
      pool: {
        notify: ((name: string, payload: string) => {
          if (!link.up) return Promise.reject(new Error('no connection'))
          if (name === SERVERS_CHANNEL) deliver(payload)
          // Whatever runs after the word's return runs 600 ms late.
          if (link.lagging) clock.now += 600
          return Promise.resolve()
        }) as Notify,
      },
      listener,
      complain: () => undefined,
    }
    const scope = Scope.makeUnsafe()
    const presence = await Effect.runPromise(Scope.provide(makeServerPresence(handles), scope))
    // Alone and speaking: writes are taken at once.
    clock.now += ALONE_AFTER_MS + 1
    await Bun.sleep(3 * PRESENCE_EVERY_MS)
    expect(presence.takesWritesNow()).toBe(true)

    // Its words stop going out for longer than the window: a write waits.
    link.up = false
    clock.now += OWN_WORD_WITHIN_MS + 1
    expect(presence.takesWritesNow()).toBe(false)
    const write: { answer?: boolean } = {}
    void Effect.runPromise(presence.admitWrite).then((answer) => {
      write.answer = answer
    })
    await Bun.sleep(PRESENCE_EVERY_MS + 50)
    expect(write.answer).toBeUndefined()

    // They go out again, and every return is followed by 600 ms of a loop busy elsewhere.
    link.lagging = true
    link.up = true
    await Bun.sleep(3 * PRESENCE_EVERY_MS)
    expect(write.answer).toBe(true)
    await Effect.runPromise(Scope.close(scope, Exit.void))
  })

  test('a word heard back before its answer, after a silence, opens a spell the write waits out', async () => {
    const clock = { now: 1000 }
    // `held`: a word is heard back at once, and its statement answers only when told to.
    const link = { up: true, held: false }
    const answers: (() => void)[] = []
    const { deliver, listener } = channel()
    const handles: ServerPresenceHandles = {
      id: 'a',
      now: () => clock.now,
      wallNow: () => clock.now,
      pool: {
        notify: ((name: string, payload: string) => {
          if (!link.up) return Promise.reject(new Error('no connection'))
          if (name === SERVERS_CHANNEL) deliver(payload)
          if (!link.held) return Promise.resolve()
          return new Promise<void>((answer) => {
            answers.push(answer)
          })
        }) as Notify,
      },
      listener,
      complain: () => undefined,
    }
    const turn = () => Bun.sleep(PRESENCE_EVERY_MS + 100)
    const scope = Scope.makeUnsafe()
    const presence = await Effect.runPromise(Scope.provide(makeServerPresence(handles), scope))
    clock.now += ALONE_AFTER_MS + 1
    await Bun.sleep(3 * PRESENCE_EVERY_MS)
    expect(presence.takesWritesNow()).toBe(true)

    // Its words stop going out for longer than the window, and another server is
    // heard meanwhile: that one may be keeping by the time this server speaks again.
    link.up = false
    clock.now += OWN_WORD_WITHIN_MS + 1
    deliver('b:1')
    const write: { answer?: boolean } = {}
    void Effect.runPromise(presence.admitWrite).then((answer) => {
      write.answer = answer
    })
    await turn()
    expect(write.answer).toBeUndefined()

    // The next word comes back through the listener before its statement answers.
    link.held = true
    link.up = true
    await turn()
    expect(answers).toHaveLength(1)
    expect(write.answer).toBeUndefined()
    const spellOpenedAt = clock.now
    link.held = false
    answers.forEach((answer) => answer())
    await turn()
    expect(write.answer).toBeUndefined()

    // Words keep going out within the window; the write waits out the new spell's 750 ms.
    clock.now += 400
    await turn()
    expect(write.answer).toBeUndefined()
    clock.now = spellOpenedAt + ALONE_AFTER_MS - 1
    await turn()
    expect(write.answer).toBeUndefined()
    clock.now = spellOpenedAt + ALONE_AFTER_MS + 1
    await turn()
    expect(write.answer).toBe(true)
    await Effect.runPromise(Scope.close(scope, Exit.void))
  })
})

describe('a write that starts waiting after the server stopped', () => {
  test('is refused at once instead of waiting for news that will never come', async () => {
    const run = newRun({
      id: 'a',
      now: () => 1000,
      wallNow: () => 1000,
      pool: { notify: (() => Promise.resolve()) as Notify },
      complain: () => undefined,
    })
    // The stop lands while the write is having its word said: its final wake finds no waiter.
    const sayThenStop = Effect.sync(() => {
      run.state.stopped = true
      wakeWaiters(run)
    })
    const answer = await Effect.runPromise(
      Effect.timeoutOption(admitWriteOf(run, sayThenStop), Duration.millis(1000))
    )
    expect(answer).toEqual(Option.some(false))
    expect(run.state.wakers.size).toBe(0)
  })
})

describe('a subscription that answers after it was given up on', () => {
  test('is undone when it lands, so no second listener hears this server’s words', async () => {
    const undone = { count: 0 }
    const listening = { count: 0 }
    const handles: ServerPresenceHandles = {
      id: 'a',
      pool: { notify: (() => Promise.resolve()) as Notify },
      listener: {
        listen: ((_name: string, _heard: Heard, relisten: () => void) => {
          listening.count += 1
          // Past the one second a subscription may take.
          return Bun.sleep(1200).then(() => {
            relisten()
            return {
              unlisten: () => {
                undone.count += 1
                return Promise.resolve()
              },
            }
          })
        }) as unknown as Listen,
      },
      complain: () => undefined,
    }
    const scope = Scope.makeUnsafe()
    await Effect.runPromise(Scope.provide(makeServerPresence(handles), scope))
    await Bun.sleep(500)
    expect(listening.count).toBe(1)
    expect(undone.count).toBe(1)
    await Effect.runPromise(Scope.close(scope, Exit.void))
  })

  test('does not tell the write listener its words’ channel was listened on', async () => {
    const told = { listened: 0 }
    const handles: ServerPresenceHandles = {
      id: 'a',
      pool: { notify: (() => Promise.resolve()) as Notify },
      listener: {
        listen: ((_name: string, _heard: Heard, relisten: () => void) =>
          // Past the one second a subscription may take; the driver calls `onlisten` as it lands.
          Bun.sleep(1200).then(() => {
            relisten()
            return { unlisten: () => Promise.resolve() }
          })) as unknown as Listen,
      },
      heartbeat: {
        next: Effect.undefined,
        returned: () => undefined,
        listened: () => {
          told.listened += 1
        },
      },
      complain: () => undefined,
    }
    const scope = Scope.makeUnsafe()
    await Effect.runPromise(Scope.provide(makeServerPresence(handles), scope))
    await Bun.sleep(500)
    // Counted, it would leave the write listener waiting forever for a channel that
    // was never listened on as often: its cache off until the process restarts.
    expect(told.listened).toBe(0)
    await Effect.runPromise(Scope.close(scope, Exit.void))
  })
})
