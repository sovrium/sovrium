/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** The run loop's `system.automation_runs` writes, through the repository port. */

import { Effect } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { currentWriteMark } from '@/application/ports/services/write-context'
import { resolveActorUserId } from '@/domain/models/app/auth/guest-session'
import { isConfidentialRun } from '@/domain/models/app/automations/confidential-run-service'
import {
  mailOriginColumns,
  mailOriginOf,
  type MailOrigin,
} from '@/domain/models/app/automations/mail-origin-service'
import { boundStoredTriggerBody } from '@/domain/models/app/automations/stored-trigger-body-service'
import {
  dropsRunHistory,
  dropsRunRow,
  hasRunEnded,
  hasRunSucceeded,
  storesBodyOnPause,
  triggerDataUnderWay,
} from '@/domain/models/app/automations/trigger/trigger-history-service'
import { triggerEntryName } from '@/domain/models/app/automations/trigger-list-validation'
import { logError } from '@/infrastructure/logging/logger'
import { devTimelineCreatedAt, onDevTimeline } from '@/infrastructure/process/server-boot-instant'
import * as confidential from './confidential-run-storage'
import { endHandOff } from './handed-values'
import { pausedLedgerOverlay } from './run-ledger-persistence'
import { handRefsToCaller, readsOfRun, refsOverlay } from './run-refs-hand-over'
import { toApiStatus, type EngineRunStatus } from './run-status'
import { buildStepsInput } from './run-step-rows'
import { withHandedMasked, type WriteOnlyInheritance } from './write-only-values'
import type { TriggerData } from '../resolve-trigger-data'
import type { RunLedgers } from './run-ledger-persistence'
import type { ExecutedStep, RunAccumulator } from './types'
import type { PersistedRun } from '@/application/ports/repositories/automations/automation-run-repository'
import type { StorageService } from '@/application/ports/services/storage-service'
import type { App } from '@/domain/models/app'
import type { RunReads } from '@/domain/models/app/automations/run-record-refs-service'
import type { RunRelay } from '@/domain/models/app/automations/run-relay-service'
import type { Trigger } from '@/domain/models/app/automations/trigger'

/**
 * Build the actor overlay for a run insert: `{ triggeredByUserId }` when a real
 * person drove the trigger, `{}` otherwise so the column defaults to SQL NULL.
 *
 * The spread-or-nothing shape (rather than an explicit `null`) is what keeps
 * "the system caused this" and "a user caused this but we lost the id"
 * indistinguishable-by-construction: there is no third value to write.
 */
const runActorOverlay = (
  userId: string | undefined,
  startedByHand?: boolean,
  startedAsGuest?: boolean
): {
  readonly triggeredByUserId?: string
  readonly startedByHand?: true
  readonly startedAsGuest?: true
} => {
  const actorId = resolveActorUserId(userId)
  // The marker survives a missing actor: a hand-started run that lost its
  // caller keeps refusing its writes, through every later approval. A
  // visitor's run records nobody, and says it was a visitor's.
  const guest = startedAsGuest === true ? { startedAsGuest: true as const } : {}
  const hand = startedByHand === true ? { startedByHand: true as const, ...guest } : {}
  return actorId === undefined ? hand : { triggeredByUserId: actorId, ...hand }
}

/**
 * Persist an early `'queued'` row for a run before the scheduler admits
 * it to the in-flight pool. Returns the DB-generated UUID so the trigger
 * dispatcher can surface it in the immediate response (an API automation runs spec:
 * the async webhook must return a runId that the cancel endpoint can find
 * via {@link AutomationRunRepository.findById}).
 *
 * The row is inserted with no `startedAt`: `createdAt` records when it was
 * queued, and {@link markRunRunning} writes `startedAt` when the scheduler
 * admits it, so `durationMs` measures active execution and never the wait for
 * a concurrency slot. `completedAt`/`durationMs`/`steps` are left undefined —
 * the scheduler transitions the row to `'running'`, then to a terminal status,
 * via subsequent `updateStatus` calls. Step rows are persisted only at
 * finalisation time so the loop output (input/output, status, durationMs)
 * is captured atomically.
 *
 * Returns `undefined` if the insert failed; callers fall back to a synthetic id.
 *
 * `userId` is the raw session id of whoever drove the trigger, narrowed through
 * {@link runActorOverlay} so the guest and system sentinels land as SQL NULL.
 * `startedByHand` is recorded beside it, so a paused run resumes as its starter,
 * and the confidential mark, so the run keeps no value once it ends.
 */
export const persistQueuedRun = (input: {
  readonly automationId: string
  /** The trigger entry that started the run, recorded by name. */
  readonly trigger: Trigger
  readonly triggerData: TriggerData
  readonly userId: string | undefined
  readonly startedByHand?: boolean
  readonly startedAsGuest?: boolean
  /** The run that handed this one its trigger data, recorded by id. */
  readonly relay?: RunRelay | undefined
  /** Its automation and its inherited mark: a confidential run is marked so on its row. */
  readonly automation?: { readonly confidential?: boolean | undefined }
  readonly confidential?: boolean
  /** The mail mark it was handed; an email trigger's own run marks itself (`mail-origin-service.ts`). */
  readonly mailOrigin?: MailOrigin
  /** What an in-process start handed the run: listed on its row while it may go on (`handed-values.ts`). */
  readonly writeOnly?: Pick<WriteOnlyInheritance, 'handed'> | undefined
}): Effect.Effect<string | undefined, never, AutomationRunRepository> =>
  Effect.gen(function* () {
    const repo = yield* AutomationRunRepository
    // The mutation id of the request that started it: kept while the run may go on.
    const writeMark = yield* currentWriteMark
    const result = yield* Effect.result(
      repo.create({
        automationId: input.automationId,
        status: 'queued',
        ...(writeMark === undefined ? {} : { writeMark }),
        triggerName: triggerEntryName(input.trigger),
        // A minimal or none run keeps no body while under way: it runs on the one in memory.
        triggerData: boundStoredTriggerBody(
          triggerDataUnderWay(input.trigger, input.triggerData)
        ) as unknown,
        // Kept whole while the run may go on: the values it was handed are listed, masked at read.
        ...(input.writeOnly?.handed === undefined ? {} : { handedValues: input.writeOnly.handed }),
        ...runActorOverlay(input.userId, input.startedByHand, input.startedAsGuest),
        ...(input.relay === undefined ? {} : { relay: input.relay }),
        ...(isConfidentialRun(input) ? { confidential: true } : {}),
        ...mailOriginColumns(mailOriginOf(input), () => crypto.randomUUID()),
        // A pinned development host stamps the run on its timeline.
        ...devTimelineCreatedAt(),
      })
    )
    if (result._tag === 'Failure') {
      logError('[automation] failed to persist queued run row', result.failure)
      return undefined
    }
    return result.success.id
  }).pipe(Effect.withSpan('automations.persist-queued-run'))

/**
 * Promote a persisted `'queued'` row to `'running'` and stamp `startedAt` with
 * the admission instant. Best-effort: a missing row (e.g. cancellation while in
 * queue) becomes a no-op so the scheduler can short-circuit cleanly. Errors are
 * logged and swallowed — a run must not fail because its status write did.
 */
export const markRunRunning = (
  runId: string,
  admittedAt: Readonly<Date>
): Effect.Effect<void, never, AutomationRunRepository> =>
  Effect.gen(function* () {
    const repo = yield* AutomationRunRepository
    const result = yield* Effect.result(
      repo.updateStatus({ id: runId, status: 'running', startedAt: onDevTimeline(admittedAt) })
    )
    if (result._tag === 'Failure') {
      logError('[automation] failed to mark run as running', result.failure)
    }
  }).pipe(Effect.withSpan('automations.mark-run-running'))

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
  readonly segment?: { readonly stepIndexBase: number; readonly priorActiveMs: number }
  /** The step executions the run performed, its segments before a pause included (`step-budget.ts`). */
  readonly stepExecutions?: number
  readonly triggerData: TriggerData
  readonly startedAt: Date
  readonly finishedAt: Date
  readonly steps: ReadonlyArray<ExecutedStep>
  /**
   * Raw session id of whoever drove the trigger, carried purely so the
   * fallback INSERT below can re-attribute the replacement row. The primary
   * path never needs it — that row already carries the actor from
   * {@link persistQueuedRun}, and finalisation only touches status + timings.
   */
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
    readonly writeOnly?: Pick<WriteOnlyInheritance, 'handed'> | undefined
  }
}

/** The trigger data as the fallback insert stores it: bounded, the handed values masked. */
const storedBodyOf = (input: FinaliseRunInput): unknown =>
  boundStoredTriggerBody(withHandedMasked(input.triggerData, input.source?.writeOnly))

/**
 * Whether this finalisation ends a run of a `history: 'minimal'` trigger: its
 * trigger data and steps are then not kept (a paused run keeps both, since its
 * resume reads them).
 */
const minimalEnd = (input: FinaliseRunInput): boolean =>
  dropsRunHistory(triggerOf(input), input.engineStatus)

/** The trigger entry that started the run, when the caller said. */
const triggerOf = (input: FinaliseRunInput): Trigger | undefined => input.source?.trigger

/** The step rows a finalisation appends from position `base`: none when a minimal or none run ends. */
const storedSteps = (input: FinaliseRunInput, base: number) => {
  if (minimalEnd(input)) return []
  const rows = buildStepsInput(input.steps, input.startedAt, input.finishedAt, base)
  return confidential.confidentialEnd(input) ? rows.map(confidential.withheldStepRow) : rows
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
 * Fallback path: the queued/running row vanished (race with manual delete,
 * truncate). Insert a fresh row + steps via the legacy `repo.create` path
 * so the run still lands in the DB even though its id is now different
 * from the one the trigger response surfaced.
 */
const finaliseRunFallback = (input: FinaliseRunInput) =>
  Effect.gen(function* () {
    const reads = readsOfRun(input)
    const handed = yield* handOverDroppedRefs(input, reads)
    // A `none` run that succeeded keeps no row: there is nothing to re-insert.
    if (dropsRunRow(triggerOf(input), input.engineStatus)) return input.runId
    const repo = yield* AutomationRunRepository
    const fallback = yield* Effect.result(
      repo.create({
        automationId: input.automationId,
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
        ...keptRefsOverlay(input, reads, handed),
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
 * The run row's park overlay: a parked run keeps no completion time and stores
 * when and where it resumes; the repository clears both on any other status.
 */
const parkOverlay = (input: FinaliseRunInput) => ({
  ...(input.filesLedger === undefined ? {} : { filesLedger: input.filesLedger }),
  // A minimal or none run pausing stores the body its resume reads (`run-body-storage.ts`).
  // Whole: the row still lists the values it was handed (`handed-values.ts`).
  ...(storesBodyOnPause(triggerOf(input), input.engineStatus)
    ? { triggerData: boundStoredTriggerBody(input.triggerData) }
    : {}),
  ...parkedOrCompleted(input),
})

const parkedOrCompleted = (input: FinaliseRunInput) =>
  input.park === undefined
    ? { completedAt: input.finishedAt }
    : {
        park: {
          // An approval's park has no resume time: only its resolution resumes it.
          resumeAt: input.park.awaits === 'approval' ? null : new Date(input.park.resumeAt),
          cursor: { v: 1, frames: input.park.frames },
        },
      }

/**
 * Finalise an in-flight run: write the terminal status, the
 * timings, the error string, and the per-step rows. Uses
 * `updateStatus` (in-place row update) when `existingRunId` is provided —
 * keeping the row's id stable across the queued → running → terminal
 * lifecycle so the cancel endpoint and external API consumers see the
 * same id throughout. Step rows are inserted via a separate query path
 * (no `replaceSteps` API yet); on a fresh DB this is "insert N steps for
 * `runId`" which the engine does atomically inside
 * `repo.create`. Here we update status on the existing row and then
 * INSERT step rows directly using a tiny SQL helper to keep the path
 * compatible with both Postgres and SQLite.
 *
 * Returns `undefined` if the finalisation failed (matching `persistRun`'s
 * contract); callers fall back to the in-memory id.
 */
/** An ended run keeps none of the values it was handed in plaintext (`handed-values.ts`). */
const endedHandOff = (input: FinaliseRunInput, row: PersistedRun) =>
  hasRunEnded(input.engineStatus) ? endHandOff(row) : Effect.void

export const finaliseRun = (
  raw: FinaliseRunInput
): Effect.Effect<string | undefined, never, AutomationRunRepository> =>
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
        ...parkOverlay(input),
        ...confidential.withheldOverlay(input),
        steps: storedSteps(input, base),
        ...refsOverlay(reads),
      })
    )
    if (finalised._tag === 'Failure' || finalised.success === undefined) {
      logError(
        '[automation] failed to finalise run on existing row; falling back to insert',
        finalised._tag === 'Failure' ? finalised.failure : 'row missing'
      )
      // A resumed run's row was there when it was claimed: a second row would split its log.
      return input.segment === undefined ? yield* finaliseRunFallback(input) : undefined
    }
    yield* endedHandOff(input, finalised.success)
    yield* handKeptRefsBack(input, reads)
    yield* confidential.dropEndedHistoryOf(input)
    return input.runId
  }).pipe(Effect.withSpan('automations.finalise-run'))

/**
 * {@link finaliseRun} for a run that may pause: one ending its segment waiting
 * on an approval, a confirmation or a long wait also stores the file ledgers
 * its `source` holds, so its resume starts with the same standing.
 */
export const finalisePausableRun = (
  input: FinaliseRunInput
): Effect.Effect<string | undefined, never, AutomationRunRepository | StorageService> =>
  Effect.flatMap(pausedLedgerOverlay(input.engineStatus, input.source?.ledgers ?? {}), (overlay) =>
    finaliseRun({ ...input, ...overlay })
  ).pipe(Effect.withSpan('automations.finalise-pausable-run'))
