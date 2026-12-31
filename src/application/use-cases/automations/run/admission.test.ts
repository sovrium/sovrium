/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Effect, Option } from 'effect'
import { AutomationRunOutcomeRepository } from '@/application/ports/repositories/automations/automation-run-outcome-repository'
import {
  AutomationRunDatabaseError,
  AutomationRunRepository,
} from '@/application/ports/repositories/automations/automation-run-repository'
import { AutomationFiberBridge } from '@/application/ports/services/automation-fiber-bridge'
import { AutomationScheduler } from '@/application/ports/services/automation-scheduler'
import { FailureAlertHoldBack } from '@/application/ports/services/failure-alert-hold-back'
import { withinReach } from '@/application/ports/services/organization-boundary'
import { RunHoldCheck } from '@/application/ports/services/run-hold-check'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import { AutomationSchedulerLive } from '@/infrastructure/automations/automation-scheduler-live'
import { enqueueAndAdmit } from './admission'
import type { ExecuteAutomationRunInput } from './types'
import type { App } from '@/domain/models/app'
import type { FinalFailure } from '@/domain/models/app/automations/automation-run-outcome-service'

const automation = {
  name: 'close-ticket',
  triggers: [{ type: 'manual' }],
  concurrency: { limit: 1 },
  actions: [],
} as unknown as NonNullable<App['automations']>[number]

const app = { name: 'helpdesk', automations: [automation] } as unknown as App

/** A run store whose insert fails, as a database refusing the row would. */
const refusingRepository = {
  sharesRunsAcrossServers: false,
  create: () => Effect.fail(new AutomationRunDatabaseError({ cause: new Error('disk full') })),
} as unknown as AutomationRunRepository['Service']

/** A run store whose insert lands the row under `id`. */
const recordingRepository = (id: string) =>
  ({
    sharesRunsAcrossServers: false,
    create: () => Effect.succeed({ id }),
  }) as unknown as AutomationRunRepository['Service']

/** What admission told the caller following the run. */
const callerSignals = () => {
  const heard: { persisted: string[]; unrecorded: number } = { persisted: [], unrecorded: 0 }
  return {
    heard,
    onPersisted: (runId: string) => {
      heard.persisted = [...heard.persisted, runId]
    },
    onUnrecorded: () => {
      heard.unrecorded += 1
    },
  }
}

const startOf = (
  signals: Pick<ExecuteAutomationRunInput, 'onPersisted' | 'onUnrecorded'>
): ExecuteAutomationRunInput => ({
  name: automation.name,
  automation,
  trigger: { type: 'manual' },
  automationId: 'definition-1',
  app,
  triggerData: {},
  handlers: new Map(),
  userId: undefined,
  ...signals,
})

/** A background that starts nothing: the alert of a refused start is the last test's subject. */
const noRunProgram = () => Promise.reject(new Error('no run program in an admission test'))
const silentBackground = {
  promiseRunner: () => noRunProgram,
  trackBackground: () => Effect.void,
} as unknown as AutomationFiberBridge['Service']

const makeScheduler = () =>
  Effect.runPromise(
    Effect.service(AutomationScheduler).pipe(Effect.provide(AutomationSchedulerLive))
  )

/** Admit `input` on `repository`, its scope closed once admission answered. */
const admit = (
  input: ExecuteAutomationRunInput,
  repository: AutomationRunRepository['Service'],
  scheduler: AutomationScheduler['Service']
) =>
  Effect.runPromise(
    // @effect-diagnostics-next-line unsafeEffectTypeAssertion:off -- admission test: only the run store and the scheduler are provided on purpose; an automation with no flood protection on a single server reads no other run service, so the cast declares a requirement set the runtime genuinely satisfies here
    Effect.scoped(enqueueAndAdmit(input)).pipe(
      Effect.provideService(AutomationRunRepository, repository),
      withinReach(NEUTRAL_REACH),
      Effect.provideService(AutomationScheduler, scheduler),
      Effect.provideService(AutomationFiberBridge, silentBackground)
    ) as Effect.Effect<unknown, never, never>
  )

/** Whether the automation's one slot is free: taken again within a short wait. */
const slotIsFree = (scheduler: AutomationScheduler['Service']) =>
  Effect.runPromise(
    Effect.scoped(scheduler.admit(automation.name, 1)).pipe(
      Effect.timeoutOption('200 millis'),
      Effect.map(Option.isSome)
    )
  )

describe('enqueueAndAdmit', () => {
  test('a run its caller follows whose row could not be recorded never starts, nor is announced', async () => {
    const signals = callerSignals()
    const scheduler = await makeScheduler()

    const admitted = await admit(startOf(signals), refusingRepository, scheduler)

    expect(signals.heard).toEqual({ persisted: [], unrecorded: 1 })
    expect(admitted).toMatchObject({ nowhere: { status: 'failure', actions: {} } })
    // It took no slot it keeps: the next run of the automation is admitted at once.
    expect(await slotIsFree(scheduler)).toBe(true)
  })

  test('on a database shared by several servers, a run with no row claims no sole slot, and the next run is admitted', async () => {
    const claims: string[] = []
    const shared = {
      ...refusingRepository,
      sharesRunsAcrossServers: true,
      claimSoleSlot: (input: { readonly runId: string }) => {
        claims.push(input.runId)
        return Effect.succeed({ admittedAt: new Date(), replaced: [] })
      },
    } as unknown as AutomationRunRepository['Service']
    const scheduler = await makeScheduler()

    const first = callerSignals()
    await admit(startOf(first), shared, scheduler)
    const second = callerSignals()
    const admitted = await admit(startOf(second), recordingRepository('run-43'), scheduler)

    expect(claims).toEqual([])
    expect(first.heard.unrecorded).toBe(1)
    expect(admitted).toMatchObject({ runId: 'run-43' })
  })

  test('a followed run whose row could not be recorded starts no stall clock; a recorded run starts one', async () => {
    const noted: string[] = []
    const holdCheck = {
      beforeNextStep: () => Effect.succeed(true),
      holdWriteStarts: Effect.succeed((runId: string) =>
        Effect.sync(() => {
          noted.push(runId)
        })
      ),
    }
    const scheduler = await makeScheduler()
    const admitWithClock = (
      input: ExecuteAutomationRunInput,
      repository: AutomationRunRepository['Service']
    ) =>
      Effect.runPromise(
        // @effect-diagnostics-next-line unsafeEffectTypeAssertion:off -- admission test: the run store, the scheduler and the hold check are provided on purpose; an automation with no flood protection on a single server reads no other run service, so the cast declares a requirement set the runtime genuinely satisfies here
        Effect.scoped(enqueueAndAdmit(input)).pipe(
          Effect.provideService(AutomationRunRepository, repository),
          withinReach(NEUTRAL_REACH),
          Effect.provideService(AutomationScheduler, scheduler),
          Effect.provideService(RunHoldCheck, holdCheck),
          Effect.provideService(AutomationFiberBridge, silentBackground)
        ) as Effect.Effect<unknown, never, never>
      )

    await admitWithClock(startOf(callerSignals()), refusingRepository)
    expect(noted).toEqual([])
    await admitWithClock(startOf(callerSignals()), recordingRepository('run-44'))
    expect(noted).toEqual(['run-44'])
  })

  test('a run nobody follows goes on under a random id when its row could not be recorded', async () => {
    const heard: string[] = []
    const scheduler = await makeScheduler()

    const admitted = await admit(
      startOf({ onPersisted: (runId) => heard.push(runId) }),
      refusingRepository,
      scheduler
    )

    // No caller is handed the id, since no row answers to it.
    expect(heard).toEqual([])
    expect(admitted).toMatchObject({ runId: expect.any(String) })
    expect(admitted).not.toHaveProperty('nowhere')
  })

  test('a manual run whose row could not be recorded alerts its operators, with the reason and without waiting', async () => {
    const decided = Promise.withResolvers<FinalFailure>()
    const holdBack = {
      decide: (failure: FinalFailure) =>
        Effect.sync(() => {
          decided.resolve(failure)
          return 'held' as const // held back: nothing is mailed, the roll-up sums it
        }),
    } as unknown as FailureAlertHoldBack['Service']
    const history = {
      listFinalFailures: () => Effect.succeed([]),
    } as unknown as AutomationRunOutcomeRepository['Service']
    const background = {
      ...silentBackground,
      trackBackground: (_kind: string, program: Effect.Effect<unknown>) => program,
    } as unknown as AutomationFiberBridge['Service']
    const signals = callerSignals()
    const scheduler = await makeScheduler()

    const admitted = await Effect.runPromise(
      // @effect-diagnostics-next-line unsafeEffectTypeAssertion:off -- admission test: the run store, the scheduler, the background and the alert's two reads are provided on purpose; a manual automation with no flood protection or threshold reads no other service, so the cast declares a requirement set the runtime genuinely satisfies here
      Effect.scoped(enqueueAndAdmit(startOf(signals))).pipe(
        Effect.provideService(AutomationRunRepository, refusingRepository),
        withinReach(NEUTRAL_REACH),
        Effect.provideService(AutomationScheduler, scheduler),
        Effect.provideService(AutomationFiberBridge, background),
        Effect.provideService(AutomationRunOutcomeRepository, history),
        Effect.provideService(FailureAlertHoldBack, holdBack)
      ) as Effect.Effect<unknown, never, never>
    )
    const failure = await decided.promise

    // The caller is refused as before; the alert goes on in the background.
    expect(signals.heard).toEqual({ persisted: [], unrecorded: 1 })
    expect(admitted).toMatchObject({ nowhere: { status: 'failure' } })
    expect(failure.automationName).toBe('close-ticket')
    expect(failure.error).toBe(
      'The run could not be recorded, so it did not start. The run history could not be written: disk full'
    )
    // Counted under the id it would have had, never stored: no row answers to it.
    expect(failure.id).toBe((admitted as { nowhere: { runId: string } }).nowhere.runId)
  })

  test('a recorded run is announced under its row id, and never as unrecorded', async () => {
    const signals = callerSignals()
    const scheduler = await makeScheduler()

    const admitted = await admit(startOf(signals), recordingRepository('run-42'), scheduler)

    expect(signals.heard).toEqual({ persisted: ['run-42'], unrecorded: 0 })
    expect(admitted).toMatchObject({ runId: 'run-42' })
  })
})
