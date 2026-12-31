/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Deferred, Effect, Fiber, Option } from 'effect'
import { AutomationScheduler } from '@/application/ports/services/automation-scheduler'
import { AutomationSchedulerLive } from './automation-scheduler-live'

const run = <A>(program: Effect.Effect<A, never, AutomationScheduler>): Promise<A> =>
  Effect.runPromise(program.pipe(Effect.provide(AutomationSchedulerLive)))

/** Whether a slot of `name` (limit 1) can be taken within 200 ms. */
const slotIsFree = (scheduler: AutomationScheduler['Service'], name: string) =>
  Effect.scoped(scheduler.admit(name, 1)).pipe(
    Effect.timeoutOption('200 millis'),
    Effect.map(Option.isSome)
  )

describe('AutomationSchedulerLive admission', () => {
  test('counts the runs holding and waiting for a slot, keeps the peak, and reads 0 after release', async () => {
    const readings = await run(
      Effect.gen(function* () {
        const scheduler = yield* AutomationScheduler
        const holders = yield* Effect.forEach([1, 2], () =>
          Effect.forkChild(
            Effect.scoped(Effect.andThen(scheduler.admit('fanout', 2), Effect.never))
          )
        )
        yield* Effect.sleep('10 millis')
        const waiter = yield* Effect.forkChild(Effect.scoped(scheduler.admit('fanout', 2)))
        yield* Effect.sleep('10 millis')
        const busy = yield* scheduler.figures
        yield* Fiber.interruptAll(holders)
        yield* Effect.flatten(Fiber.join(waiter))
        const idle = yield* scheduler.figures
        return { busy, idle }
      })
    )
    expect(readings.busy.byName).toEqual([{ automation: 'fanout', active: 2, queued: 1 }])
    expect(readings.idle.byName).toEqual([{ automation: 'fanout', active: 0, queued: 0 }])
    expect(readings.idle.activePeak).toBe(2)
  })

  test('a free slot is taken at once, and none is handed out while a run waits or all are held', async () => {
    const outcome = await run(
      Effect.gen(function* () {
        const scheduler = yield* AutomationScheduler
        const holder = yield* Effect.forkChild(
          Effect.scoped(Effect.andThen(scheduler.admit('desk', 1), Effect.never))
        )
        yield* Effect.sleep('10 millis')
        const whileHeld = yield* Effect.scoped(scheduler.admitIfFree('desk', 1))
        const waiter = yield* Effect.forkChild(Effect.scoped(scheduler.admit('desk', 1)))
        yield* Effect.sleep('10 millis')
        yield* Fiber.interrupt(holder)
        yield* Effect.flatten(Fiber.join(waiter))
        const free = yield* Effect.scoped(
          Effect.map(scheduler.admitIfFree('desk', 1), (release) => release !== undefined)
        )
        return { whileHeld, free, figures: yield* scheduler.figures }
      })
    )
    expect(outcome.whileHeld).toBeUndefined()
    expect(outcome.free).toBe(true)
    expect(outcome.figures.byName).toEqual([{ automation: 'desk', active: 0, queued: 0 }])
  })

  test('an early give-back counts the run out once, and the scope then counts nothing more', async () => {
    const figures = await run(
      Effect.gen(function* () {
        const scheduler = yield* AutomationScheduler
        return yield* Effect.scoped(
          Effect.gen(function* () {
            const release = yield* scheduler.admit('once', 1)
            yield* release
            yield* release
            return yield* scheduler.figures
          })
        )
      })
    )
    expect(figures.byName).toEqual([{ automation: 'once', active: 0, queued: 0 }])
    expect(figures.activePeak).toBe(1)
  })

  test('counts the runs waiting for a slot, and forgets one once it is admitted or interrupted', async () => {
    const counts = await run(
      Effect.gen(function* () {
        const scheduler = yield* AutomationScheduler
        const holder = yield* Effect.forkChild(
          Effect.scoped(Effect.andThen(scheduler.admit('queue', 1), Effect.never))
        )
        yield* Effect.sleep('10 millis')
        const first = yield* Effect.forkChild(Effect.scoped(scheduler.admit('queue', 1)))
        const second = yield* Effect.forkChild(Effect.scoped(scheduler.admit('queue', 1)))
        yield* Effect.sleep('10 millis')
        const waiting = yield* scheduler.waiting('queue')
        yield* Fiber.interrupt(second)
        const afterInterrupt = yield* scheduler.waiting('queue')
        yield* Fiber.interrupt(holder)
        yield* Effect.flatten(Fiber.join(first))
        const afterAdmit = yield* scheduler.waiting('queue')
        return [waiting, afterInterrupt, afterAdmit, yield* scheduler.waiting('other')]
      })
    )
    expect(counts).toEqual([2, 1, 0, 0])
  })

  test('a run interrupted while it waits for its slot leaves no slot taken', async () => {
    const free = await run(
      Effect.gen(function* () {
        const scheduler = yield* AutomationScheduler
        const holder = yield* Effect.forkChild(
          Effect.scoped(Effect.andThen(scheduler.admit('leak', 1), Effect.never))
        )
        yield* Effect.sleep('10 millis')
        // A second run parks behind the first, then is interrupted (a reload drain, a shutdown).
        const parked = yield* Effect.forkChild(Effect.scoped(scheduler.admit('leak', 1)))
        yield* Effect.sleep('10 millis')
        yield* Fiber.interrupt(parked)
        // The first run ends: its slot must be free again, not handed to the abandoned waiter.
        yield* Fiber.interrupt(holder)
        return yield* slotIsFree(scheduler, 'leak')
      })
    )
    expect(free).toBe(true)
  })

  test('the early give-back releases once, so the scope closing does not free a second slot', async () => {
    const admitted = await run(
      Effect.gen(function* () {
        const scheduler = yield* AutomationScheduler
        yield* Effect.scoped(
          Effect.gen(function* () {
            const release = yield* scheduler.admit('once', 2)
            yield* release
            yield* release
          })
        )
        // Two slots exist; holding both must make a third wait.
        const first = yield* Effect.forkChild(
          Effect.scoped(Effect.andThen(scheduler.admit('once', 2), Effect.never))
        )
        const second = yield* Effect.forkChild(
          Effect.scoped(Effect.andThen(scheduler.admit('once', 2), Effect.never))
        )
        yield* Effect.sleep('10 millis')
        const third = yield* Effect.scoped(scheduler.admit('once', 2)).pipe(
          Effect.timeoutOption('100 millis'),
          Effect.map(Option.isSome)
        )
        yield* Fiber.interrupt(first)
        yield* Fiber.interrupt(second)
        return third
      })
    )
    expect(admitted).toBe(false)
  })

  test('a waiting run is admitted when a slot frees', async () => {
    const order = await run(
      Effect.gen(function* () {
        const scheduler = yield* AutomationScheduler
        const seen: string[] = []
        const holder = yield* Effect.forkChild(
          Effect.scoped(
            Effect.andThen(
              scheduler.admit('queue', 1),
              Effect.andThen(
                Effect.sleep('20 millis'),
                Effect.sync(() => seen.push('first'))
              )
            )
          )
        )
        yield* Effect.sleep('5 millis')
        yield* Effect.scoped(
          Effect.andThen(
            scheduler.admit('queue', 1),
            Effect.sync(() => seen.push('second'))
          )
        )
        yield* Fiber.join(holder)
        return seen
      })
    )
    expect(order).toEqual(['first', 'second'])
  })
})

describe('AutomationSchedulerLive cancellation', () => {
  test('a registration is reachable for its scope, and gone once the scope closes', async () => {
    const outcome = await run(
      Effect.gen(function* () {
        const scheduler = yield* AutomationScheduler
        const during = yield* Effect.scoped(
          Effect.gen(function* () {
            // Its early drop goes unused: the scope's close is what this test watches.
            yield* Effect.asVoid(scheduler.registerCancellation('run-1'))
            const signalled = yield* scheduler.signalCancellation('run-1')
            return { signalled, cancelled: yield* scheduler.isCancelled('run-1') }
          })
        )
        return {
          ...during,
          after: yield* scheduler.signalCancellation('run-1'),
          cancelledAfter: yield* scheduler.isCancelled('run-1'),
        }
      })
    )
    expect(outcome).toEqual({
      signalled: true,
      cancelled: true,
      after: false,
      cancelledAfter: false,
    })
  })

  test('a step waiting on its run is released by the cancel, and only by it', async () => {
    const outcome = await run(
      Effect.scoped(
        Effect.gen(function* () {
          const scheduler = yield* AutomationScheduler
          yield* Effect.asVoid(scheduler.registerCancellation('run-3'))
          const before = yield* scheduler
            .awaitCancellation('run-3')
            .pipe(Effect.timeoutOption('50 millis'))
          const waiting = yield* Effect.forkChild(scheduler.awaitCancellation('run-3'))
          yield* scheduler.signalCancellation('run-3')
          const released = yield* Fiber.join(waiting).pipe(Effect.timeoutOption('1 second'))
          const unknown = yield* scheduler
            .awaitCancellation('run-unknown')
            .pipe(Effect.timeoutOption('50 millis'))
          return {
            before: Option.isSome(before),
            released: Option.isSome(released),
            unknown: Option.isSome(unknown),
          }
        })
      )
    )
    expect(outcome).toEqual({ before: false, released: true, unknown: false })
  })

  test('an interrupted run drops its registration', async () => {
    const reachable = await run(
      Effect.gen(function* () {
        const scheduler = yield* AutomationScheduler
        const fiber = yield* Effect.forkChild(
          Effect.scoped(Effect.andThen(scheduler.registerCancellation('run-2'), Effect.never))
        )
        yield* Effect.sleep('10 millis')
        yield* Fiber.interrupt(fiber)
        return yield* scheduler.signalCancellation('run-2')
      })
    )
    expect(reachable).toBe(false)
  })

  test('ifAbsent refuses a held run, and an early drop never removes a later registration', async () => {
    const outcome = await run(
      Effect.gen(function* () {
        const scheduler = yield* AutomationScheduler
        return yield* Effect.scoped(
          Effect.gen(function* () {
            const drop = yield* scheduler.registerCancellation('run-3')
            const refused = yield* scheduler.registerCancellationIfAbsent('run-3')
            // A later caller re-registers the same run; the first caller's drop must leave it.
            // The later registration's own drop is left to the scope on purpose.
            yield* Effect.asVoid(scheduler.registerCancellation('run-3'))
            yield* drop
            return { refused, stillReachable: yield* scheduler.signalCancellation('run-3') }
          })
        )
      })
    )
    expect(outcome).toEqual({ refused: undefined, stillReachable: true })
  })
})

describe('AutomationSchedulerLive registered runs', () => {
  test('lists the runs a cancel can reach now, and forgets one once its scope closed', async () => {
    const listed = await run(
      Effect.gen(function* () {
        const scheduler = yield* AutomationScheduler
        const holder = yield* Effect.forkChild(
          Effect.scoped(Effect.andThen(scheduler.registerCancellation('run-a'), Effect.never))
        )
        yield* Effect.scoped(Effect.asVoid(scheduler.registerCancellation('run-b')))
        yield* Effect.yieldNow
        const during = yield* scheduler.registeredRunIds
        yield* Fiber.interrupt(holder)
        const after = yield* scheduler.registeredRunIds
        return { during: [...during], after: [...after] }
      })
    )
    expect(listed).toEqual({ during: ['run-a'], after: [] })
  })
})

describe('AutomationSchedulerLive journaled writes in flight', () => {
  test('settles at once for a run with no write in flight', async () => {
    const settled = await run(
      Effect.gen(function* () {
        const scheduler = yield* AutomationScheduler
        return yield* scheduler.writesSettled('idle-run').pipe(Effect.as(true))
      })
    )
    expect(settled).toBe(true)
  })

  test('settles only once the last of a run’s writes in flight was given back', async () => {
    const order = await run(
      Effect.gen(function* () {
        const scheduler = yield* AutomationScheduler
        const events: string[] = []
        const first = yield* Deferred.make<void>()
        const second = yield* Deferred.make<void>()
        const write = (gate: Deferred.Deferred<void>, name: string) =>
          Effect.forkChild(
            Effect.scoped(
              Effect.andThen(
                scheduler.holdWrite('run-1'),
                Effect.andThen(
                  Deferred.await(gate),
                  Effect.sync(() => events.push(`${name} landed`))
                )
              )
            )
          )
        const a = yield* write(first, 'first')
        const b = yield* write(second, 'second')
        yield* Effect.yieldNow
        const waiter = yield* Effect.forkChild(
          Effect.andThen(
            scheduler.writesSettled('run-1'),
            Effect.sync(() => events.push('settled'))
          )
        )
        yield* Deferred.succeed(first, undefined)
        yield* Fiber.join(a)
        yield* Effect.yieldNow
        yield* Deferred.succeed(second, undefined)
        yield* Fiber.join(b)
        yield* Fiber.join(waiter)
        // Another run's writes never held this one.
        yield* scheduler.writesSettled('run-2')
        return events
      })
    )
    expect(order).toEqual(['first landed', 'second landed', 'settled'])
  })
})

describe('AutomationSchedulerLive stopping its runs', () => {
  test('interrupts a run still going after the grace, lets its guard close it, and names it', async () => {
    const outcome = await run(
      Effect.gen(function* () {
        const scheduler = yield* AutomationScheduler
        const events: string[] = []
        const runFiber = yield* Effect.forkChild(
          Effect.scoped(
            Effect.andThen(scheduler.registerCancellation('run-1'), Effect.never).pipe(
              Effect.onInterrupt(() => Effect.sync(() => events.push('closed by its guard')))
            )
          )
        )
        yield* Effect.sleep('10 millis')
        const stopped = yield* scheduler.stopRuns(20)
        const exit = yield* Fiber.await(runFiber)
        return { stopped, events, interrupted: exit._tag === 'Failure' }
      })
    )
    expect(outcome).toEqual({
      stopped: ['run-1'],
      events: ['closed by its guard'],
      interrupted: true,
    })
  })

  test('lets a run that ends within the grace end on its own', async () => {
    const outcome = await run(
      Effect.gen(function* () {
        const scheduler = yield* AutomationScheduler
        const runFiber = yield* Effect.forkChild(
          Effect.scoped(
            Effect.andThen(scheduler.registerCancellation('run-1'), Effect.sleep('20 millis')).pipe(
              Effect.as('completed')
            )
          )
        )
        yield* Effect.sleep('5 millis')
        const stopped = yield* scheduler.stopRuns(2000)
        const exit = yield* Fiber.await(runFiber)
        return { stopped, completed: exit._tag === 'Success' }
      })
    )
    expect(outcome).toEqual({ stopped: ['run-1'], completed: true })
  })

  test('answers at once, with nothing, when no run is registered', async () => {
    expect(await run(Effect.flatMap(AutomationScheduler, (s) => s.stopRuns(60_000)))).toEqual([])
  })
})
