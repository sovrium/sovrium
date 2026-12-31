/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Start the automations whose form trigger runs on `event: opened`, once per
 * opening of their form (`form-opening-service.ts` says what an opening is).
 *
 * One look at every watched form: what was last seen of each is one read of
 * the openings ledger; a form first seen is recorded as it is and runs
 * nothing; a form that closed is recorded closed. A form that opened is an
 * opening, and an opening is never lost and never run twice:
 *
 * 1. ONE transaction claims it and writes its runs as `queued` rows marked as
 *    an opening's (none when the form already holds its `maxSubmissions`
 *    counted answers). A claim another server made already queues nothing.
 * 2. Only then is the form recorded as seen open. A sweep that fails before
 *    this looks again at the next tick: the form still reads as closed, and
 *    the claim either lands then or is found made.
 * 3. Every sweep, the first after a boot included, starts each queued opening
 *    run it finds, claimed from `queued` to `running` by compare-and-set, so
 *    each runs once: a server stopped after the transaction runs them at its
 *    next sweep.
 *
 * Each run has no starter: it acts as the automation's `runAs` account when
 * it names one, as the system otherwise, and flood protection admits it as it
 * starts, like any run nobody started by hand. Its trigger data is the form's,
 * never a person's. A queued run whose automation is gone, paused or
 * disabled, or no longer runs when its form opens, is cancelled with that
 * reason instead (`queuedOpeningRunRefusal`), so no queued run waits forever.
 * Every sweep reads the queued opening runs, even when no enabled automation
 * watches an opening any more; the forms are read only when one does.
 */

import { Clock, Effect } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import {
  FormOpeningRepository,
  type FormSeenState,
  type QueuedOpeningRun,
  type QueuedOpeningRunInput,
} from '@/application/ports/repositories/forms/form-opening-repository'
import { FormSubmissionRepository } from '@/application/ports/repositories/forms/form-submission-repository'
import { AutomationFiberBridge } from '@/application/ports/services/automation-fiber-bridge'
import { ServerOrigin } from '@/application/ports/services/server-origin'
import { CAP_COUNTED_STATUSES } from '@/application/use-cases/forms/submit-form-ledger'
import { isAutomationOperationallyEnabled } from '@/domain/models/app/automations/automation-operational-state'
import { isConfidentialRun } from '@/domain/models/app/automations/confidential-run-service'
import {
  formOpenedTriggerData,
  formsWatchedForOpenings,
  isFormTriggerOn,
  openingIsFull,
  openingStepOf,
  queuedOpeningRunRefusal,
} from '@/domain/models/app/automations/form-opening-service'
import { boundStoredTriggerBody } from '@/domain/models/app/automations/stored-trigger-body-service'
import {
  firstMatchingTrigger,
  triggerNamedOrFirst,
} from '@/domain/models/app/automations/trigger-entries-service'
import { triggerEntryName } from '@/domain/models/app/automations/trigger-list-validation'
import { logError } from '@/infrastructure/logging/logger'
import { defaultActionHandlers } from './action-handlers/registry'
import { resolveAutomationIdSilent } from './dispatch-automation-trigger'
import { loadPausedAutomationNames } from './paused-automation-names'
import { executeAutomationRun } from './run-automation'
import type { TriggerData } from './resolve-trigger-data'
import type { ExecuteAutomationRunRequirements } from './run-automation'
import type { AutomationPauseRepository } from '@/application/ports/repositories/automations/automation-pause-repository'
import type { App } from '@/domain/models/app'

type Form = NonNullable<App['forms']>[number]

/** The services one sweep reads. */
export type FormOpeningSweepRequirements =
  | ExecuteAutomationRunRequirements
  | FormOpeningRepository
  | FormSubmissionRepository
  | AutomationPauseRepository
  | AutomationFiberBridge
  | ServerOrigin

/**
 * What a sweep does beside the openings ledger, as programs it is handed: the
 * runs an opening queues, the answers a form holds, and the start of a run.
 * The scheduled sweep hands it the server's own; a test hands it stand-ins,
 * with the ledger itself provided as `FormOpeningRepository`.
 */
export interface OpeningSweepSteps<R> {
  readonly plannedRuns: (form: Form) => Effect.Effect<readonly QueuedOpeningRunInput[], never, R>
  readonly countedAnswers: (form: Form) => Effect.Effect<number, unknown, R>
  readonly startRun: (run: QueuedOpeningRun) => Effect.Effect<void, never, R>
}

/** Whether an automation is enabled now, judged against the operational pauses. */
const enabledIn = (app: App, paused: ReadonlySet<string>) => (name: string) => {
  const automation = app.automations?.find((entry) => entry.name === name)
  return automation !== undefined && isAutomationOperationallyEnabled(automation, paused)
}

/** The answers counting toward the form's bound: none read when it declares no bound. */
const countedAnswersOf = <R>(form: Form, steps: OpeningSweepSteps<R>) =>
  form.availability?.maxSubmissions === undefined ? Effect.succeed(0) : steps.countedAnswers(form)

/** One look at one watched form: record what changed, and claim an opening once. */
const lookAt = <R>(
  form: Form,
  steps: OpeningSweepSteps<R>,
  input: { readonly seen: FormSeenState | undefined; readonly now: Date }
) =>
  Effect.gen(function* () {
    const { seen } = input
    const step = openingStepOf(
      form,
      seen === undefined ? undefined : { isOpen: seen.isOpen, sinceMs: seen.since.getTime() },
      input.now.getTime()
    )
    if (step.kind === 'unchanged') return
    const repo = yield* FormOpeningRepository
    if (step.kind === 'record') return yield* repo.markSeen(form.name, step.isOpen, input.now)
    const full = openingIsFull(form, yield* countedAnswersOf(form, steps))
    const runs = full ? [] : yield* steps.plannedRuns(form)
    yield* repo.claimOpening(form.name, step.openingKey, input.now, runs)
    yield* repo.markSeen(form.name, true, input.now)
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError(`[form-openings] the form ${form.name} was not looked at`, cause))
    ),
    // effect-swallow: logged above; nothing recorded the form open, so the next sweep looks again.
    Effect.ignoreCause
  )

/** Claim each queued opening run by compare-and-set, and start the ones this sweep claimed. */
const startQueuedRuns = <R>(steps: OpeningSweepSteps<R>, nowMs: number) =>
  Effect.gen(function* () {
    const repo = yield* FormOpeningRepository
    const now = new Date(nowMs)
    const queued = yield* repo.queuedOpeningRuns
    return yield* Effect.forEach(
      queued,
      (run) =>
        Effect.gen(function* () {
          if (!(yield* repo.claimQueuedOpeningRun(run.runId, now))) return false
          yield* steps.startRun(run)
          return true
        }).pipe(
          Effect.tapCause((cause) =>
            Effect.sync(() =>
              logError('[form-openings] a queued opening run was not claimed', cause)
            )
          ),
          // effect-swallow: logged above; a run still queued is claimed by the next sweep.
          Effect.catchCause(() => Effect.succeed(false))
        ),
      { concurrency: 1 }
    )
  })

/**
 * One sweep at `nowMs` of the forms `enabled` automations watch: record and
 * claim each opening, then start every queued opening run. Answers how many
 * runs it started.
 */
export const sweepOpeningsOnce = <R>(
  app: App,
  steps: OpeningSweepSteps<R>,
  input: { readonly nowMs: number; readonly enabled: (name: string) => boolean }
): Effect.Effect<number, unknown, R | FormOpeningRepository> =>
  Effect.gen(function* () {
    const forms = formsWatchedForOpenings(app, input.enabled)
    if (forms.length > 0) {
      const now = new Date(input.nowMs)
      const seen = yield* (yield* FormOpeningRepository).seenStates(forms.map((form) => form.name))
      yield* Effect.forEach(
        forms,
        (form) => lookAt(form, steps, { seen: seen.get(form.name), now }),
        { concurrency: 1, discard: true }
      )
    }
    const started = yield* startQueuedRuns(steps, input.nowMs)
    return started.filter(Boolean).length
  }).pipe(Effect.withSpan('automations.sweep-openings-once'))

/** The runs an opening of `form` queues: one per enabled automation watching it open. */
const plannedRunsOf = (app: App, enabled: (name: string) => boolean) => (form: Form) =>
  Effect.gen(function* () {
    const origin = yield* (yield* ServerOrigin).current
    const data = formOpenedTriggerData(form, app.links, origin)
    const triggerData = boundStoredTriggerBody({ body: data, ...data } as TriggerData) as unknown
    const planned = yield* Effect.forEach(app.automations ?? [], (automation) =>
      Effect.gen(function* () {
        if (!enabled(automation.name)) return []
        const trigger = firstMatchingTrigger(automation, 'form', (entry) =>
          isFormTriggerOn(entry, form.name, 'opened')
        )
        if (trigger === undefined) return []
        const automationId = yield* resolveAutomationIdSilent(automation.name, automation)
        if (automationId === undefined) return []
        const confidential = isConfidentialRun({ automation })
        return [{ automationId, triggerName: triggerEntryName(trigger), triggerData, confidential }]
      })
    )
    return planned.flat()
  })

/**
 * Start one claimed opening run in the background, as the run its row
 * records; or cancel it, with the reason on the run, when its automation will
 * not take it (removed, paused, disabled, or no longer watching the opening).
 */
const startClaimedRun = (app: App, enabled: (name: string) => boolean) => (run: QueuedOpeningRun) =>
  Effect.gen(function* () {
    const repo = yield* AutomationRunRepository
    const row = yield* repo.findById(run.runId)
    const automation = app.automations?.find((entry) => entry.name === row?.automationName)
    const refusal = queuedOpeningRunRefusal(row === undefined ? undefined : automation, {
      enabled: automation !== undefined && enabled(automation.name),
      formName: run.formName,
    })
    if (row === undefined || automation === undefined || refusal !== undefined) {
      const now = new Date(yield* Clock.currentTimeMillis)
      yield* repo.finaliseRun({
        id: run.runId,
        status: 'cancelled',
        error: refusal,
        completedAt: now,
      })
      return
    }
    const execution = executeAutomationRun({
      name: automation.name,
      automation,
      trigger: triggerNamedOrFirst(automation, row.triggerName ?? undefined),
      automationId: row.automationId,
      app,
      triggerData: (row.triggerData ?? {}) as TriggerData,
      handlers: defaultActionHandlers,
      userId: undefined,
      persistedRunId: run.runId,
      queuedOpening: { queuedAt: run.queuedAt },
    }).pipe(Effect.asVoid)
    const bridge = yield* AutomationFiberBridge
    yield* Effect.forkDetach(bridge.trackBackground('form-opening', execution))
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[form-openings] an opening run failed to start', cause))
    ),
    // effect-swallow: logged above; the run's row says where it stopped.
    Effect.ignoreCause
  )

/** The steps the scheduled sweep runs with: the server's own services. */
const liveSweepSteps = (
  app: App,
  enabled: (name: string) => boolean
): OpeningSweepSteps<FormOpeningSweepRequirements> => ({
  plannedRuns: plannedRunsOf(app, enabled),
  countedAnswers: (form) =>
    FormSubmissionRepository.use((repo) =>
      repo.countByFormNameAndStatus({ formName: form.name, statuses: CAP_COUNTED_STATUSES })
    ),
  startRun: startClaimedRun(app, enabled),
})

/** Sweep the watched forms once; answers how many opening runs it started. */
export const sweepFormOpenings = (
  app: App
): Effect.Effect<number, never, FormOpeningSweepRequirements> =>
  Effect.gen(function* () {
    const enabled = enabledIn(app, yield* loadPausedAutomationNames)
    const nowMs = yield* Clock.currentTimeMillis
    return yield* sweepOpeningsOnce(app, liveSweepSteps(app, enabled), { nowMs, enabled })
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[form-openings] the sweep failed', cause))
    ),
    // effect-swallow: logged above; the next sweep looks again, and a claimed opening never runs twice.
    Effect.catchCause(() => Effect.succeed(0)),
    Effect.withSpan('automations.sweep-form-openings')
  )

/**
 * Whether the sweep is armed: some automation watches a form's opening, or a
 * run an opening queued is still waiting (its automation since removed,
 * paused or disabled), which the sweep then starts or cancels. A ledger that
 * cannot be read arms it, so a waiting run is never left behind.
 */
export const armsFormOpeningSweep = (
  app: App
): Effect.Effect<boolean, never, FormOpeningRepository> =>
  formsWatchedForOpenings(app).length > 0
    ? Effect.succeed(true)
    : Effect.gen(function* () {
        const queued = yield* (yield* FormOpeningRepository).queuedOpeningRuns
        return queued.length > 0
      }).pipe(
        Effect.tapCause((cause) =>
          Effect.sync(() =>
            logError('[form-openings] the queued opening runs could not be read at start', cause)
          )
        ),
        // effect-swallow: logged above; arming the sweep reads the ledger again every tick.
        Effect.orElseSucceed(() => true),
        Effect.withSpan('automations.arms-form-opening-sweep')
      )
