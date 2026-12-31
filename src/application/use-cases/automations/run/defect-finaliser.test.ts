/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { describe, expect, test } from 'bun:test'
import { Deferred, Effect, Exit, Fiber, Option, Ref } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { AutomationFiberBridge } from '@/application/ports/services/automation-fiber-bridge'
import { AutomationScheduler } from '@/application/ports/services/automation-scheduler'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { RunHistoryJudge } from '@/application/ports/services/run-history-judge'
import { TemplateEngine } from '@/application/ports/services/template-engine'
import { NEUTRAL_REACH } from '@/domain/models/app/auth/organization-reach-service'
import {
  INTERRUPTED_RUN_ERROR,
  RUN_DEFECT_ERROR,
} from '@/domain/models/app/automations/automation-run-outcome-service'
import { AutomationSchedulerLive } from '@/infrastructure/automations/automation-scheduler-live'
import { renderDocumentTemplate } from '@/infrastructure/templates/document-template-engine'
import {
  isTemplateHelper,
  renderTemplate,
  renderTemplateFor,
} from '@/infrastructure/templates/template-engine'
import { executeAutomationRun } from '../run-automation'
import { finaliseOnAbandon, type AdmittedRun } from './defect-finaliser'
import { judgeFrom, NOTHING_KEPT } from './run-judge'
import { rollBackClosedRuns } from './settle-write-journal'
import type { ActionHandler, ActionKey } from '../action-handlers'
import type { App } from '@/domain/models/app'
import type { Trigger } from '@/domain/models/app/automations/trigger'

/** No write undone here carried a file: the repository is never asked. */
const NO_FILES = {} as unknown as TableRepository['Service']

/** The production template engine — the run loop reads it once per run. */
const templates = {
  render: renderTemplate,
  renderFor: renderTemplateFor,
  renderDocument: renderDocumentTemplate,
  isHelper: isTemplateHelper,
}

/** The fiber bridge, inline: run on the caller's services, track nothing. */
const inlineBridge = AutomationFiberBridge.of({
  promiseRunner: (services) => (program) => Effect.runPromiseWith(services)(program),
  trackBackground: (_kind, program) => program,
})

/** A persisted-run stand-in: the loop reads only its id. */
const row = (id: string) => ({ id }) as never

/** A run repository that records the writes the run loop makes. */
const recordingRepository = () => {
  const writes: Array<{ readonly op: string; readonly input: Record<string, unknown> }> = []
  const repo = {
    create: (input: Record<string, unknown>) =>
      Effect.sync(() => {
        writes.push({ op: 'create', input })
        return row('run-1')
      }),
    updateStatus: (input: Record<string, unknown>) =>
      Effect.sync(() => {
        writes.push({ op: 'updateStatus', input })
        return row(String(input['id']))
      }),
    finaliseRun: (input: Record<string, unknown>) =>
      Effect.sync(() => {
        writes.push({ op: 'finaliseRun', input })
        return row(String(input['id']))
      }),
    clearRunHistory: (id: string) =>
      Effect.sync(() => {
        writes.push({ op: 'clearRunHistory', input: { id } })
      }),
    recordDefect: (id: string, defect: Record<string, unknown>) =>
      Effect.sync(() => {
        writes.push({ op: 'recordDefect', input: { id, ...defect } })
      }),
    // The run's write journal, empty: settled (forgotten) before the run is closed.
    listRunWrites: () => Effect.succeed([]),
    clearRunWrites: () => Effect.void,
  } as unknown as AutomationRunRepository['Service']
  return { repo, writes }
}

const automation = {
  name: 'defect-probe',
  triggers: [{ type: 'manual' }],
  concurrency: { limit: 1 },
  actions: [{ name: 'boom', type: 'probe', operator: 'throw', props: {} }],
} as unknown as NonNullable<App['automations']>[number]

const app = { name: 'probe-app', automations: [automation] } as unknown as App

/** A handler that THROWS rather than failing — a defect, not an action failure. */
const throwingHandler: ActionHandler = (() =>
  Effect.die(new Error('handler exploded'))) as unknown as ActionHandler

/** A live scheduler of its own, so the test can read its state after the run. */
const makeScheduler = () =>
  Effect.runPromise(
    Effect.service(AutomationScheduler).pipe(Effect.provide(AutomationSchedulerLive))
  )

const runOnce = (
  repo: AutomationRunRepository['Service'],
  scheduler: AutomationScheduler['Service'],
  trigger: Trigger = { type: 'manual' }
) =>
  Effect.runPromiseExit(
    // @effect-diagnostics-next-line unsafeEffectTypeAssertion:off -- probe test: only the run repository is provided on purpose; the path under test never reaches the other run services, so the cast declares a requirement set the runtime genuinely satisfies here
    executeAutomationRun({
      name: automation.name,
      automation,
      trigger,
      automationId: 'definition-1',
      app,
      triggerData: {},
      handlers: new Map<ActionKey, ActionHandler>([['probe/throw' as ActionKey, throwingHandler]]),
      userId: undefined,
    }).pipe(
      Effect.provideService(OrganizationBoundary, NEUTRAL_REACH),
      Effect.provideService(AutomationRunRepository, repo),
      Effect.provideService(AutomationFiberBridge, inlineBridge),
      Effect.provideService(TemplateEngine, templates),
      Effect.provideService(AutomationScheduler, scheduler)
    ) as Effect.Effect<unknown, never, never>
  )

describe('a run whose handler throws after it was marked running', () => {
  test('keeps its row alone when its trigger keeps minimal history', async () => {
    const { repo, writes } = recordingRepository()

    await runOnce(repo, await makeScheduler(), { type: 'manual', history: 'minimal' } as Trigger)

    // A free slot is taken first, so the run lands `running` in its one insert.
    expect(writes.map((write) => write.op)).toEqual([
      'create',
      'finaliseRun',
      'clearRunHistory',
      'recordDefect',
    ])
  })

  test('is finalised as failed with the internal-error message, its slot and canceller released', async () => {
    const { repo, writes } = recordingRepository()

    const scheduler = await makeScheduler()
    const exit = await runOnce(repo, scheduler)

    // The defect still reaches the caller: the guard closes the run, it does not hide why.
    expect(Exit.isFailure(exit)).toBe(true)
    expect(writes.map((write) => write.op)).toEqual(['create', 'finaliseRun', 'recordDefect'])
    // Admitted at once: inserted `running`, its start stamped with the admission instant.
    expect(writes[0]?.input['status']).toBe('running')
    expect(writes[0]?.input['startedAt']).toBeInstanceOf(Date)
    expect(writes[1]?.input).toMatchObject({
      id: 'run-1',
      status: 'failed',
      error: RUN_DEFECT_ERROR,
    })
    // What titles the run's bug report: the error's class and signature, never its message.
    const defect = writes[2]?.input as { id: string; errorClass: string; signature: string }
    expect(defect.id).toBe('run-1')
    expect(defect.errorClass).toBe('Error')
    expect(defect.signature).toMatch(/^[0-9a-f]{8}$/)
    expect(JSON.stringify(defect)).not.toContain('handler exploded')

    // The canceller is gone and the slot of a `concurrency: 1` automation is free again.
    expect(await Effect.runPromise(scheduler.signalCancellation('run-1'))).toBe(false)
    expect(await Effect.runPromise(scheduler.isCancelled('run-1'))).toBe(false)
    const admitted = await Effect.runPromise(
      Effect.scoped(scheduler.admit(automation.name, 1)).pipe(
        Effect.timeoutOption('200 millis'),
        Effect.map(Option.isSome)
      )
    )
    expect(admitted).toBe(true)
  })
})

describe('a run stopped by its timeout', () => {
  test('keeps the steps that settled, then records the interrupted action and the rest as skipped', async () => {
    const { repo, writes } = recordingRepository()
    const scheduler = await makeScheduler()
    const timed = {
      name: 'timeout-probe',
      triggers: [{ type: 'manual' }],
      timeout: 1000,
      actions: [
        { name: 'first', type: 'probe', operator: 'ok', props: {} },
        { name: 'second', type: 'probe', operator: 'hang', props: {} },
        { name: 'third', type: 'probe', operator: 'ok', props: {} },
      ],
    } as unknown as NonNullable<App['automations']>[number]
    const ok = (() => Effect.succeed({ status: 'success' })) as unknown as ActionHandler
    const hang = (() => Effect.never) as unknown as ActionHandler

    await Effect.runPromiseExit(
      // @effect-diagnostics-next-line unsafeEffectTypeAssertion:off -- probe test: only the services the path under test reaches are provided, so the cast declares a requirement set the runtime genuinely satisfies here
      executeAutomationRun({
        name: timed.name,
        automation: timed,
        trigger: { type: 'manual' },
        automationId: 'definition-2',
        app: { name: 'probe-app', automations: [timed] } as unknown as App,
        triggerData: {},
        handlers: new Map<ActionKey, ActionHandler>([
          ['probe/ok' as ActionKey, ok],
          ['probe/hang' as ActionKey, hang],
        ]),
        userId: undefined,
      }).pipe(
        Effect.provideService(OrganizationBoundary, NEUTRAL_REACH),
        Effect.provideService(AutomationRunRepository, repo),
        Effect.provideService(AutomationFiberBridge, inlineBridge),
        Effect.provideService(TemplateEngine, templates),
        Effect.provideService(AutomationScheduler, scheduler),
        Effect.provideService(RunHistoryJudge, {
          judgeOf: (app) => Effect.succeed(judgeFrom(app, NOTHING_KEPT)),
        })
      ) as Effect.Effect<unknown, never, never>
    )

    const finalised = writes.find((write) => write.op === 'finaliseRun')?.input
    expect(finalised?.['status']).toBe('timed-out')
    const steps = finalised?.['steps'] as ReadonlyArray<Record<string, unknown>>
    expect(steps.map((step) => [step['actionName'], step['status']])).toEqual([
      ['first', 'completed'],
      ['second', 'skipped'],
      ['third', 'skipped'],
    ])
  })
})

/**
 * `first` settles, `second` never does: the server stops while it runs. The
 * repository also stands for the run's write journal, recording every read and
 * clearing of it.
 */
const interruptMidRun = async (onFailure: 'rollback' | 'keep') => {
  const { repo, writes } = recordingRepository()
  const journal = {
    ...repo,
    listRunWrites: (range: Record<string, unknown>) =>
      Effect.sync(() => {
        writes.push({ op: 'listRunWrites', input: range })
        return []
      }),
    clearRunWrites: (range: Record<string, unknown>) =>
      Effect.sync(() => {
        writes.push({ op: 'clearRunWrites', input: range })
      }),
    runWriteTotals: () => Effect.succeed({ entries: 0, bytes: 0, lastSeq: 0 }),
  } as unknown as AutomationRunRepository['Service']
  const stopping = {
    name: 'stop-probe',
    triggers: [{ type: 'manual' }],
    onFailure,
    actions: [
      { name: 'first', type: 'probe', operator: 'ok', props: {} },
      { name: 'second', type: 'probe', operator: 'hang', props: {} },
    ],
  } as unknown as NonNullable<App['automations']>[number]
  const reached = await Effect.runPromise(Deferred.make<void>())
  const ok = (() => Effect.succeed({ status: 'success' })) as unknown as ActionHandler
  const hang = (() =>
    Effect.andThen(Deferred.succeed(reached, undefined), Effect.never)) as unknown as ActionHandler
  const fiber = Effect.runFork(
    // @effect-diagnostics-next-line unsafeEffectTypeAssertion:off -- probe test: only the run repository is provided on purpose; the path under test never reaches the other run services, so the cast declares a requirement set the runtime genuinely satisfies here
    executeAutomationRun({
      name: stopping.name,
      automation: stopping,
      trigger: { type: 'manual' },
      automationId: 'definition-3',
      app: { name: 'probe-app', automations: [stopping] } as unknown as App,
      triggerData: {},
      handlers: new Map<ActionKey, ActionHandler>([
        ['probe/ok' as ActionKey, ok],
        ['probe/hang' as ActionKey, hang],
      ]),
      userId: undefined,
    }).pipe(
      Effect.provideService(OrganizationBoundary, NEUTRAL_REACH),
      Effect.provideService(AutomationRunRepository, journal),
      Effect.provideService(AutomationFiberBridge, inlineBridge),
      Effect.provideService(TemplateEngine, templates),
      Effect.provideService(AutomationScheduler, await makeScheduler())
    ) as Effect.Effect<unknown, never, never>
  )
  await Effect.runPromise(Deferred.await(reached))
  await Effect.runPromise(Fiber.interrupt(fiber))
  return writes
}

describe('a run interrupted by a graceful stop', () => {
  test('keeps the steps it completed', async () => {
    const writes = await interruptMidRun('keep')

    const finalised = writes.find((write) => write.op === 'finaliseRun')?.input
    expect(finalised).toMatchObject({ status: 'failed', error: INTERRUPTED_RUN_ERROR })
    const steps = finalised?.['steps'] as ReadonlyArray<Record<string, unknown>>
    expect(steps.map((step) => [step['actionName'], step['status']])).toEqual([
      ['first', 'completed'],
    ])
  })

  test('undoes the journaled writes of a rollback automation, as the restart sweep does', async () => {
    const writes = await interruptMidRun('rollback')

    const ops = writes.map((write) => write.op)
    expect(ops).toContain('listRunWrites')
    // Undone before it is closed: a run read as ended has nothing left to undo.
    expect(ops.indexOf('clearRunWrites')).toBeLessThan(ops.indexOf('finaliseRun'))
    expect(writes.find((write) => write.op === 'clearRunWrites')?.input).toMatchObject({
      runId: 'run-1',
    })
  })

  test('forgets the journal of an automation that keeps its writes', async () => {
    const writes = await interruptMidRun('keep')

    const ops = writes.map((write) => write.op)
    expect(ops).not.toContain('listRunWrites')
    expect(ops).toContain('clearRunWrites')
  })
})

/**
 * The process cut while the guard closes an interrupted rollback run: before
 * step `cutAt` of the guard's durable steps, that step and every one after it
 * never happen (a stop's deadline, a SIGKILL). The world is the run's row, its
 * journal and the two records its writes created.
 */
const cutWorld = () => {
  const world = {
    status: 'running',
    entries: new Map(
      ['r1', 'r2'].map((recordId, index) => [
        `e${String(index + 1)}`,
        {
          id: `e${String(index + 1)}`,
          seq: index + 1,
          tableName: 'deliveries',
          recordId,
          kind: 'create',
          previous: JSON.stringify({ before: {}, after: { reference: `PO-${recordId}` } }),
        },
      ])
    ),
    /** How many times each record was undone. */
    undone: new Map<string, number>(),
  }
  /**
   * The run repository over `world`; `cutAt` the step that never happens, none when absent.
   * The cut ends the guard there, as a process that dies does: that step and every later
   * one never land, and no fiber is left waiting.
   */
  const storeOver = (cutAt?: number) => {
    const steps = { count: 0 }
    const step = <A>(apply: () => A): Effect.Effect<A> =>
      Effect.suspend(() => {
        const index = steps.count
        steps.count += 1
        return index === cutAt ? Effect.interrupt : Effect.sync(apply)
      })
    const store = {
      finaliseRun: (input: Record<string, unknown>) =>
        step(() => {
          world.status = String(input['status'])
          return row(String(input['id']))
        }),
      recordDefect: () => step(() => undefined),
      listRunWrites: () =>
        step(() => [...world.entries.values()].toSorted((a, b) => b.seq - a.seq)),
      undoRecordWrite: (input: { entryId: string; recordId: string }) =>
        step(() => {
          // One transaction: the record changed back, and its entry deleted with it.
          world.undone.set(input.recordId, (world.undone.get(input.recordId) ?? 0) + 1)
          world.entries.delete(input.entryId)
          return { outcome: 'undone', changes: [] }
        }),
      clearRunWrites: () => step(() => world.entries.clear()),
    } as unknown as AutomationRunRepository['Service']
    return { store }
  }
  return { world, storeOver }
}

const customsHold = {
  name: 'customs-hold',
  triggers: [{ type: 'manual' }],
  onFailure: 'rollback',
  actions: [],
} as unknown as NonNullable<App['automations']>[number]

const customsApp = {
  name: 'probe-app',
  tables: [{ id: 1, name: 'deliveries', fields: [] }],
  automations: [customsHold],
} as unknown as App

/** The guard closing run `run-1` of the customs hold, interrupted by a stop. */
const guardOf = async (store: AutomationRunRepository['Service']) => {
  const run: AdmittedRun = {
    name: customsHold.name,
    automationId: 'definition-4',
    runId: 'run-1',
    triggerData: {},
    admittedAt: new Date(),
    userId: undefined,
    source: { app: customsApp, name: customsHold.name, trigger: { type: 'manual' } },
    finalised: await Effect.runPromise(Ref.make(false)),
  }
  return Effect.runFork(
    finaliseOnAbandon(Effect.interrupt, run).pipe(
      Effect.provideService(OrganizationBoundary, NEUTRAL_REACH),
      Effect.provideService(AutomationRunRepository, store),
      Effect.provideService(TableRepository, NO_FILES)
    )
  )
}

describe('a rollback run whose journal the guard cannot settle', () => {
  test('is left under way for the road of a server that is gone, never closed with writes left', async () => {
    const { world, storeOver } = cutWorld()
    const { store } = storeOver()
    const broken = {
      ...store,
      listRunWrites: () => Effect.die(new TypeError('journal entry of an unexpected shape')),
    } as unknown as AutomationRunRepository['Service']
    const exit = await Effect.runPromise(Fiber.await(await guardOf(broken)))

    // The guard ends as the run did (interrupted), without dying on the journal.
    expect(Exit.isFailure(exit)).toBe(true)
    expect(world.status).toBe('running')
    expect(world.entries.size).toBe(2)
  })
})

describe('a rollback run whose stop is cut while its guard closes it', () => {
  // The guard's durable steps: the journal read, two undos, the journal cleared, the close.
  test.each([0, 1, 2, 3, 4, 5])(
    'cut before step %i: never ended with writes left to undo, and the next life undoes each write once',
    async (cutAt) => {
      const { world, storeOver } = cutWorld()
      const { store } = storeOver(cutAt)
      const fiber = await guardOf(store)
      await Effect.runPromise(Fiber.await(fiber))

      // The invariant, wherever the cut fell: a run read as ended has nothing left to undo.
      if (world.status !== 'running') expect(world.entries.size).toBe(0)

      // The next life: a run still under way is taken by the road of a server that is gone
      // (the lapse of its hold, the next boot, the stuck-run sweep), which closes it FIRST
      // and then settles its journal, as those roads do.
      if (world.status === 'running') {
        world.status = 'failed'
        const next = storeOver().store
        await Effect.runPromise(
          rollBackClosedRuns(customsApp, [{ id: 'run-1', automationName: customsHold.name }]).pipe(
            Effect.provideService(OrganizationBoundary, NEUTRAL_REACH),
            Effect.provideService(AutomationRunRepository, next),
            Effect.provideService(TableRepository, NO_FILES)
          )
        )
      }
      expect(world.entries.size).toBe(0)
      expect(Object.fromEntries(world.undone)).toEqual({ r1: 1, r2: 1 })
    }
  )
})
