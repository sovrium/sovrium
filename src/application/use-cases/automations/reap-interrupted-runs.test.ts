/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Fiber } from 'effect'
import { TestClock } from 'effect/testing'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { AutomationRunOutcomeRepository } from '@/application/ports/repositories/automations/automation-run-outcome-repository'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { AutomationScheduler } from '@/application/ports/services/automation-scheduler'
import { EmailSender } from '@/application/ports/services/email-sender'
import { AutomationSchedulerLive } from '@/infrastructure/automations/automation-scheduler-live'
import { closeRunsAtStop, reapLapsedRunsOnceTheirHoldLapses } from './reap-interrupted-runs'
import type { App } from '@/domain/models/app'

/** No write undone here carried a file: the repository is never asked. */
const NO_FILES = {} as unknown as TableRepository['Service']

const app = { name: 'test-app' } as App

/**
 * A run store whose sweeps close nothing, recording what each was asked; at a
 * stop it reads `stillOwned` as the runs the server still holds under way.
 */
const outcomeStore = (untilLapse: number | undefined, stillOwned: readonly string[] = []) => {
  const calls: string[] = []
  const stoppedSeen: (readonly string[])[] = []
  const closingSeen: (readonly string[])[] = []
  const repository = {
    untilHeldElsewhereLapse: Effect.sync(() => {
      calls.push('read the latest hold')
      return untilLapse
    }),
    failLapsedRuns: () =>
      Effect.sync(() => {
        calls.push('closed the lapsed runs')
        return []
      }),
    ownRunsUnderWay: () =>
      Effect.sync(() =>
        stillOwned.map((id) => ({ id, automationName: 'gone-from-config', triggerName: null }))
      ),
    closeOwnRunsAtStop: (input: {
      readonly stopped: readonly string[]
      readonly closing: readonly string[]
    }) =>
      Effect.sync(() => {
        calls.push('closed the runs it still owned')
        stoppedSeen.push(input.stopped)
        closingSeen.push(input.closing)
        return { settled: [], closed: [] }
      }),
  } as unknown as AutomationRunOutcomeRepository['Service']
  return { repository, calls, stoppedSeen, closingSeen }
}

/** Neither the journal, the history nor the email is reached when nothing was closed. */
const untouched = <A, E, R>(program: Effect.Effect<A, E, R>) =>
  program.pipe(
    Effect.provideService(AutomationRunRepository, {} as AutomationRunRepository['Service']),
    Effect.provideService(AuthRepository, {} as AuthRepository['Service']),
    Effect.provideService(EmailSender, {} as EmailSender['Service']),
    Effect.provideService(TableRepository, NO_FILES)
  )

describe('reapLapsedRunsOnceTheirHoldLapses', () => {
  test('waits until the latest hold another server has lapsed, then closes the lapsed runs once', async () => {
    const store = outcomeStore(60_000)
    const readings = await Effect.runPromise(
      Effect.gen(function* () {
        const waiting = yield* Effect.forkChild(reapLapsedRunsOnceTheirHoldLapses(app))
        yield* Effect.yieldNow
        yield* TestClock.adjust('60 seconds')
        const beforeLapse = [...store.calls]
        yield* TestClock.adjust('2 seconds')
        yield* Fiber.join(waiting)
        return { beforeLapse, after: [...store.calls] }
      }).pipe(
        untouched,
        Effect.provideService(AutomationRunOutcomeRepository, store.repository),
        Effect.provide(TestClock.layer({ warningDelay: 0 }))
      )
    )
    expect(readings.beforeLapse).toEqual(['read the latest hold'])
    expect(readings.after).toEqual(['read the latest hold', 'closed the lapsed runs'])
  })

  test('waits for nothing and closes nothing when no other server holds a run', async () => {
    const store = outcomeStore(undefined)
    const closed = await Effect.runPromise(
      reapLapsedRunsOnceTheirHoldLapses(app).pipe(
        untouched,
        Effect.provideService(AutomationRunOutcomeRepository, store.repository)
      )
    )
    expect(closed).toEqual([])
    expect(store.calls).toEqual(['read the latest hold'])
  })
})

describe('closeRunsAtStop', () => {
  test('interrupts the runs still going, then closes them all through one statement naming them', async () => {
    const store = outcomeStore(undefined)
    const outcome = await Effect.runPromise(
      Effect.scoped(
        Effect.gen(function* () {
          const scheduler = yield* AutomationScheduler
          const running = yield* Effect.forkChild(
            Effect.scoped(Effect.andThen(scheduler.registerCancellation('run-1'), Effect.never))
          )
          yield* Effect.sleep('10 millis')
          const told = yield* closeRunsAtStop(app, { graceMs: 10, owner: 'this-server' })
          const exit = yield* Fiber.await(running)
          return { told, interrupted: exit._tag === 'Failure' }
        })
      ).pipe(
        untouched,
        Effect.provideService(AutomationRunOutcomeRepository, store.repository),
        Effect.provide(AutomationSchedulerLive)
      )
    )
    expect(outcome).toEqual({ told: [], interrupted: true })
    expect(store.stoppedSeen).toEqual([['run-1']])
  })

  test('settles the journal of a run it still owns BEFORE closing it: a stop cut between leaves it under way', async () => {
    const store = outcomeStore(undefined, ['queued-here'])
    const runs = {
      clearRunWrites: (input: { readonly runId: string }) =>
        Effect.sync(() => {
          store.calls.push(`settled the journal of ${input.runId}`)
        }),
    } as unknown as AutomationRunRepository['Service']
    await Effect.runPromise(
      closeRunsAtStop(app, { graceMs: 10, owner: 'this-server' }).pipe(
        Effect.provideService(AutomationRunRepository, runs),
        Effect.provideService(AuthRepository, {} as AuthRepository['Service']),
        Effect.provideService(EmailSender, {} as EmailSender['Service']),
        Effect.provideService(TableRepository, NO_FILES),
        Effect.provideService(AutomationRunOutcomeRepository, store.repository),
        Effect.provide(AutomationSchedulerLive)
      )
    )
    expect(store.calls).toEqual([
      'settled the journal of queued-here',
      'closed the runs it still owned',
    ])
    expect(store.closingSeen).toEqual([['queued-here']])
  })
})
