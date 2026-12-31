/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Exit, Fiber } from 'effect'
import { Hono } from 'hono'
import { AutomationScheduler } from '@/application/ports/services/automation-scheduler'
import { AutomationSchedulerLive } from '@/infrastructure/automations/automation-scheduler-live'
import {
  MAX_WAITING_RUNS,
  functionCallsHeld,
  holdFunctionCall,
  refuseFullQueues,
} from './webhook-admission'

describe('holdFunctionCall', () => {
  test('a call held and then answered gives its slot back', async () => {
    const path = '/fn/quotes/answered'
    const during = await Effect.runPromise(
      Effect.scoped(
        Effect.flatMap(holdFunctionCall(path, 2), () => Effect.sync(() => functionCallsHeld(path)))
      )
    )
    expect(during).toBe(1)
    expect(functionCallsHeld(path)).toBe(0)
  })

  test('a throw between the hold and the run leaks no slot', async () => {
    const path = '/fn/quotes/thrown'
    const exit = await Effect.runPromiseExit(
      Effect.scoped(
        Effect.flatMap(holdFunctionCall(path, 2), () =>
          Effect.sync(() => {
            throw new Error('the trigger data could not be built')
          })
        )
      )
    )
    expect(Exit.isFailure(exit)).toBe(true)
    expect(functionCallsHeld(path)).toBe(0)
  })

  test('a call past the ceiling is refused and gives back nothing it did not take', async () => {
    const path = '/fn/quotes/busy'
    const outcome = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const first = yield* holdFunctionCall(path, 1)
          const second = yield* Effect.scoped(holdFunctionCall(path, 1))
          return { first, second, held: functionCallsHeld(path) }
        })
      )
    )
    expect(outcome).toEqual({ first: true, second: false, held: 1 })
    expect(functionCallsHeld(path)).toBe(0)
  })

  test('the count is kept per path, so a reload of the app keeps the calls still going', async () => {
    const path = '/fn/quotes/reloaded'
    const refusedAfterReload = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          yield* holdFunctionCall(path, 1)
          // The reloaded app serves the same path: its first call meets the call still going.
          return yield* Effect.scoped(holdFunctionCall(path, 1))
        })
      )
    )
    expect(refusedAfterReload).toBe(false)
  })
})

describe('refuseFullQueues', () => {
  test('keeps the runs waiting behind a stalled run at the cap, however many requests arrive', async () => {
    const scheduler = await Effect.runPromise(
      Effect.provide(
        AutomationScheduler.use((live) => Effect.succeed(live)),
        AutomationSchedulerLive
      )
    )
    const provided = <A>(program: Effect.Effect<A, never, AutomationScheduler>) =>
      Effect.runPromise(Effect.provideService(program, AutomationScheduler, scheduler))
    const name = 'ingest-logs'
    const started: Fiber.Fiber<unknown>[] = []
    // A run that never ends holds the automation's only slot.
    started.push(
      await provided(
        Effect.forkDetach(Effect.scoped(Effect.andThen(scheduler.admit(name, 1), Effect.never)))
      )
    )
    // The door of an ingest request: refused while the queue is full, else one run queued.
    const door = new Hono().post('/v1/logs', (c) =>
      provided(
        Effect.gen(function* () {
          const refused = yield* refuseFullQueues(c, [name])
          if (refused !== undefined) return refused
          started.push(yield* Effect.forkDetach(Effect.scoped(scheduler.admit(name, 1))))
          yield* Effect.yieldNow
          return c.json({}, 200)
        })
      )
    )
    const answers = await Array.from({ length: 1000 }).reduce<Promise<Response[]>>(
      (before) =>
        before.then(async (list) => [...list, await door.request('/v1/logs', { method: 'POST' })]),
      Promise.resolve([])
    )
    const waiting = await provided(scheduler.waiting(name))
    await Effect.runPromise(Fiber.interruptAll(started))

    expect(waiting).toBe(MAX_WAITING_RUNS)
    expect(answers.filter((answer) => answer.status === 200)).toHaveLength(MAX_WAITING_RUNS)
    const refused = answers.filter((answer) => answer.status === 503)
    expect(refused).toHaveLength(1000 - MAX_WAITING_RUNS)
    expect(refused.every((answer) => answer.headers.get('Retry-After') === '30')).toBe(true)
  })

  test('refuses the whole request when any receiving automation is full, and nothing else', async () => {
    const scheduler = AutomationScheduler.of({
      waiting: (name: string) => Effect.succeed(name === 'full' ? MAX_WAITING_RUNS : 0),
    } as unknown as AutomationScheduler['Service'])
    const statusOf = async (names: readonly string[]) => {
      const door = new Hono().post('/', (c) =>
        Effect.runPromise(
          Effect.provideService(
            Effect.map(refuseFullQueues(c, names), (refused) => refused ?? c.json({}, 200)),
            AutomationScheduler,
            scheduler
          )
        )
      )
      return (await door.request('/', { method: 'POST' })).status
    }
    expect(await statusOf(['free', 'full'])).toBe(503)
    expect(await statusOf(['free', 'other'])).toBe(200)
    expect(await statusOf([])).toBe(200)
  })
})
