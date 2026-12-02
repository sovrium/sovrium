/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Automation Approval Repository Port.
 *
 * Read/resolve side of the `system.automation_approval_requests` table for
 * AUTOMATION-STEP approvals — distinct from the agent-mirror `ApprovalRepository`
 * (which only writes agent rows). The run-scoped resolution endpoint
 * (`POST /api/automations/runs/:runId/approvals/:approvalId/approve|reject`)
 * uses this port to:
 *
 *   1. load a pending approval row by id (to verify its `runId`/`stepIndex`
 *      and that it is still `pending`), and
 *   2. mark it `approved` / `rejected` so a second resolution is a no-op.
 *
 * The automation-step INSERT (`insertPending`) is owned by this port too, so the
 * `approval/request` action handler no longer holds a live Drizzle handle.
 *
 * Implementation lives in the infrastructure layer
 * (`automation-approval-repository-live.ts`).
 */

import { Context, Data } from 'effect'
import type {
  ApprovalAnswerRow,
  ApprovalQuorumTally,
  ApprovalVoteOutcome,
  ApprovalVoter,
} from './approval-quorum-rows'
import type {
  RecordApprovalListRow,
  RecordReference,
  TableApprovalListRow,
} from './record-approval-rows'
import type { PinnedApprovers } from '@/domain/models/app/automations/actions/approval/approver-validation'
import type { Effect } from 'effect'

export type * from './approval-quorum-rows'
export type {
  RecordApprovalListRow,
  RecordReference,
  TableApprovalListRow,
} from './record-approval-rows'

/**
 * A pending/resolved automation-step approval row, projected to exactly the
 * columns the resolution endpoint reads. `runId` links the row to the paused
 * run; `stepIndex` is the 0-indexed position of the approval action that
 * paused it (the resume re-runs every action AFTER this index).
 */
export interface AutomationApprovalRow {
  readonly id: string
  readonly runId: string | null
  readonly stepIndex: number
  readonly status: string
  /**
   * The persisted `approvers` JSON, raw: `all-admins`, an array of emails and
   * role names, or null (agent rows and requests recorded before the column
   * existed). Read it through `toApproverList`.
   */
  readonly approvers: unknown
  /** When the request times out; `null` when the action declared no timeout. */
  readonly expiresAt: Date | null
  /** The message the approver is shown, as rendered for the run; `null` once a run withheld it. */
  readonly message?: string | null
  /**
   * How many approvals decide the request under `require`; `null` (or absent)
   * when the first answer decides it (`any`, the default, and every request
   * raised before `require` existed).
   */
  readonly requiredApprovals?: number | null
}

/**
 * An automation-step approval request as the approvals list reads it: every
 * column the wire row needs, plus the paused run's automation name.
 */
export interface AutomationApprovalListRow {
  readonly id: string
  readonly runId: string
  readonly automationName: string
  /** The 0-indexed position of the request step in its run. */
  readonly stepIndex: number
  readonly status: string
  readonly message: string | null
  readonly approvers: unknown
  readonly createdAt: Date
  readonly expiresAt: Date | null
  readonly respondedAt: Date | null
}

/** A pending request the reminder sweep may remind: the row, its age and its reminders so far. */
export interface RemindableApprovalRow extends AutomationApprovalRow {
  readonly runId: string
  readonly createdAt: Date
  readonly remindersSent: number
  readonly lastRemindedAt: Date | null
  /** When this reminder fell due: the sweep's cursor. */
  readonly nextReminderAt: Date
}

/** A request linked to a run, with the approvers it persisted (raw). */
export interface RunApproversRow {
  readonly runId: string
  readonly approvers: unknown
}

/**
 * Database error for automation-step approval operations.
 */
export class AutomationApprovalDatabaseError extends Data.TaggedError(
  'AutomationApprovalDatabaseError'
)<{
  readonly cause: unknown
}> {}

/**
 * A locking request refused at its insert: another waiting request already
 * locks the record (the partial unique index over waiting locking requests).
 */
export class ApprovalRecordLockedError extends Data.TaggedError('ApprovalRecordLockedError')<{
  readonly table: string
}> {}

/**
 * A locking request on whole tables refused at its insert: another waiting
 * request already freezes `table` (the partial unique index over waiting
 * freezes), and nothing of the new request was stored.
 */
export class ApprovalTableFrozenError extends Data.TaggedError('ApprovalTableFrozenError')<{
  readonly table: string
}> {}

/** A pending request requiring a quorum, with when it was raised: the sweep's cursor. */
export interface PendingQuorumRow extends AutomationApprovalRow {
  readonly createdAt: Date
}

export class AutomationApprovalRepository extends Context.Service<
  AutomationApprovalRepository,
  {
    /**
     * Insert a `pending` approval row for an automation step.
     *
     * `runId` links the pending row to the paused run (the approval-pause design / RESUME-004) so
     * the run-scoped resolution endpoint can locate and resume it; it is omitted
     * (column left null) when no run row was persisted, as for agent rows.
     * `timeoutSeconds` / `expiresAt` are likewise omitted when the action
     * declared no parseable timeout.
     */
    readonly insertPending: (input: {
      readonly message: string
      readonly stepIndex: number
      readonly runId: string | undefined
      readonly timeoutSeconds: number | undefined
      readonly expiresAt: Date | undefined
      /**
       * Who may resolve the request, as rendered for this run. Omitted when
       * the action declared none, which reads as `all-admins`.
       */
      readonly approvers: 'all-admins' | PinnedApprovers | undefined
      /** When its first reminder falls due; omitted for a step without reminders. */
      readonly nextReminderAt?: Date | undefined
      /**
       * Under `require` other than `any`: how many approvals decide it, and
       * the accounts it reached, in order (its electorate, at most 50), each
       * given an unanswered vote in the same transaction as the request.
       */
      readonly quorum?: { readonly required: number; readonly electorate: readonly string[] }
      /** The record the request is raised on, and whether it freezes it while it waits. */
      readonly record?: RecordReference & { readonly lock: boolean }
      /**
       * The whole tables the request is raised on, in order, and whether it
       * freezes them while it waits; stored with the request in one
       * transaction.
       */
      readonly tables?: { readonly names: readonly string[]; readonly lock: boolean }
      /**
       * Answers the new request's id; a second waiting lock on the record, or
       * a second waiting freeze of one of the tables, fails and stores nothing.
       */
    }) => Effect.Effect<
      string | undefined,
      AutomationApprovalDatabaseError | ApprovalRecordLockedError | ApprovalTableFrozenError
    >

    /** The requests raised on one whole table, newest first, each with every table it names. */
    readonly listTableRequests: (
      table: string
    ) => Effect.Effect<readonly TableApprovalListRow[], AutomationApprovalDatabaseError>

    /**
     * The first of `names`, in their order, that a waiting locking request on
     * whole tables freezes now; `undefined` when none is frozen.
     */
    readonly frozenTableAmong: (
      names: readonly string[]
    ) => Effect.Effect<string | undefined, AutomationApprovalDatabaseError>

    /** The requests raised on one record, newest first. */
    readonly listRecordRequests: (
      record: RecordReference
    ) => Effect.Effect<readonly RecordApprovalListRow[], AutomationApprovalDatabaseError>

    /** Whether a pending request of a run still waiting on it locks the record. */
    readonly hasLockingRequest: (
      record: RecordReference
    ) => Effect.Effect<boolean, AutomationApprovalDatabaseError>

    /** Load an approval row by id. Returns `undefined` when no row matches. */
    readonly findById: (
      id: string
    ) => Effect.Effect<AutomationApprovalRow | undefined, AutomationApprovalDatabaseError>

    /**
     * The automation-step requests (rows linked to a run) carrying `status`,
     * newest first. Agent approvals are not included. Filtering by who may
     * resolve each one is the caller's job: the rule needs the app's roles.
     */
    readonly listAutomationStepRequests: (input: {
      readonly status: string
      /** At most this many rows are read, the newest kept. */
      readonly limit: number
    }) => Effect.Effect<readonly AutomationApprovalListRow[], AutomationApprovalDatabaseError>

    /**
     * Every request linked to a run, whatever its status — or only those of
     * `runId` when given — with the approvers it persisted. Read to decide who
     * may read a run: an approver a request names may read the run it pauses.
     *
     * `mentioning` narrows the read in the query to the requests whose
     * persisted approvers contain one of the given strings anywhere in their
     * text (a role name, an account id). It is a SUPERSET of the requests that
     * name the caller — the caller still applies the exact approver rule — so
     * a non-admin's run list reads the requests that could name them, not the
     * whole history.
     */
    readonly listRunApprovers: (input: {
      readonly runId?: string
      readonly mentioning?: readonly string[]
    }) => Effect.Effect<readonly RunApproversRow[], AutomationApprovalDatabaseError>

    /**
     * The id of the pending request a run is paused on, or `undefined` when
     * the run waits on none.
     */
    readonly findPendingIdByRunId: (
      runId: string
    ) => Effect.Effect<string | undefined, AutomationApprovalDatabaseError>

    /**
     * The automation-step requests (rows linked to a run) still `pending`
     * whose `expiresAt` is at or before `now`, oldest deadline first (ties by
     * id, so the order is total and a cursor over it is stable). Read by
     * the timeout sweep, which decides from each run's automation what the
     * timeout means.
     */
    readonly listExpiredPending: (input: {
      readonly now: Date
      /** At most this many rows are read per call. */
      readonly limit: number
      /**
       * Read only the rows past this one in `(expiresAt, id)` order — the last
       * row of the previous page — so a sweep can step over the requests it
       * leaves open instead of reading them again at the head of every page.
       */
      readonly after?: { readonly expiresAt: Date; readonly id: string }
    }) => Effect.Effect<readonly AutomationApprovalRow[], AutomationApprovalDatabaseError>

    /**
     * The automation-step requests still `pending` whose next reminder is due
     * at `now` (`next_reminder_at`, indexed) and whose deadline, when they
     * have one, is after it: earliest due first (ties by id, so a cursor over
     * the order is stable). A request without reminders is never read.
     */
    readonly listRemindable: (input: {
      readonly now: Date
      readonly limit: number
      /** Read only the rows past this one in `(nextReminderAt, id)` order. */
      readonly after?: { readonly nextReminderAt: Date; readonly id: string }
    }) => Effect.Effect<readonly RemindableApprovalRow[], AutomationApprovalDatabaseError>

    /**
     * Claim the next reminder of a PENDING request: count it, stamp when it
     * went and when the one after falls due (`next`, null when none is left),
     * only while the request is still pending and has sent exactly
     * `remindersSent`. One conditional UPDATE, so of two sweeps (two
     * processes on one database) that read the same row, one claims it and
     * the other answers `false`: a reminder is sent once.
     */
    readonly claimReminder: (input: {
      readonly id: string
      readonly remindersSent: number
      readonly at: Date
      readonly next: Date | null
    }) => Effect.Effect<boolean, AutomationApprovalDatabaseError>

    /**
     * Store when a PENDING request's next reminder falls due under the plan its
     * step declares now (`next`, null once the plan is spent), only while it has
     * sent exactly `remindersSent`: a request listed as due whose plan changed
     * (a lower `max`, a longer `every`) leaves the due read instead of being
     * read on every sweep. A claim that got there first wins.
     */
    readonly rescheduleReminder: (input: {
      readonly id: string
      readonly remindersSent: number
      readonly next: Date | null
    }) => Effect.Effect<void, AutomationApprovalDatabaseError>

    /** Remind a request no more: clear its next reminder (its automation or step is gone). */
    readonly clearReminder: (id: string) => Effect.Effect<void, AutomationApprovalDatabaseError>

    /**
     * Count one approver's answer to a request requiring a quorum, in one
     * transaction: the request row is locked while it is pending (a no-op
     * UPDATE, which serialises concurrent answers on both engines), the
     * account's unanswered vote is set (compare-and-set on an unanswered
     * vote, so an account answers once), the votes are counted, and when the
     * answer reaches the quorum, or leaves too few approvers to reach it, the
     * request moves out of `pending` in the same transaction (its reminder
     * cleared, the deciding account stamped when its answer is the decision).
     * Of two answers arriving together, the second counts the first, so
     * exactly one decides. The approvers in `cannotAnswer` (banned, erased,
     * no longer approvers) are left out of the count the request can reach.
     */
    readonly castVote: (input: {
      readonly requestId: string
      readonly userId: string
      readonly decision: 'approved' | 'rejected'
      readonly cannotAnswer: ReadonlySet<string>
    }) => Effect.Effect<ApprovalVoteOutcome, AutomationApprovalDatabaseError>

    /**
     * Judge a pending request requiring a quorum again, with no new answer:
     * in one transaction that locks it, `rejected` when the approvers left who
     * could still approve, `cannotAnswer` aside, are too few to reach its
     * count, the request then rejected with nobody stamped; `undefined` when
     * it still waits, or is no longer pending.
     */
    readonly rejudgeQuorum: (input: {
      readonly requestId: string
      readonly cannotAnswer: ReadonlySet<string>
    }) => Effect.Effect<'rejected' | undefined, AutomationApprovalDatabaseError>

    /** The electorate of a request requiring a quorum, and each account's answer. */
    readonly listVoters: (
      requestId: string
    ) => Effect.Effect<readonly ApprovalVoter[], AutomationApprovalDatabaseError>

    /**
     * Every answer `userId` gave to an approval request of an automation run,
     * newest first: each vote she cast on a request requiring several
     * approvals, and each request her own answer decided. Never another
     * approver's answer.
     */
    readonly listAnswersOf: (
      userId: string
    ) => Effect.Effect<readonly ApprovalAnswerRow[], AutomationApprovalDatabaseError>

    /**
     * At most `limit` pending requests requiring a quorum and linked to a run,
     * oldest first (ties by id, so a cursor over the order is stable), past
     * `after` when given.
     */
    readonly listPendingQuorum: (input: {
      readonly limit: number
      /** Read only the rows past this one in `(createdAt, id)` order. */
      readonly after?: { readonly createdAt: Date; readonly id: string }
    }) => Effect.Effect<readonly PendingQuorumRow[], AutomationApprovalDatabaseError>

    /** A request's quorum tally, or `undefined` for a request the first answer decides. */
    readonly tallyVotes: (
      requestId: string
    ) => Effect.Effect<ApprovalQuorumTally | undefined, AutomationApprovalDatabaseError>

    /** The accounts that already answered a request requiring a quorum: its reminders skip them. */
    readonly listAnsweredVoters: (
      requestId: string
    ) => Effect.Effect<ReadonlySet<string>, AutomationApprovalDatabaseError>

    /**
     * Move a PENDING approval row to `status` (`approved` / `rejected`),
     * stamping `respondedAt` — and `approvedById` when a person answered; a
     * timeout leaves it empty. Returns the new status when the row was pending
     * and is now updated; `undefined` when no pending row matched — an unknown
     * id, or a request another caller (or the timeout) resolved first.
     */
    readonly resolvePending: (input: {
      readonly id: string
      readonly status: string
      readonly approvedById?: string
    }) => Effect.Effect<string | undefined, AutomationApprovalDatabaseError>
  }
>()('AutomationApprovalRepository') {}
