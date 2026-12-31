/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data } from 'effect'
import type { RunOriginColumns, StoredRunOrigin } from './automation-run-origin'
import type { RunRefsHandOver, RunRefsToIndex } from './automation-run-refs'
import type { CutRunMethods } from './cut-run-methods'
import type { HeldRunMethods } from './held-run-methods'
import type { RunByIdMethods } from './run-by-id-methods'
import type { RunReaderMethods } from './run-reader-methods'
import type { RunEndForget, RunWriteJournalMethods } from './run-write-journal-methods'
import type { SoleSlotMethods } from './sole-slot-methods'
import type { RunWithheldValues } from '@/domain/models/app/automations/run-withheld-values-service'
import type { Effect } from 'effect'

export type { HeldRunRow } from './held-run-methods'
export type { UnendedRun } from './run-reader-methods'

/** Database error for automation run operations */
export class AutomationRunDatabaseError extends Data.TaggedError('AutomationRunDatabaseError')<{
  readonly cause: unknown
}> {}

/** Persisted run row, as `system.automation_runs` stores it, `status` in the public API enum. */
export interface PersistedRun extends StoredRunOrigin, RunWithheldValues {
  readonly id: string
  readonly automationId: string
  readonly automationName: string
  readonly status: string
  readonly triggerData: unknown
  readonly startedAt: string | null
  readonly completedAt: string | null
  readonly durationMs: number | null
  /** The step executions the run performed so far, counted against its step ceiling. */
  readonly stepExecutions?: number
  /** Marked confidential when it started: it keeps no value once it ends, whatever the config says. */
  readonly confidential?: boolean
  readonly error: string | null
  /** The account whose action caused the run, or `null` (the system, or an erased account). */
  readonly triggeredByUserId: string | null
  /** The customer organisation it runs in; absent for a run of none. */
  readonly organizationId?: string
  /** A person started the run by hand, so its record actions write as `triggeredByUserId`. */
  readonly startedByHand: boolean
  /** Its hand-starter was a visitor who was not signed in: its record actions act as a visitor. */
  readonly startedAsGuest: boolean
  /** The name of the trigger entry that started the run, or `null` for a run recorded before names. */
  readonly triggerName: string | null
  /** The run that handed this one its trigger data (`RunRelay`, raw), or `null`. */
  readonly relay: unknown
  /** When the values this run captured were erased with an account (ISO 8601), or `null`. */
  readonly valuesErasedAt: string | null
  /** While the run waits on a long delay (`waiting-delay`): when it resumes (ISO 8601), else `null`. */
  readonly resumeAt: string | null
  /** While the run is paused on a wait or an approval: where it resumes from (raw), else absent. */
  readonly resumeCursor?: unknown
  /** While the run is paused: the files it stored and read (`StoredRunLedgers`, raw), else `null`. */
  readonly filesLedger: unknown
  readonly occurrences?: number // a read model's kept failure: how often in its hour
  /** For a run abandoned on an internal error: what titles its bug report. Absent otherwise. */
  readonly defect?: RunDefect
}

/**
 * The internal error a run was abandoned on, as a bug report names it: the
 * error's class, its signature and its in-repository frames, scrubbed when
 * recorded. Never its message.
 */
export interface RunDefect {
  readonly errorClass: string
  readonly signature: string
  /** The in-repository frames, one per line; absent for a defect recorded without them. */
  readonly frames?: string
}

/**
 * Persisted step row, matching the shape of `system.automation_run_steps`.
 */
export interface PersistedStep {
  readonly id: string
  readonly runId: string
  readonly actionName: string
  readonly stepIndex: number
  readonly status: string
  readonly input: unknown
  readonly output: unknown
  readonly startedAt: string | null
  readonly completedAt: string | null
  readonly durationMs: number | null
  readonly error: string | null
  /** `context.log` entries of a code step (redacted), or `null` when it logged nothing. */
  readonly logs: unknown
  /** What the step recorded reading as it ran (`StepRead[]`, raw), or `null`. */
  readonly reads: unknown
  /** The paths or items a path or loop step ran, or what a retried step's attempts show (raw), or `null`. */
  readonly nested: unknown
  /** The error a reader who does not read every run is shown, when it differs; else `null`. */
  readonly clientError: string | null
}

/**
 * Run insert payload — used by the engine after a run completes to
 * atomically persist the run plus its step rows.
 */
export interface CreateRunInput extends RunOriginColumns {
  readonly automationId: string
  readonly organizationId?: string // the customer organisation it runs in
  readonly status: string
  readonly triggerData?: unknown
  /**
   * The `auth.user.id` of the person whose action caused this run. Omitted for
   * a system-initiated run (cron, `automation:call`), which lands the column as
   * SQL NULL.
   *
   * Callers MUST pass an id that exists in `auth.user` — the column carries a
   * foreign key, so the guest/system sentinels are rejected by the database.
   * Resolve raw session ids through `resolveActorUserId` before setting this.
   */
  readonly triggeredByUserId?: string
  /**
   * `triggeredByUserId` started the run by hand (see `PersistedRun.startedByHand`).
   * Kept with the run so a resume after an approval writes as the same person.
   */
  readonly startedByHand?: boolean
  /** The hand-starter was a visitor who was not signed in (`PersistedRun.startedAsGuest`). */
  readonly startedAsGuest?: boolean
  /** The run is confidential (`PersistedRun.confidential`): its mark, written when it starts. */
  readonly confidential?: boolean
  /** The name of the trigger entry that started the run (`PersistedRun.triggerName`). */
  readonly triggerName?: string
  /** The run that handed this one its trigger data (`RunRelay`). Omitted for any other run. */
  readonly relay?: unknown
  readonly withheld?: RunWithheldValues // masked by every read of its trigger data
  /** When the run was queued; absent, the column's default stamps it. */
  readonly createdAt?: Date
  readonly startedAt?: Date
  readonly completedAt?: Date
  readonly durationMs?: number
  readonly error?: string
  readonly steps?: readonly CreateStepInput[]
  /** The records the run read, by id, for the erasure index. */
  readonly refs?: readonly RunRecordRef[]
  /** The runs whose refs this run inherits — the runs its synchronous calls started. */
  readonly refsFromRuns?: readonly string[]
  readonly forgetsErased?: true // see `RunRefsToIndex`
}

type RunWrite<A = void> = Effect.Effect<A, AutomationRunDatabaseError>

/** One record a run read: its table and its id, or `'*'` for the whole table. */
export interface RunRecordRef {
  readonly table: string
  readonly record: string
}

/**
 * Step insert payload, paired with its parent run on creation.
 */
export interface CreateStepInput {
  readonly actionName: string
  readonly stepIndex: number
  readonly status: string
  readonly input?: unknown
  readonly output?: unknown
  readonly startedAt?: Date
  readonly completedAt?: Date
  readonly durationMs?: number
  readonly error?: string
  /** Redacted `context.log` entries of a code step. */
  readonly logs?: unknown
  /** What the step recorded reading as it ran (`StepRead[]`). */
  readonly reads?: unknown
  /** The paths or items a path or loop step ran, with their steps, or what a retried step's attempts show. */
  readonly nested?: unknown
  /** The error a reader who does not read every run is shown, when it differs from `error`. */
  readonly clientError?: string
}

/**
 * Automation Run Repository Port
 *
 * Provides type-safe database operations for automation execution runs.
 * Implementation lives in infrastructure layer.
 */
/**
 * Filter / pagination options for the `listAll` reader.
 *
 * - `automationName` — restricts to runs of a single automation by user-facing name.
 * - `status` — restricts to runs in the given status (e.g. `'completed'`, `'failed'`).
 * - `page` (1-indexed) + `pageSize` — optional pagination; when omitted, all rows are returned.
 */
export interface ListRunsOptions {
  readonly automationName?: string
  readonly status?: string
  /**
   * Restrict to the runs one trigger entry started; `orUnrecorded` also keeps
   * the runs that recorded no name (those read as the automation's first entry).
   */
  readonly triggerName?: { readonly name: string; readonly orUnrecorded: boolean }
  readonly page?: number
  readonly pageSize?: number
  /** Restrict to the runs one caller may read; omitted for a caller who reads every run. */
  readonly readableBy?: RunReaderScope
  /** Restrict to the runs whose relay names this run: those it handed its data to. */
  readonly relayedFrom?: string
}

/**
 * The runs a caller who does not read every run may read: those `userId`
 * started by hand, and those listed in `runIds` (the runs a request names them
 * an approver of). Applied in the query, so a list's total counts only them.
 */
export interface RunReaderScope {
  readonly userId: string
  readonly runIds: readonly string[]
  /** The automations whose runs only an admin reads, left out whatever the rest admits. */
  readonly exceptAutomations?: readonly string[]
}

/**
 * Result envelope for the `listAll` reader. `total` is the unpaginated count
 * (matching the filters); `runs` is the paginated slice.
 */
export interface ListRunsResult {
  readonly runs: readonly PersistedRun[]
  readonly total: number
}

export class AutomationRunRepository extends Context.Service<
  AutomationRunRepository,
  CutRunMethods &
    HeldRunMethods &
    RunByIdMethods &
    RunReaderMethods &
    RunWriteJournalMethods &
    SoleSlotMethods & {
      readonly create: (
        input: CreateRunInput
      ) => Effect.Effect<PersistedRun, AutomationRunDatabaseError>
      /**
       * Update the `status` column of a persisted run. Used by the cancel
       * endpoint to mark in-flight runs as
       * `'cancelled'`, and by the scheduler to promote an admitted run to
       * `'running'` — which is when `startedAt` is written: a run starts when it
       * is admitted, not when it is queued (`createdAt` keeps the enqueue
       * instant). Returns `undefined` when no row matches the id.
       */
      readonly updateStatus: (input: {
        readonly id: string
        readonly status: string
        readonly startedAt?: Date
        readonly error?: string // why, when the status says too little
        readonly forgetWrites?: RunEndForget // an end keeping the run's writes
      }) => Effect.Effect<PersistedRun | undefined, AutomationRunDatabaseError>
      /**
       * Replace the recorded `output` of one step of a run, addressed by its
       * 0-indexed position. Used when an approval the run paused on is resolved,
       * so the paused run's log reads the decision and who made it. Returns
       * whether a step row matched.
       */
      readonly recordStepOutput: (input: {
        readonly runId: string
        readonly stepIndex: number
        readonly output: unknown
      }) => Effect.Effect<boolean, AutomationRunDatabaseError>
      /**
       * Finalise a run that was previously inserted as `'queued'` / `'running'`:
       * update the terminal status + timings, optionally append step rows.
       * Used by the scheduler at the end of a run so the row id stays stable
       * across the queued → running → terminal lifecycle (the cancel endpoint
       * keeps finding the same id throughout).
       *
       * Returns the updated row (definition name joined), or `undefined` when no row matches.
       */
      readonly finaliseRun: (input: {
        readonly id: string
        readonly status: string
        readonly completedAt?: Date
        readonly durationMs?: number
        /** The step executions the run performed so far, its segments before a pause included. */
        readonly stepExecutions?: number
        readonly error?: string
        readonly steps?: readonly CreateStepInput[]
        readonly refs?: readonly RunRecordRef[]
        readonly refsFromRuns?: readonly string[]
        readonly forgetsErased?: true // see `RunRefsToIndex`
        /** A run parking on a long wait: when it resumes and where. Absent, both are cleared. */
        readonly park?: { readonly resumeAt: Date | null; readonly cursor: unknown }
        /** A run pausing: the files it stored and read so far. Absent, the column is cleared. */
        readonly filesLedger?: unknown
        /** A run pausing: the trigger data its resume reads. Absent, the column is left as it is. */
        readonly triggerData?: unknown
        /** What its row withholds of that data from now on. Absent, the column is left as it is. */
        readonly withheld?: RunWithheldValues
        /** An end keeping the run's writes: its journal is deleted with it (`RunEndForget`). */
        readonly forgetWrites?: RunEndForget
      }) => Effect.Effect<PersistedRun | undefined, AutomationRunDatabaseError>
      /** Record on a finalised run the internal error it was abandoned on (titles its bug report). */
      readonly recordDefect: (
        id: string,
        defect: RunDefect
      ) => Effect.Effect<void, AutomationRunDatabaseError>
      /** Drop an ended minimal run's data, steps and refs in one transaction (see `RunRefsHandOver`). */
      readonly clearRunHistory: (runId: string, options?: RunRefsHandOver) => RunWrite
      /** Index refs against `toRunId` when its row is still there (a called run keeping none). */
      readonly handRunRefs: (toRunId: string, refs: RunRefsToIndex) => RunWrite
      /** The records the runs `runIds` indexed, each once: what a run hands on, as refs. */
      readonly readRunRefs: (
        runIds: readonly string[]
      ) => Effect.Effect<readonly RunRecordRef[], AutomationRunDatabaseError>
      /**
       * Keep the outline of an ended run of a `confidential` automation and none
       * of its values: its trigger data, resume cursor and file ledgers, every
       * step's input, output, logs, reads and nested record emptied, every error
       * text (the run's and each step's) replaced by `note`, and the message of
       * every approval request it raised emptied, in ONE transaction. Statuses and
       * timings stay. With `onlyIfMarked`, a run not marked confidential is left alone.
       */
      readonly withholdRunValues: (
        runId: string,
        note: string,
        options?: { readonly onlyIfMarked?: boolean }
      ) => Effect.Effect<void, AutomationRunDatabaseError>
      /** The ended runs marked confidential that still hold a value, oldest first, at most `limit`. */
      readonly listRunsHoldingWithheldValues: (input: {
        readonly note: string
        readonly limit: number
      }) => Effect.Effect<readonly string[], AutomationRunDatabaseError>
      /**
       * Replace the trigger data a run's row keeps: a resumed `minimal` or `none` run's,
       * without its request body; with `withheld`, an ended run's, what the row withholds
       * replaced with it (only on a row that still withholds something).
       */
      readonly replaceTriggerData: (
        runId: string,
        triggerData: unknown,
        options?: { readonly withheld?: RunWithheldValues }
      ) => Effect.Effect<void, AutomationRunDatabaseError>
      /** Record the account a run's steps act as (`acted_as`): its `runAs` account or its starter. */
      readonly recordActedAs: (
        runId: string,
        userId: string
      ) => Effect.Effect<void, AutomationRunDatabaseError>
      /** Delete a `none` run that succeeded; `false`, and kept, while its agent holds a call. */
      readonly deleteRun: (runId: string, options?: RunRefsHandOver) => RunWrite<boolean>
      /**
       * Whether any run is `waiting-delay`, due or not — a probe that stops at the
       * first row, asked once per boot to decide whether the resume sweep is needed.
       */
      readonly hasWaitingDelayRuns: Effect.Effect<boolean, AutomationRunDatabaseError>
      /**
       * The `waiting-delay` runs due at `now`, oldest resume time first, at most
       * `limit` — leaving out the automations named in `exceptAutomations`, whose
       * runs stay parked without taking a place in the batch.
       */
      readonly listDueDelayedRuns: (input: {
        readonly now: Date
        readonly limit: number
        readonly exceptAutomations: readonly string[]
      }) => Effect.Effect<
        readonly { readonly id: string; readonly automationName: string }[],
        AutomationRunDatabaseError
      >
      /**
       * Claim a due `waiting-delay` run for its resume: a compare-and-set to
       * `running` that only one caller wins. Answers the run and its resume cursor,
       * or `undefined` when the run is not (or no longer) waiting and due.
       */
      readonly claimDelayedRun: (input: {
        readonly id: string
        readonly now: Date
      }) => Effect.Effect<
        { readonly run: PersistedRun; readonly cursor: unknown } | undefined,
        AutomationRunDatabaseError
      >
      /**
       * Cancel a run while it is still `waiting-delay`, with `error`: conditional,
       * so a cancel racing a resume ends in exactly one of the two. Answers
       * whether this call cancelled it.
       */
      readonly cancelWaitingRun: (input: {
        readonly id: string
        readonly error: string
        readonly forgetWrites?: RunEndForget // a cancelled run keeps its writes
      }) => Effect.Effect<boolean, AutomationRunDatabaseError>
      /**
       * Rewrite one step row of a run, addressed by its position — the loop or
       * path a resumed run completes, the wait step that gains `resumedAt`.
       */
      readonly updateStep: (input: {
        readonly runId: string
        readonly step: CreateStepInput
      }) => Effect.Effect<boolean, AutomationRunDatabaseError>
    }
>()('AutomationRunRepository') {}
