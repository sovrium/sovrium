/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One segment of a run resumed after a long wait, run in the run's OWN row.
 *
 * A resumed segment is admitted like any run — it takes a concurrency slot for
 * as long as it runs (a parked run holds none), its canceller registered by
 * the caller before the claim —
 * then runs its {@link ResumeSegmentPlan} under what remains of the automation
 * `timeout`: only active time counts, summed over the segments. A run a person
 * started by hand resumes as that person, after checking she still stands.
 *
 * Its steps are appended after the row it paused on; the paused row itself is
 * completed — a wait step's with `resumedAt`, a loop's or a path's with the
 * container's new record. A wait further on parks the run again, with a new
 * cursor, exactly as the first one did.
 */

import { Effect, Ref } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { AutomationFiberBridge } from '@/application/ports/services/automation-fiber-bridge'
import { AutomationScheduler } from '@/application/ports/services/automation-scheduler'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { TemplateEngine } from '@/application/ports/services/template-engine'
import { withKeptWriteMark } from '@/application/ports/services/write-context'
import { isConfidentialRun } from '@/domain/models/app/automations/confidential-run-service'
import { mailOriginFromRow } from '@/domain/models/app/automations/mail-origin-service'
import { triggerNamedOrFirst } from '@/domain/models/app/automations/trigger-entries-service'
import { logError } from '@/infrastructure/logging/logger'
import { restoreHydratedTrigger } from '../restore-hydrated-trigger'
import {
  dispatchPostRunFailureEffects,
  executeAutomationRun,
  resolveAutomationId,
} from '../run-automation'
import { resolveRunTimeoutMs, runActionsWithTimeout } from './action-loop'
import { buildAutomationInvoker } from './automation-call-invoker'
import { resolveConcurrencyLimit } from './concurrency-limit'
import { finaliseOnAbandon } from './defect-finaliser'
import { handedInheritanceOf } from './handed-values'
import { actingAs, inheritedRunAsAddress, refusedRunAs, resolveRunAs } from './run-as-account'
import { clearBodyUnderWay } from './run-body-storage'
import { restoreRunLedgers, type RunLedgers } from './run-ledger-persistence'
import { finalisePausableRun } from './run-persistence'
import { withPriorTolerated } from './run-status'
import { stepRowOf } from './run-step-rows'
import { withWriteJournal } from './run-write-journal'
import { segmentStarterOf } from './segment-starter'
import { unlessStarterGone } from './starter-standing'
import { executedSteps } from './step-budget'
import { buildStepContext, withStoreValues } from './step-context'
import { readStoreVariables } from './store-variables'
import { EMPTY_RUN_ACCUMULATOR, type RunAccumulator, type RunRequirements } from './types'
import { createCalledWriteOnlyValues, type WriteOnlyInheritance } from './write-only-values'
import type { ActionHandler, ActionKey } from '../action-handlers'
import type { TriggerData } from '../resolve-trigger-data'
import type { ResumeSegmentPlan } from './resume-plan'
import type {
  CreateStepInput,
  PersistedRun,
} from '@/application/ports/repositories/automations/automation-run-repository'
import type { App } from '@/domain/models/app'
import type { Trigger } from '@/domain/models/app/automations/trigger'

/** What a resumed segment runs. */
export interface ResumedSegmentInput {
  readonly app: App
  readonly handlers: ReadonlyMap<ActionKey, ActionHandler>
  readonly automation: NonNullable<App['automations']>[number]
  readonly automationId: string
  readonly run: PersistedRun
  readonly segment: ResumeSegmentPlan
}

const boundAutomationInvoker = buildAutomationInvoker({
  resolveAutomationId,
  executeAutomationRun,
})

const triggerDataOf = (raw: unknown): TriggerData =>
  raw !== null && typeof raw === 'object' ? (raw as TriggerData) : {}

/** The entry that started the run, by the name it recorded. */
const runEntryOf = ({ automation, run }: ResumedSegmentInput): Trigger =>
  triggerNamedOrFirst(automation, run.triggerName)

/** Who the segment runs as: the person who started the run by hand, or the system. */
const startedByOf = (run: PersistedRun) => segmentStarterOf(run)

/** Rewrite one step row of the run, its failure logged: the run's outcome stands regardless. */
const rewriteStep = (runId: string, step: CreateStepInput) =>
  Effect.gen(function* () {
    const repo = yield* AutomationRunRepository
    const result = yield* Effect.result(repo.updateStep({ runId, step }))
    if (result._tag === 'Failure') {
      logError('[automation] failed to complete the step a resumed run paused on', result.failure)
    }
  })

/**
 * Store the segment: the paused row completed, the new step rows appended
 * after it, the run's status, active time and — when it parked again — its
 * new resume time and cursor.
 */
const storeSegment = (
  input: ResumedSegmentInput,
  state: RunAccumulator,
  timing: { readonly admittedAt: Date; readonly finishedAt: Date },
  stored: { readonly ledgers: RunLedgers; readonly stepExecutions: number }
) =>
  Effect.gen(function* () {
    const { run, segment } = input
    const [first, ...rest] = state.steps
    const reentered = segment.container !== undefined && first !== undefined
    // A segment cancelled before it ran leaves the wait step as it parked.
    const ranNothing = state.runStatus === 'cancelled' && state.steps.length === 0
    if (segment.waitRow !== undefined && !ranNothing) yield* rewriteStep(run.id, segment.waitRow)
    if (reentered) {
      yield* rewriteStep(run.id, stepRowOf(first, segment.pausedRow, timing.finishedAt))
    }
    yield* finalisePausableRun({
      runId: run.id,
      automationId: input.automationId,
      engineStatus: state.runStatus,
      engineError: state.runError,
      triggerData: triggerDataOf(run.triggerData),
      startedAt: timing.admittedAt,
      finishedAt: timing.finishedAt,
      steps: reentered ? rest : state.steps,
      // The starter and its markers, as the first segment passed them: a fallback row keeps both.
      ...startedByOf(run),
      // Its ledgers: a segment pausing again keeps the files the run stored and read.
      source: { ...sourceOf(input), ledgers: stored.ledgers },
      segment: { stepIndexBase: segment.pausedRow + 1, priorActiveMs: run.durationMs ?? 0 },
      // Counted from what the run executed before this segment, for the next one to count from.
      stepExecutions: stored.stepExecutions,
      ...(state.forgetsWrites === undefined ? {} : { forgetsWrites: state.forgetsWrites }),
      ...(state.runStatus.startsWith('waiting-') ? { park: state.park } : {}),
    })
  })

/** What the run's row records it started as: its app, automation, trigger entry and mark. */
const sourceOf = (input: ResumedSegmentInput) => ({
  app: input.app,
  name: input.automation.name,
  trigger: runEntryOf(input),
  // The mark it started with decides at its end, whatever the config says now.
  confidential: input.run.confidential === true,
  // The values it was handed, which a fallback row stores masked.
  writeOnly: resumedWriteOnly(input.run),
})

/** What a resumed segment inherits: a fresh ledger, and the values its row says it was handed. */
const resumedWriteOnly = (run: PersistedRun): WriteOnlyInheritance => ({
  blind: false,
  called: createCalledWriteOnlyValues(),
  ...handedInheritanceOf(run),
})

/**
 * Run the segment's actions under what remains of the run timeout, with the
 * run's ledgers and its step count so far: answers the segment's state and the
 * step executions of the whole run.
 */
const runSegmentActions = (input: ResumedSegmentInput, ledgers: RunLedgers) =>
  Effect.gen(function* () {
    const { app, handlers, automation, run, segment } = input
    const startedBy = startedByOf(run)
    const services = yield* Effect.context<RunRequirements>()
    const runProgram = (yield* AutomationFiberBridge).promiseRunner(services)
    // Who the steps act as, resolved again: a `runAs` account banned while it waited stops the run.
    const runAs = yield* resumedRunAs(input)
    const stored = yield* readStoreVariables({ app, steps: automation }) // read again on resume
    const base = buildStepContext({
      name: automation.name,
      automationId: input.automationId,
      app,
      automation,
      trigger: runEntryOf(input),
      // Its record's related rows read as their ids again, as before the pause.
      triggerData: restoreHydratedTrigger(app, runEntryOf(input), triggerDataOf(run.triggerData)),
      handlers,
      ...startedBy,
      ...(runAs.kind === 'account' ? actingAs(runAs.account) : {}),
      runId: run.id,
      runProgram,
      templates: yield* TemplateEngine,
      processEnv: withStoreValues(yield* ProcessEnv, stored),
      ledgers,
      // The step ceiling counts what the run executed before its pause.
      priorStepExecutions: run.stepExecutions ?? 0,
      confidential: run.confidential === true,
      // The mail mark it started with: a resumed segment is still mail-started.
      ...mailOriginArgOf(run),
      // Handed again: its steps receive the real values, its records mask them.
      writeOnly: resumedWriteOnly(run),
    })
    const container = segment.container === undefined ? {} : { container: segment.container }
    // The whole sequence, started past the pause: a later `flow/goto` can jump back before it.
    // Its write journal spans the pause: the rows of the run before it are its own.
    const ctx = yield* withWriteJournal(
      { ...base, resume: { base: 0, ...container } },
      automation,
      run.id
    )
    const remainingMs = resolveRunTimeoutMs(automation, base.processEnv) - (run.durationMs ?? 0)
    const steps = runActionsWithTimeout(segment.sequence, ctx, {
      startAt: segment.base,
      timeoutMs: Math.max(1, remainingMs),
      skipActionNames: new Set(),
      seedOutputs: segment.seedOutputs,
      automationInvoker: boundAutomationInvoker,
    })
    const ran =
      runAs.kind === 'refused'
        ? refusedRunAs(runAs.address)
        : 'refused' in stored
          ? stored.refused
          : yield* unlessStarterGone({ ...startedBy, checkStarterStanding: true }, steps)
    return { ran, stepExecutions: yield* executedSteps(base.stepBudget) }
  })

/** Who a resumed segment acts as: its automation's `runAs`, or the one its caller handed on. */
const resumedRunAs = (input: ResumedSegmentInput) =>
  Effect.gen(function* () {
    const { app, automation, run } = input
    if (run.startedByHand) {
      return yield* resolveRunAs({ app, declared: undefined, startedByHand: true })
    }
    const declared = automation.runAs ?? (yield* inheritedRunAsAddress(app, run))
    return yield* resolveRunAs({ app, declared })
  })

/** The admitted segment: run, stored, released, its failure fanned out like any run's. */
const runAdmittedSegment = (
  input: ResumedSegmentInput,
  admission: {
    readonly admittedAt: Date
    readonly finalised: Ref.Ref<boolean>
    /** Gives the segment's slot back once; its scope gives it back otherwise. */
    readonly releaseSlot: Effect.Effect<void>
  }
) =>
  Effect.gen(function* () {
    const { run, automation } = input
    const scheduler = yield* AutomationScheduler
    // The files the run stored and read before it paused, less any changed meanwhile.
    const ledgers = yield* restoreRunLedgers(run.filesLedger)
    // A cancel that came while the segment waited for its slot: nothing runs.
    const { ran, stepExecutions } = (yield* scheduler.isCancelled(run.id))
      ? { ran: EMPTY_RUN_ACCUMULATOR, stepExecutions: run.stepExecutions ?? 0 }
      : yield* runSegmentActions(input, ledgers)
    const state: RunAccumulator = (yield* scheduler.isCancelled(run.id))
      ? { ...ran, runStatus: 'cancelled', runError: ran.runError ?? 'Run cancelled' }
      : withPriorTolerated(ran, input.segment.priorTolerated)
    const finishedAt = new Date()
    const timing = { admittedAt: admission.admittedAt, finishedAt }
    yield* storeSegment(input, state, timing, { ledgers, stepExecutions })
    yield* Ref.set(admission.finalised, true)
    // Given back before the failure fan-out; the caller's scope drops the canceller.
    yield* admission.releaseSlot
    yield* dispatchPostRunFailureEffects({
      app: input.app,
      // Its alert and handlers read the error as its mark says: the withheld note when marked.
      automation: { ...automation, confidential: isConfidentialRun({ automation, ...run }) },
      trigger: runEntryOf(input),
      name: automation.name,
      runId: run.id,
      finalState: state,
      startedAtDate: admission.admittedAt,
      finishedAtDate: finishedAt,
      // Nothing in memory: what the run indexed, its segments before the pause included,
      // is read from its row, which a failed run keeps whatever history it keeps.
      reads: { refs: [], calledRuns: [] },
    })
    return state
  })

/**
 * Run one resumed segment of a claimed run, from admission to its stored
 * outcome. Answers the segment's final state.
 */
export const runResumedSegment = (
  input: ResumedSegmentInput
): Effect.Effect<RunAccumulator, never, RunRequirements> =>
  Effect.gen(function* () {
    const { run, automation } = input
    // Under way again: a minimal or none run takes its body off the row, and runs on this one.
    yield* clearBodyUnderWay(runEntryOf(input), run.id, run.triggerData)
    // The canceller is registered by the caller before its claim (`resume-delayed-runs.ts`).
    // The slot belongs to this segment's scope: interrupted while it waits, it takes none.
    const releaseSlot = yield* (yield* AutomationScheduler).admit(
      automation.name,
      resolveConcurrencyLimit(automation, yield* ProcessEnv)
    )
    const admittedAt = new Date()
    const finalised = yield* Ref.make(false)
    return yield* finaliseOnAbandon(
      runAdmittedSegment(input, { admittedAt, finalised, releaseSlot }),
      {
        name: automation.name,
        automationId: input.automationId,
        runId: run.id,
        triggerData: triggerDataOf(run.triggerData),
        admittedAt,
        userId: startedByOf(run).userId,
        source: sourceOf(input),
        finalised,
      }
    )
  }).pipe(
    Effect.scoped,
    // The mutation id of the request that started it: its later change events still carry it.
    withKeptWriteMark(input.run.writeMark),
    Effect.withSpan('automations.run-resumed-segment')
  )

/** The mail mark a resumed run's row carries, as a step-context argument. */
const mailOriginArgOf = (run: Parameters<typeof mailOriginFromRow>[0]) => {
  // A resumed run of a mail chain reads the records its chain wrote from the chain's root.
  const mailOrigin = mailOriginFromRow(run)
  return mailOrigin === undefined ? {} : { mailOrigin }
}
