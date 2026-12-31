/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Admission to the automation run loop: the run is persisted as queued, made
 * cancellable, then waits for one of its automation's slots.
 */

import { Effect } from 'effect'
import { AutomationRunRepository } from '@/application/ports/repositories/automations/automation-run-repository'
import { AutomationScheduler } from '@/application/ports/services/automation-scheduler'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { RunHoldCheck } from '@/application/ports/services/run-hold-check'
import { settleReplacedRuns } from '../reap-interrupted-runs'
import { endStartInClosed, inClosedOrganization, ORGANIZATION_CLOSED } from './closed-organization'
import { resolveConcurrencyLimit } from './concurrency-limit'
import { admitUnderFloodProtection } from './flood-admission'
import { insertQueuedRun, markRunRunning } from './run-row-start'
import { takeSoleSlotAcrossServers } from './sole-slot-admission'
import { withHoldWritten } from './step-cancellation'
import {
  cryptoRandomId,
  type ExecuteAutomationRunInput,
  type RunAutomationResult,
  type RunRequirements,
} from './types'
import { alertUnrecordedStart } from './unrecorded-start-alert'
import type { App } from '@/domain/models/app'
import type { Scope } from 'effect'

/**
 * A start that runs nowhere, and the result its run answers: one flood
 * protection held (recorded `held`, run once released), one whose row could
 * not be recorded while its caller follows it (never run: no id would open it),
 * or one in an organisation that has closed (never run).
 */
export interface StartedNowhere {
  readonly nowhere: RunAutomationResult
}

/** The result of a start flood protection held: no step ran, nothing was sent. */
export const heldRunResult = (runId: string): RunAutomationResult => ({
  runId,
  status: 'held',
  actions: {},
})

/** The result of a start whose row could not be recorded: no step ran, nothing was sent. */
export const unrecordedRunResult = (runId: string): RunAutomationResult => ({
  runId,
  status: 'failure',
  actions: {},
  error: 'The run could not be recorded',
})

/** What admission hands the run: its id, the instant, and the two early give-backs. */
export interface Admission {
  readonly runId: string
  readonly admittedAt: Date
  /** Gives the run's slot back once; the run's scope gives it back otherwise. */
  readonly releaseSlot: Effect.Effect<void>
  /** Drops the run's canceller once; the run's scope drops it otherwise. */
  readonly unregisterCancellation: Effect.Effect<void>
}

/**
 * The start of the scheduler-wrapped run loop: persist the row as
 * `'queued'`, surface the runId to any waiting caller, then wait for one of the
 * automation's slots. On admit, promote the row to `'running'` and stamp its
 * `startedAt` with the admission instant: the run's duration and its timeout
 * both count from admission, so the wait for a slot is never part of either.
 * A run with no row yet that finds a slot free (and nobody waiting) takes it
 * first and lands `'running'` in its one insert: it never waited.
 *
 * The canceller and the slot both belong to the caller's scope, so a run
 * interrupted at any point — waiting for its slot included — gives both back.
 */
/**
 * The run's row and, when it found one free at once, its slot: a released run
 * keeps the row it has; one without takes a free slot (nobody waiting) and
 * lands `'running'` in its one insert, or else lands `'queued'`.
 */
const rowAndFreeSlot = (
  input: ExecuteAutomationRunInput,
  existingId: string | undefined,
  slots: { readonly concurrency: number; readonly acrossServers: boolean }
) =>
  Effect.gen(function* () {
    if (existingId !== undefined)
      return {
        runId: existingId,
        persisted: true,
        freeSlot: undefined,
        noteInsertedHold: Effect.void,
        refusal: undefined,
      }
    // Read before the insert writes the run's hold: its stall clock starts there.
    const noteHold = yield* (yield* RunHoldCheck).holdWriteStarts
    const freeSlot = yield* (yield* AutomationScheduler).admitIfFree(input.name, slots.concurrency)
    const takenAt = freeSlot === undefined ? undefined : new Date()
    // The run's id, actor, hand-start marker and relay, all read off the input. A slot held
    // across servers is taken in the database: until then the row is `queued`.
    const row = yield* insertQueuedRun(
      takenAt === undefined || slots.acrossServers ? input : { ...input, admittedAt: takenAt }
    )
    const persistedId = 'id' in row ? row.id : undefined
    const noteInsertedHold = persistedId === undefined ? Effect.void : noteHold(persistedId)
    return {
      runId: persistedId ?? cryptoRandomId(),
      persisted: persistedId !== undefined,
      freeSlot,
      takenAt,
      noteInsertedHold,
      // What the database refused the row with: the alert of a refused start says it.
      refusal: 'refused' in row ? row.refused : undefined,
    }
  })

/**
 * The instant a run holding this server's slot is admitted, its row moved to
 * `'running'` if its insert did not land it there. This server's slot is the first
 * gate; a slot held across servers is the database's, taken second, the row moved there.
 */
const admittedHere = (run: {
  readonly runId: string
  readonly name: string
  readonly app: App
  readonly takenAt: Date | undefined
  readonly inDatabase: boolean
}) =>
  Effect.gen(function* () {
    // Both writes the run's hold from now: its stall clock starts just before the one that took it.
    if (run.inDatabase) {
      const taken = yield* takeSoleSlotAcrossServers({ runId: run.runId, automationName: run.name })
      // The run it replaced is told and settled before this one starts, as a sweep would.
      yield* settleReplacedRuns(run.app, taken.replaced)
      return taken.admittedAt
    }
    if (run.takenAt !== undefined) return run.takenAt
    const admittedAt = new Date()
    yield* withHoldWritten(run.runId, markRunRunning(run.runId, admittedAt), (moved) => moved)
    return admittedAt
  })

/**
 * A run with no row, which no id handed out would open. Its caller following it
 * (`onUnrecorded`) hears so, and the run never starts; a run nobody follows goes
 * on under its random id, which only its slot, its canceller and its logs read.
 */
const followedButUnrecorded = (input: ExecuteAutomationRunInput, persisted: boolean): boolean => {
  if (persisted || input.onUnrecorded === undefined) return false
  const cb = input.onUnrecorded
  cb()
  return true
}

/** The result of a start in a closed organisation: no step ran, and nothing new is recorded. */
const startedInClosed = (
  input: ExecuteAutomationRunInput
): Effect.Effect<Admission | StartedNowhere, never, AutomationRunRepository> =>
  Effect.gen(function* () {
    const { persistedRunId, onUnrecorded } = input
    if (persistedRunId !== undefined) yield* endStartInClosed(persistedRunId)
    else if (onUnrecorded !== undefined) yield* Effect.sync(onUnrecorded)
    const nowhere = {
      runId: persistedRunId ?? cryptoRandomId(),
      status: 'cancelled',
      actions: {},
      error: ORGANIZATION_CLOSED,
    } satisfies RunAutomationResult
    return { nowhere }
  })

/** Only a recorded run is announced (`onPersisted`): the id handed out must open it. */
const announceRecorded = (
  input: ExecuteAutomationRunInput,
  row: { readonly runId: string; readonly persisted: boolean }
): void => {
  if (!row.persisted || input.onPersisted === undefined) return
  const cb = input.onPersisted
  cb(row.runId)
}

export const enqueueAndAdmit = (
  input: ExecuteAutomationRunInput
): Effect.Effect<Admission | StartedNowhere, never, RunRequirements | Scope.Scope> =>
  Effect.flatMap(inClosedOrganization, (closed) =>
    closed ? startedInClosed(input) : admitted(input)
  ).pipe(Effect.withSpan('automations.admit'))

const admitted: (
  input: ExecuteAutomationRunInput
) => Effect.Effect<Admission | StartedNowhere, never, RunRequirements | Scope.Scope> =
  Effect.fnUntraced(function* (input: ExecuteAutomationRunInput) {
    const { name, automation } = input
    const scheduler = yield* AutomationScheduler
    // Flood protection judges a start that may be held, and persists it either way.
    const flood = yield* admitUnderFloodProtection(input)
    if (flood?.kind === 'held') return { nowhere: heldRunResult(flood.runId) }
    const concurrency = resolveConcurrencyLimit(automation, yield* ProcessEnv)
    // A limit of 1 holds across every server of a shared database (`sole-slot-admission.ts`).
    const acrossServers =
      concurrency === 1 && (yield* AutomationRunRepository).sharesRunsAcrossServers === true
    const { runId, persisted, freeSlot, takenAt, noteInsertedHold, refusal } =
      yield* rowAndFreeSlot(input, flood?.runId ?? input.persistedRunId, {
        concurrency,
        acrossServers,
      })
    if (followedButUnrecorded(input, persisted)) {
      // It never starts, and its operators hear of it like a failure of the automation.
      yield* alertUnrecordedStart({ app: input.app, automationName: name, runId, refusal })
      return { nowhere: unrecordedRunResult(runId) }
    }
    // Registered while the run still waits, so a cancel reaches a queued run too.
    const unregisterCancellation = yield* scheduler.registerCancellation(runId)
    // Noted once registered, so a renewal in between never forgets it.
    yield* noteInsertedHold
    announceRecorded(input, { runId, persisted })
    const releaseSlot = freeSlot ?? (yield* scheduler.admit(name, concurrency))
    const admittedAt = yield* admittedHere({
      runId,
      name,
      app: input.app,
      takenAt,
      inDatabase: acrossServers && persisted,
    })
    if (input.onAdmitted !== undefined) {
      const cb = input.onAdmitted
      cb(runId)
    }
    return { runId, admittedAt, releaseSlot, unregisterCancellation }
  })
