/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { InProcessDepths } from '@/application/ports/services/app-self-dispatch'
import { underMessageRunOf } from '@/application/ports/services/message-run'
import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { isAutomationOperationallyEnabled } from '@/domain/models/app/automations/automation-operational-state'
import { isConfidentialRun } from '@/domain/models/app/automations/confidential-run-service'
import {
  replacedBetween,
  replacedInStored,
  withReplacedValues,
} from '@/domain/models/app/automations/replaced-values-service'
import {
  OUTSIDE_RELAY,
  parseRelay,
  type RunRelay,
} from '@/domain/models/app/automations/run-relay-service'
import {
  handStarterOfStoredRun,
  type StoredRunStarter,
} from '@/domain/models/app/automations/run-starter-service'
import {
  hasRunEnded,
  isRunPaused,
  keepsMinimalHistory,
} from '@/domain/models/app/automations/trigger/trigger-history-service'
import { redactRunTriggerData } from '@/domain/models/app/automations/trigger/webhook-credential-headers-service'
import { triggerNamedOrFirst } from '@/domain/models/app/automations/trigger-entries-service'
import { defaultActionHandlers, type ActionHandler, type ActionKey } from './action-handlers'
import { loadPausedAutomationNames } from './paused-automation-names'
import { handedSignals } from './run/follower-signals'
import { heldTriggerDataOf } from './run/handed-values'
import { planReplay, wasRolledBack } from './run/replay-plan'
import { replayInheritedRunAs } from './run/run-as-account'
import { readsGoneOnWith } from './run/run-refs-hand-over'
import { wordOfReplay } from './run/run-word'
import { inReachRunStartedIn, underItsStart } from './run/stored-run-reach'
import { isUnfollowed } from './run/unsaid-run'
import { createCalledWriteOnlyValues, maskValues } from './run/write-only-values'
import {
  executeAutomationRun,
  resolveAutomationId,
  type ExecuteAutomationRunRequirements,
  type RunAutomationError,
  type RunAutomationResult,
} from './run-automation'
import { judgedRunOf, judgeOf, toGoOnFrom } from './run-password-view'
import type { TriggerData } from './resolve-trigger-data'
import type { SelfCallInheritance } from './run/step-context'
import type { AutomationPauseRepository } from '@/application/ports/repositories/automations/automation-pause-repository'
import type {
  AutomationRunDatabaseError,
  PersistedRun,
  PersistedStep,
} from '@/application/ports/repositories/automations/automation-run-repository'
import type { RunHistoryJudge } from '@/application/ports/services/run-history-judge'
import type { App } from '@/domain/models/app'

/**
 * Error tags surfaced by the replay flow that do not fit the existing
 * `RunAutomationError` set. Mapped to HTTP responses by the route handler.
 *
 * `AutomationRunDatabaseError` is a member in its own right, NOT folded into
 * `AutomationRunNotFound`. A `mapError(() => AutomationRunNotFound)` over the
 * repository read answers "no such run" when the truth is "the store did not
 * answer": a 404 for a run the caller can see, and a non-alerting one for the
 * operator with the database on fire. Absence is decided from an `undefined`
 * row; a failure stays a failure and reaches the route as a 5xx.
 */
export type ReplayAutomationRunError =
  | RunAutomationError
  | AutomationRunDatabaseError
  | { readonly _tag: 'AutomationRunNotFound'; readonly runId: string }
  | { readonly _tag: 'AutomationRunMismatch'; readonly runId: string; readonly name: string }
  /**
   * Nothing to replay: a `history: 'minimal'` run kept no trigger data and none was
   * supplied, or an erasure emptied the run, whatever was supplied.
   */
  | { readonly _tag: 'AutomationRunHistoryNotKept'; readonly runId: string }

/** What a replay takes: what a run does, and the judge of the run it replays. */
export type ReplayRequirements =
  ExecuteAutomationRunRequirements | AutomationPauseRepository | RunHistoryJudge

/**
 * Options for {@link replayAutomationRun}. Mirrors the manual/webhook entry
 * points but adds a `runId` (the persisted run to resume) and an optional
 * `triggerData` override that the caller may pass to differentiate the
 * replay from the original trigger.
 */
export interface ReplayAutomationRunOptions {
  readonly name: string
  readonly runId: string
  readonly app: App
  /**
   * Optional trigger data override. When omitted the replay reuses the
   * original run's `triggerData` so authors can re-fire a flow with the
   * same context. The replay endpoint passes the incoming POST body
   * verbatim — empty body means "reuse the original".
   */
  readonly triggerData?: TriggerData
  readonly handlers?: ReadonlyMap<ActionKey, ActionHandler>
  /**
   * The person the replay acts as, when one is named (the console's retry
   * names its admin). Omitted: the run's own starter, or the system.
   */
  readonly userId?: string
  /**
   * A replay a request the app sent to itself asked for: the asking run's
   * depths, the asking run as its relay (whether or not it supplied trigger
   * data), and the asking chain's write-only ledger, as a webhook started that
   * way inherits them.
   */
  readonly selfCall?: SelfCallInheritance
  /** Told the new run's id once it runs (`ExecuteAutomationRunInput.onAdmitted`). */
  readonly onAdmitted?: (runId: string) => void
}

/**
 * Resolve the automation by name AND verify it matches the run's automation
 * id. Returns the schema definition so the run loop can drive execution.
 *
 * Automations that are OFF are NOT replayable — whether disabled in config or
 * operationally paused, the operator turned them off for a reason, and a replay
 * is a NEW run. Surfacing a 404 keeps the replay contract aligned with the
 * trigger contract (off = invisible).
 */
const resolveReplayTarget = (
  app: App,
  name: string,
  pausedNames: ReadonlySet<string>
): Effect.Effect<NonNullable<App['automations']>[number], ReplayAutomationRunError> => {
  const automation = app.automations?.find((a) => a.name === name)
  if (!automation) return Effect.fail({ _tag: 'AutomationNotFound' as const, name })
  if (!isAutomationOperationallyEnabled(automation, pausedNames))
    return Effect.fail({ _tag: 'AutomationNotFound' as const, name })
  return Effect.succeed(automation)
}

/**
 * Who a replay runs as — see the call site. A starter banned since is not run
 * as; a called run acts as the account its caller acted as (`runAs`), found
 * again up its relay.
 */
const replayActorOf = (app: App, run: StoredRunStarter & PersistedRun, actingUserId?: string) =>
  Effect.gen(function* () {
    if (actingUserId !== undefined) return { userId: actingUserId }
    const starter = handStarterOfStoredRun(run)
    if (starter !== undefined) return { ...starter, checkStarterStanding: true } as const
    return { userId: undefined, ...(yield* replayInheritedRunAs(app, run)) }
  })

/**
 * The trigger data a replay reuses: what started the run, as the run received
 * it, with its credential headers hidden, as every read of the run shows them.
 * A value an in-process start handed it is not in an ended run's row, and is
 * not given to the replay of one that waits: a step that would read it does
 * not run.
 */
const replayedDataOf = (
  run: PersistedRun,
  automation: Parameters<typeof redactRunTriggerData>[1]
): TriggerData => {
  const held = redactRunTriggerData(heldTriggerDataOf(run), automation)
  const masked = maskValues(held, run.handedValues ?? [])
  return withReplacedValues(
    masked,
    replacedInStored(masked, [...replacedBetween(held, masked).keys()])
  ) as TriggerData
}

/**
 * What a replay knows of the run it replays: the passwords that run was sent,
 * which its own history hides and its own steps open the account with, and,
 * unless it was given other data, what that run said of them (`run-word.ts`).
 */
const replayLedger = (
  run: PersistedRun,
  { app, selfCall, triggerData }: ReplayAutomationRunOptions,
  steps: { readonly recorded: readonly PersistedStep[]; readonly skipped: ReadonlySet<string> }
) =>
  Effect.gen(function* () {
    const writeOnly = selfCall?.writeOnly ?? { blind: false, called: createCalledWriteOnlyValues() }
    run.sentPasswords?.forEach((password) => writeOnly.called.recordPassword(password))
    if (triggerData !== undefined) return { writeOnly }
    const original = judgedRunOf(run)
    const before = wordOfReplay(app, run.automationName, {
      word: original.word,
      unfollowed: isUnfollowed(yield* judgeOf(app), original),
      passedOver: steps.recorded
        .filter(({ actionName }) => steps.skipped.has(actionName))
        .map(({ actionName, nested }) => ({ name: actionName, ranOthers: isRecord(nested) })),
    })
    return { writeOnly: { ...writeOnly, before } }
  })

/**
 * How the replayed run ended. One closed on an internal error stopped inside a
 * step, but a run that keeps no steps cannot say which of them settled.
 */
const howItEnded = (
  run: PersistedRun,
  automation: NonNullable<App['automations']>[number],
  trigger: Parameters<typeof keepsMinimalHistory>[0]
): Parameters<typeof planReplay>[2] => ({
  status: run.status,
  rolledBack: wasRolledBack(automation, run.status),
  stoppedInside:
    run.defect !== undefined &&
    !keepsMinimalHistory(trigger) &&
    !isConfidentialRun({ automation, ...run }),
})

/**
 * Whether a minimal or none run's row still holds the trigger data it started
 * on: one paused, which stores it for its resume, or one that ended before its
 * level dropped it. Under way, its row holds it without the body.
 */
const keptWhole = (run: { readonly status: string; readonly triggerData: unknown }): boolean =>
  run.triggerData !== null && (isRunPaused(run.status) || hasRunEnded(run.status))

/**
 * Whether a run kept too little to be replayed. One an erasure emptied never is: its steps'
 * values are gone too, and it was about someone gone, so new trigger data does not make it one
 * to go on with. Otherwise new trigger data is enough, and without it a run is not replayed
 * when it kept none, or no body: one of a `history: 'minimal'` trigger, or a confidential one
 * (`confidential-run-service.ts`), whose own mark decides whatever the config says now.
 */
const hasNothingToReplay = (
  run: PersistedRun,
  automation: NonNullable<App['automations']>[number],
  supplied: TriggerData | undefined
): boolean => {
  if (run.valuesErasedAt !== null) return true
  if (supplied !== undefined) return false
  const trigger = triggerNamedOrFirst(automation, run.triggerName)
  return (
    isConfidentialRun({ automation, ...run }) || (keepsMinimalHistory(trigger) && !keptWhole(run))
  )
}

/** The relay a replay records: the replayed run's own, or `outside` for new trigger data. */
const replayRelayOf = (relay: unknown, supplied: boolean): { readonly relay?: RunRelay } => {
  if (supplied) return { relay: OUTSIDE_RELAY }
  const kept = parseRelay(relay)
  return kept === undefined ? {} : { relay: kept }
}

/**
 * Runs the replay where `run` ran, whoever asks. A run of an organisation asks
 * after its starter only when it replays as her; one of none reaches what the
 * staff who first started it read, as she stands now, whoever retries it and
 * however many times.
 */
const whereItRan = (
  { app, userId }: Pick<ReplayAutomationRunOptions, 'app' | 'userId'>,
  run: Parameters<typeof inReachRunStartedIn>[1]
) =>
  inReachRunStartedIn(
    app,
    userId === undefined || run.organizationId === undefined
      ? run
      : { ...run, startedByHand: false }
  )

/**
 * Replay an automation run from the step that failed. The semantics:
 *
 *   1. Load the original run and its steps from `system.automation_runs` /
 *      `system.automation_run_steps`.
 *   2. Find the resume point: the first step the run recorded `failed` (for
 *      a run that timed out, the step the timeout interrupted; for one closed
 *      on an internal error, the step it was in).
 *   3. Run a fresh `executeAutomationRun` against the same automation: the
 *      actions before the resume point are recorded `'skipped'` and do not
 *      run again, so their side effects fire once, and their stored outputs
 *      seed the run, so a later step's `{{<earlier step>.…}}` reads what the
 *      original produced. The failed step runs again, and every step after it.
 *   4. The new run is persisted as a separate row in `system.automation_runs`:
 *      replay never mutates the original run's row.
 *
 * A full rerun is not a replay: it is the automation triggered again. The
 * original run's trigger data is reused unless the caller supplied new data.
 *
 * A replay is a start, so it takes its depths as a manual start does: one a
 * request the app sent to itself asked for counts from that request's depths
 * (`InProcessDepths`), and one asked for from outside starts at 0, whatever
 * the replayed run's own depth was. The original row is never read for them.
 */
export const replayAutomationRun = (
  options: ReplayAutomationRunOptions
): Effect.Effect<RunAutomationResult, ReplayAutomationRunError, ReplayRequirements> =>
  Effect.gen(function* () {
    const { name, runId, app, triggerData } = options
    const handlers = options.handlers ?? defaultActionHandlers

    const repo = yield* AutomationRunRepository
    // No `mapError`: a read that FAILED is not a read that found nothing.
    const run = yield* repo.findById(runId)
    if (run === undefined)
      return yield* Effect.fail({ _tag: 'AutomationRunNotFound' as const, runId })
    if (run.automationName !== name)
      return yield* Effect.fail({ _tag: 'AutomationRunMismatch' as const, runId, name })

    // Entry point: one read of the operational pauses, threaded into the gate.
    const pausedNames = yield* loadPausedAutomationNames
    const automation = yield* resolveReplayTarget(app, name, pausedNames)
    const trigger = triggerNamedOrFirst(automation, run.triggerName)
    if (hasNothingToReplay(run, automation, triggerData)) {
      return yield* Effect.fail({ _tag: 'AutomationRunHistoryNotKept' as const, runId })
    }
    const steps = yield* repo.findStepsByRunId(runId)
    const plan = planReplay(
      automation.actions as ReadonlyArray<{ readonly name?: unknown }>,
      steps,
      howItEnded(run, automation, trigger)
    )

    const automationId = yield* resolveAutomationId(name, automation)
    const from = yield* toGoOnFrom(app, run, plan.seedOutputs)
    const replayData = underItsStart(app, run, triggerData ?? replayedDataOf(from.run, automation))

    return yield* executeAutomationRun({
      ...(yield* InProcessDepths),
      name,
      automation,
      // A replay is recorded under the trigger entry of the run it replays.
      trigger,
      automationId,
      app,
      triggerData: replayData,
      handlers,
      // Who the replay runs as. The console's retry names its admin (`userId`).
      // Otherwise a hand-started run replays as the person who started it —
      // under their permissions, and still theirs to read — as an approval
      // resume does, and any other replays system-side. Never the replayer: an
      // approver replaying someone's run does not borrow, nor become, its starter.
      ...(yield* replayActorOf(app, run, options.userId)),
      ...handedSignals(options),
      skipActionNames: plan.skipActionNames,
      seedOutputs: from.held,
      priorTolerated: plan.priorTolerated,
      // A replay keeps the relay of the run it replays; new trigger data an
      // admin supplied came from outside the app.
      ...replayRelayOf(run.relay, triggerData !== undefined),
      // A replay asked for from inside the app records the asking run instead.
      ...options.selfCall,
      ...(yield* readsGoneOnWith(app, runId, options.selfCall?.fedReads)),
      ...(yield* replayLedger(run, options, { recorded: steps, skipped: plan.skipActionNames })),
      // A replay of a marked run is marked too, whatever the config says now: the
      // mark a confidential caller passed on is not lost to new trigger data.
      ...(isConfidentialRun({ automation, ...run }) ? { confidential: true } : {}),
      // Started again, it is still what its message led to, whoever asks and however many times.
    }).pipe(whereItRan(options, run), underMessageRunOf(run, trigger))
  }).pipe(Effect.withSpan('automations.replay-automation-run'))
