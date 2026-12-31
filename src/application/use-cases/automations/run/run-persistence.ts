/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** The run loop's `system.automation_runs` writes, through the repository port. */

import { Effect } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { MessageRun } from '@/application/ports/services/message-run'
import { withoutUnkeptMarks } from '@/domain/models/app/automations/replaced-values-service'
import { boundStoredTriggerBody } from '@/domain/models/app/automations/stored-trigger-body-service'
import {
  dropsRunRow,
  hasRunEnded,
  hasRunSucceeded,
  storesBodyOnPause,
} from '@/domain/models/app/automations/trigger/trigger-history-service'
import { triggerEntryName } from '@/domain/models/app/automations/trigger-list-validation'
import { logError } from '@/infrastructure/logging/logger'
import { onDevTimeline } from '@/infrastructure/process/server-boot-instant'
import * as confidential from './confidential-run-storage'
import { minimalEnd, passwordsOf, withEndHidden, withoutPasswords, wordBy } from './ending-run'
import { endHandOff, withHandedValuesMasked, withheldOf } from './handed-values'
import { remaskedStep } from './replaced-in-record'
import { cursorOf } from './resume-cursor'
import { pausedLedgerOverlay } from './run-ledger-persistence'
import { organizationOfRun } from './run-organization-reach'
import {
  forgetsErasedOverlay,
  handRefsToCaller,
  readsOfRun,
  refsOverlay,
} from './run-refs-hand-over'
import { runActorOverlay } from './run-row-start'
import { toApiStatus, type EngineRunStatus } from './run-status'
import { buildStepsInput } from './run-step-rows'
import type { TriggerData } from '../resolve-trigger-data'
import type { RunLedgers } from './run-ledger-persistence'
import type { ExecutedStep, RunAccumulator } from './types'
import type { WriteOnlyInheritance } from './write-only-values'
import type { PersistedRun } from '@/application/ports/repositories/automations/automation-run-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { RunHistoryJudge } from '@/application/ports/services/run-history-judge'
import type { StorageService } from '@/application/ports/services/storage-service'
import type { App } from '@/domain/models/app'
import type { RunReads } from '@/domain/models/app/automations/run-record-refs-service'
import type { RunRelay } from '@/domain/models/app/automations/run-relay-service'
import type { KeptForResume } from '@/domain/models/app/automations/run-resume-cursor-service'
import type { RunWithheldValues } from '@/domain/models/app/automations/run-withheld-values-service'
import type { Trigger } from '@/domain/models/app/automations/trigger'

export type FinaliseRunInput = {
  readonly runId: string
  readonly automationId: string
  readonly engineStatus: EngineRunStatus
  readonly engineError: string | undefined
  /** Set when the run parks on a long wait (`waiting-delay`): when and where it resumes. */
  readonly park?: RunAccumulator['park']
  /** A pausing run's file ledgers as stored (`run-ledger-persistence.ts`); absent, cleared. */
  readonly filesLedger?: unknown
  /** A resumed segment: the position its first new step row takes, and the active time before it. */
  readonly segment?: {
    readonly stepIndexBase: number
    readonly priorActiveMs: number
    /** What the run kept for this segment, that a pause after it still needs. */
    readonly kept?: KeptForResume
    /** The path or the loop it went on inside, whose own row is rewritten apart. */
    readonly completed?: readonly ExecutedStep[]
  }
  /** The step executions the run performed, its segments before a pause included (`step-budget.ts`). */
  readonly stepExecutions?: number
  /** Its writes stay: its journal is deleted with its end, or the end is not written. */
  readonly forgetsWrites?: RunAccumulator['forgetsWrites']
  readonly triggerData: TriggerData
  readonly startedAt: Date
  readonly finishedAt: Date
  readonly steps: ReadonlyArray<ExecutedStep>
  /** What the steps answered, whole: a run that pauses keeps the passwords one of them made up. */
  readonly outputs?: RunAccumulator['actions']
  /** Whoever drove the trigger (raw session id): only the fallback INSERT re-attributes with it. */
  readonly userId: string | undefined
  /** A person started the run by hand: the fallback row keeps the marker, as the queued row did. */
  readonly startedByHand?: boolean
  /** That person was a visitor who was not signed in. */
  readonly startedAsGuest?: boolean
  /**
   * The run as it was started: its app and automation (the records it read are indexed
   * from them), its relay for the fallback insert's row, and its confidential mark.
   */
  readonly source?: {
    readonly app: App
    readonly name: string
    readonly confidential?: boolean
    readonly relay?: RunRelay | undefined
    /** The caller that waited for the run: an ended run keeping no refs hands them to it. */
    readonly handRefsTo?: string | undefined
    /** The caller kept the run's answer: the run hands it its refs whatever history it keeps. */
    readonly handsRefsBack?: true | undefined
    /** What the run that fed this one had read when it handed the value over. */
    readonly fedReads?: RunReads | undefined
    readonly trigger?: Trigger
    /** The run's file ledgers, stored with it when it pauses (`run-ledger-persistence.ts`). */
    readonly ledgers?: RunLedgers
    /** What an in-process start handed the run, masked wherever its row stores the data. */
    readonly writeOnly?:
      Partial<Pick<WriteOnlyInheritance, 'called' | 'handed' | 'before'>> | undefined
  }
}

/**
 * What the run's row withholds of the data that started it, once this is written: one that
 * keeps none of it still says what it knows of its passwords, for whoever reads its error.
 */
const withheldBy = (input: FinaliseRunInput): { readonly withheld?: RunWithheldValues } => {
  if (confidential.confidentialEnd(input)) return {}
  if (minimalEnd(input)) return { withheld: wordBy(input) }
  const passwords = [...(passwordsOf(input) ?? [])]
  return withheldOf(input.triggerData, input.source?.writeOnly, passwords, wordBy(input))
}

/**
 * The trigger data as the fallback insert stores it: bounded, the handed values
 * masked, and the passwords too once nothing can need them any more.
 */
const storedBodyOf = (input: FinaliseRunInput): unknown => {
  const { withheld = {} } = withheldBy(input)
  const handed = { handedValues: withheld.handedValues }
  const body = withoutUnkeptMarks(withHandedValuesMasked(handed, input.triggerData))
  return boundStoredTriggerBody(
    input.engineStatus === 'success' ? withoutPasswords(input, body) : body
  )
}

/** The trigger entry that started the run, when the caller said. */
const triggerOf = (input: FinaliseRunInput): Trigger | undefined => input.source?.trigger

/** The run's step records as their rows keep them, each with what its record replaced. */
export const recordedSteps = (input: FinaliseRunInput): readonly ExecutedStep[] =>
  input.steps.map((step) => remaskedStep(step, withoutPasswords(input, step)))

/** The step rows a finalisation appends from position `base`: none when a minimal or none run ends. */
const storedSteps = (input: FinaliseRunInput, base: number) => {
  if (minimalEnd(input)) return []
  if (!confidential.confidentialEnd(input)) {
    // A password an account was opened with after a step recorded it is masked there too.
    return buildStepsInput(recordedSteps(input), input.startedAt, input.finishedAt, base)
  }
  const outlined = input.steps.map(confidential.outlinedComputerStep)
  return buildStepsInput(outlined, input.startedAt, input.finishedAt, base).map(
    confidential.withheldStepRow
  )
}

/** Whether the ended run drops its refs: a minimal or none run that succeeded (a failed one keeps them). */
const dropsRefs = (input: FinaliseRunInput): boolean =>
  minimalEnd(input) && hasRunSucceeded(input.engineStatus)

/** A run keeping no refs (minimal, or none that succeeded) hands them to the caller that waited. */
const handOverDroppedRefs = (input: FinaliseRunInput, reads: RunReads | undefined) =>
  dropsRefs(input) || input.source?.handsRefsBack === true
    ? handRefsToCaller(input, reads)
    : Effect.succeed(true)

/**
 * A run whose caller kept its answer (the app's own webhook, asked by a run)
 * hands that caller its refs even when it keeps them: the caller holds what
 * it answered. A run dropping its refs hands them on with the drop.
 */
const handKeptRefsBack = (input: FinaliseRunInput, reads: RunReads | undefined) =>
  input.source?.handsRefsBack === true && !dropsRefs(input)
    ? Effect.asVoid(handRefsToCaller(input, reads))
    : Effect.void

/** The refs a fallback row keeps: none when a minimal run succeeds and its caller took them. */
const keptRefsOverlay = (input: FinaliseRunInput, reads: RunReads | undefined, handed: boolean) =>
  dropsRefs(input) && handed ? {} : refsOverlay(reads)

/**
 * Whether the run's row is still there, ended by another server: its end is then not written.
 * A lookup that fails counts as still there: a second row would split the run's log.
 */
const closedMeanwhile = (runId: string) =>
  Effect.gen(function* () {
    const row = yield* Effect.result((yield* AutomationRunRepository).findById(runId))
    if (row._tag === 'Failure') {
      // effect-swallow: logged with its cause; the row stays as it is (see above).
      logError('[automation] could not read a run whose end was not written', row.failure, {
        'sovrium.automation.run_id': runId,
      })
      return true
    }
    const closed = row.success !== undefined
    if (closed) logError('[automation] run closed meanwhile; its end is not written', runId)
    return closed
  })

/**
 * Fallback path: the queued/running row vanished (a manual delete, a truncate): a fresh row
 * and its steps are inserted, under a new id. A row still there was closed meanwhile.
 */
const finaliseRunFallback = (input: FinaliseRunInput) =>
  Effect.gen(function* () {
    logError('[automation] run row missing at its end; inserting it again', input.runId)
    const reads = readsOfRun(input)
    const handed = yield* handOverDroppedRefs(input, reads)
    // A `none` run that succeeded keeps no row: there is nothing to re-insert.
    if (dropsRunRow(triggerOf(input), input.engineStatus)) return input.runId
    const repo = yield* AutomationRunRepository
    const fallback = yield* Effect.result(
      repo.create({
        automationId: input.automationId,
        ...(yield* organizationOfRun),
        status: toApiStatus(input.engineStatus),
        triggerData:
          minimalEnd(input) || confidential.confidentialEnd(input) ? null : storedBodyOf(input),
        startedAt: input.startedAt,
        completedAt: input.finishedAt,
        durationMs: input.finishedAt.getTime() - input.startedAt.getTime(),
        ...runActorOverlay(input.userId, input.startedByHand, input.startedAsGuest),
        ...(input.source?.trigger === undefined
          ? {}
          : { triggerName: triggerEntryName(input.source.trigger) }),
        ...(input.source?.relay === undefined ? {} : { relay: input.source.relay }),
        ...(confidential.confidentialOf(input) ? { confidential: true } : {}),
        ...confidential.errorOverlay(input),
        ...withheldBy(input),
        ...keptRefsOverlay(input, reads, handed),
        ...forgetsErasedOverlay(input),
        steps: storedSteps(input, 0),
      })
    )
    if (fallback._tag === 'Failure') {
      logError('[automation] failed to finalise run (fallback insert)', fallback.failure)
      return undefined
    }
    return fallback.success.id
  })

/**
 * A run whose row did not move: it keeps how another server closed it, or is inserted again.
 * One a received message led to is not: its row leaves with the message, for good.
 */
const finaliseGoneRun = (input: FinaliseRunInput) =>
  Effect.gen(function* () {
    if (yield* closedMeanwhile(input.runId)) return input.runId
    const ledByMessage = triggerOf(input)?.type === 'email' || (yield* MessageRun) !== undefined
    return ledByMessage ? input.runId : yield* finaliseRunFallback(input)
  })

/**
 * The run row's park overlay: a parked run keeps no completion time and stores
 * when and where it resumes; the repository clears both on any other status.
 */
const parkOverlay = (input: FinaliseRunInput) => ({
  ...(input.filesLedger === undefined ? {} : { filesLedger: input.filesLedger }),
  // A minimal or none run pausing stores the body its resume reads, whole (`run-body-storage.ts`);
  // one ending drops it in this write, so no reader sees it ended with data it does not keep.
  ...(storesBodyOnPause(triggerOf(input), input.engineStatus)
    ? { triggerData: boundStoredTriggerBody(withoutUnkeptMarks(input.triggerData)) }
    : minimalEnd(input) && { triggerData: null }),
  ...parkedOrCompleted(input),
})

/** Where a pausing run stands and what it keeps to go on with (`resume-cursor.ts`). */
const pausedCursorOf = (input: FinaliseRunInput) =>
  cursorOf({
    frames: input.park?.frames ?? [],
    steps: recordedSteps(input),
    base: input.segment?.stepIndexBase ?? 0,
    before: input.segment?.kept,
    called: input.source?.writeOnly?.called,
    passwords: passwordsOf(input),
  })

const parkedOrCompleted = (input: FinaliseRunInput) => {
  if (hasRunEnded(input.engineStatus)) return { completedAt: input.finishedAt }
  const cursor = pausedCursorOf(input)
  // A pause inside a step (a confirmation) has no frame: its row keeps its end time.
  if (input.park === undefined) {
    return {
      completedAt: input.finishedAt,
      ...(cursor === undefined ? {} : { park: { resumeAt: null, cursor } }),
    }
  }
  // An approval's park has no resume time: only its resolution resumes it.
  const resumeAt = input.park.awaits === 'approval' ? null : new Date(input.park.resumeAt)
  return { park: { resumeAt, cursor: cursor ?? { v: 1, frames: input.park.frames } } }
}

/** An ended run keeps none of the values it was handed in plaintext (`handed-values.ts`). */
const endedHandOff = (input: FinaliseRunInput, row: PersistedRun) =>
  hasRunEnded(input.engineStatus) ? endHandOff(row) : Effect.void

/**
 * Finalise an in-flight run on its own row (its id stays stable from queued to ended): the
 * end, the steps and the refs in one write. `undefined` when it failed; the caller keeps the
 * in-memory id.
 */
export const finaliseRun = (
  raw: FinaliseRunInput
): Effect.Effect<string | undefined, never, AutomationRunRepository | OrganizationBoundary> =>
  Effect.gen(function* () {
    const repo = yield* AutomationRunRepository
    // A pinned development host stamps the finish and the steps on its timeline;
    // both ends move together, so every duration is unchanged.
    const input = {
      ...raw,
      startedAt: onDevTimeline(raw.startedAt),
      finishedAt: onDevTimeline(raw.finishedAt),
    }
    const activeMs = input.finishedAt.getTime() - input.startedAt.getTime()
    const base = input.segment?.stepIndexBase ?? 0
    const reads = readsOfRun(input)
    const finalised = yield* Effect.result(
      repo.finaliseRun({
        id: input.runId,
        status: toApiStatus(input.engineStatus),
        durationMs: activeMs + (input.segment?.priorActiveMs ?? 0),
        ...(input.stepExecutions === undefined ? {} : { stepExecutions: input.stepExecutions }),
        ...(input.forgetsWrites === undefined ? {} : { forgetWrites: input.forgetsWrites }),
        ...parkOverlay(input),
        ...withheldBy(input),
        ...confidential.withheldOverlay(input),
        steps: storedSteps(input, base),
        ...refsOverlay(reads),
        ...forgetsErasedOverlay(input),
      })
    )
    if (finalised._tag === 'Failure') {
      // effect-swallow: the one write rolled back, so the row keeps its `running` status; the
      // stuck-run sweep closes it as timed out once past its timeout (`sweep-stuck-runs.ts`),
      // or the boot reaper after a restart. A second row would split the run's log.
      logError(
        '[automation] failed to finalise run; it stays running until the stuck-run sweep closes it',
        finalised.failure,
        { 'sovrium.automation.run_id': input.runId }
      )
      return undefined
    }
    // No row moved: it is gone, or another server closed it meanwhile (see the fallback).
    // A resumed run's row was there when it was claimed: a second row would split its log.
    if (finalised.success === undefined)
      return input.segment === undefined ? yield* finaliseGoneRun(input) : undefined
    yield* endedHandOff(input, finalised.success)
    yield* handKeptRefsBack(input, reads)
    yield* confidential.dropEndedHistoryOf(input)
    return input.runId
  }).pipe(Effect.withSpan('automations.finalise-run'))

/**
 * {@link finaliseRun} for a run that may pause: one ending its segment waiting
 * on an approval, a confirmation or a long wait also stores the file ledgers
 * its `source` holds, so its resume starts with the same standing. One that ends
 * stores what a reader could not hide later as readers are shown it (`ending-run.ts`).
 */
export const finalisePausableRun = (
  input: FinaliseRunInput
): Effect.Effect<
  string | undefined,
  never,
  AutomationRunRepository | RunHistoryJudge | StorageService | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const overlay = yield* pausedLedgerOverlay(input.engineStatus, input.source?.ledgers ?? {})
    return yield* finaliseRun({ ...(yield* withEndHidden(input)), ...overlay })
  }).pipe(Effect.withSpan('automations.finalise-pausable-run'))
