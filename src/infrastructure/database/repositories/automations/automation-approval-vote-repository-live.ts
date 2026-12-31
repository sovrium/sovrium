/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The quorum side of `AutomationApprovalRepository`: raising a request with
 * its electorate, counting one approver's answer, and reading the tally.
 *
 * A request requiring a quorum (`require` other than `any`) is inserted with
 * one unanswered vote per account it reached (`automation_approval_votes`,
 * unique on request and account), in one transaction, so the electorate is
 * fixed when the request is raised: an account that gains the role later has
 * no vote to cast. An answer is one transaction: the pending request row is
 * locked first (a no-op UPDATE guarded on `pending`, which PostgreSQL holds
 * until commit and SQLite serialises with every writer), so two answers to one
 * request are counted one after the other, and the second sees the first.
 */

import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm'
import { Effect } from 'effect'
import {
  ApprovalRecordLockedError,
  ApprovalTableFrozenError,
  AutomationApprovalDatabaseError,
  type ApprovalQuorumTally,
  type ApprovalVoteOutcome,
  type AutomationApprovalRepository,
} from '@/application/ports/repositories/automations/automation-approval-repository'
import { quorumDecisionOf } from '@/domain/models/app/automations/actions/approval/approval-quorum-service'
import { writeWhileOrganizationOpen } from '@/infrastructure/database/account-hold'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import {
  automationApprovalRequests as approvalsPg,
  automationApprovalVotes as votesPg,
} from '@/infrastructure/database/drizzle/schema/automation-approval-requests'
import {
  automationApprovalRequests as approvalsSqlite,
  automationApprovalVotes as votesSqlite,
} from '@/infrastructure/database/drizzle/schema-sqlite/automation-approval-requests'
import { holdOrganization } from '@/infrastructure/database/organizations/organization-hold'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { organizationOfOwnedRow } from '@/infrastructure/database/table-queries/statement/owned-rows'
import { withinBoundary } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import { closeAbandonedLocks, RECORD_LOCKED } from './automation-approval-record-repository-live'
import { insertRequestTables } from './automation-approval-table-repository-live'
import type { PortableTx } from '@/infrastructure/database/drizzle/db'
import type { MembersOverDatabase } from '@/infrastructure/database/drizzle/layer'
import type { PortableQueries } from '@/infrastructure/database/drizzle/portable-db'

const requests = resolveDialectSchema(approvalsPg, approvalsSqlite)
const votes = resolveDialectSchema(votesPg, votesSqlite)

const wrap = makeDbWrap((cause) => new AutomationApprovalDatabaseError({ cause }))
const failed = (cause: unknown) => new AutomationApprovalDatabaseError({ cause })

type Members = MembersOverDatabase<typeof AutomationApprovalRepository>

const pendingRequest = (id: string) => and(eq(requests.id, id), eq(requests.status, 'pending'))

/**
 * A request's votes counted against its required approvals. An account erased
 * while the request waits, or one in `cannotAnswer` (banned, no longer an
 * approver), leaves the count it can reach; a vote it cast stays counted.
 */
const countVotes = async (
  db: PortableQueries,
  requestId: string,
  quorum: { readonly required: number; readonly cannotAnswer: ReadonlySet<string> }
): Promise<ApprovalQuorumTally & { readonly unanswered: number }> => {
  const rows = await db
    .select({ userId: votes.userId, decision: votes.decision })
    .from(votes)
    .where(eq(votes.requestId, requestId))
  return {
    approvals: rows.filter((row) => row.decision === 'approved').length,
    rejections: rows.filter((row) => row.decision === 'rejected').length,
    unanswered: rows.filter(
      (row) => row.decision === null && row.userId !== null && !quorum.cannotAnswer.has(row.userId)
    ).length,
    required: quorum.required,
  }
}

/** The answer `userId` gave to the request, if any. */
const heldAnswer = async (
  tx: Readonly<PortableTx>,
  requestId: string,
  userId: string
): Promise<{ readonly held: 'approved' | 'rejected' | null } | undefined> => {
  const rows = await tx
    .select({ decision: votes.decision })
    .from(votes)
    .where(and(eq(votes.requestId, requestId), eq(votes.userId, userId)))
    .limit(1)
  const row = rows[0]
  if (row === undefined) return undefined
  return { held: row.decision === 'approved' || row.decision === 'rejected' ? row.decision : null }
}

/** Why an answer that set no vote was refused: the account answered, or was never reached. */
const unsetVoteOutcome = async (
  tx: Readonly<PortableTx>,
  requestId: string,
  userId: string
): Promise<ApprovalVoteOutcome> => {
  const answer = await heldAnswer(tx, requestId, userId)
  return answer?.held === undefined || answer.held === null
    ? { kind: 'not-an-approver' }
    : { kind: 'already-answered', held: answer.held }
}

/** The status a request no longer pending holds, and the answer this account gave to it. */
const closedOutcome = async (
  tx: Readonly<PortableTx>,
  requestId: string,
  userId: string
): Promise<ApprovalVoteOutcome> => {
  const rows = await tx
    .select({ status: requests.status })
    .from(requests)
    .where(eq(requests.id, requestId))
    .limit(1)
  const answer = await heldAnswer(tx, requestId, userId)
  return {
    kind: 'closed',
    status: rows[0]?.status ?? 'unknown',
    ...(answer?.held === undefined || answer.held === null ? {} : { held: answer.held }),
  }
}

/** Lock the pending request (see the module header): its required count, or `undefined`. */
const lockPending = async (
  tx: Readonly<PortableTx>,
  requestId: string
): Promise<number | undefined> => {
  const locked = await tx
    .update(requests)
    .set({ remindersSent: sql`${requests.remindersSent}` })
    .where(pendingRequest(requestId))
    .returning({ required: requests.requiredApprovals })
  return locked[0]?.required ?? undefined
}

/** Move the locked request out of `pending`, its reminder cleared, `stamped` the deciding account. */
const decideLocked = async (
  tx: Readonly<PortableTx>,
  requestId: string,
  decided: 'approved' | 'rejected',
  stamped: string | null
): Promise<void> => {
  await tx
    .update(requests)
    // A decided request is reminded no more.
    .set({ status: decided, respondedAt: new Date(), nextReminderAt: null, approvedById: stamped })
    .where(pendingRequest(requestId))
}

/** Count one answer inside the transaction that locked its request (see the module header). */
const castVoteIn = async (
  tx: Readonly<PortableTx>,
  input: Parameters<ReturnType<Members['castVote']>>[0]
): Promise<ApprovalVoteOutcome> => {
  const { requestId, userId, decision, cannotAnswer } = input
  const required = await lockPending(tx, requestId)
  if (required === undefined) return closedOutcome(tx, requestId, userId)
  const cast = await tx
    .update(votes)
    .set({ decision, decidedAt: new Date() })
    .where(and(eq(votes.requestId, requestId), eq(votes.userId, userId), isNull(votes.decision)))
    .returning({ id: votes.id })
  if (cast.length === 0) return unsetVoteOutcome(tx, requestId, userId)
  const { unanswered, ...tally } = await countVotes(tx, requestId, { required, cannotAnswer })
  const decided = quorumDecisionOf({ ...tally, unanswered })
  if (decided === undefined) return { kind: 'counted', tally }
  // The answer is stamped as the decider only when it is the decision itself.
  await decideLocked(tx, requestId, decided, decided === decision ? userId : null)
  return { kind: 'counted', tally, decided }
}

/**
 * Insert the pending request row, with its quorum's two counts when it has one.
 * A locking request first closes the abandoned locks on its record, then
 * yields to a waiting one: the partial unique index refuses the second.
 */
/** The request's record columns, empty for a request on no record. */
const recordColumnsOf = (record: Parameters<ReturnType<Members['insertPending']>>[0]['record']) =>
  record === undefined
    ? {}
    : { recordTable: record.table, recordId: record.recordId, recordLock: record.lock }

/** A request as it is stored: what the step asked for, and the organisation it is of. */
type PendingRequest = Parameters<ReturnType<Members['insertPending']>>[0] & {
  readonly organizationId?: string
}

const insertRequest = async (
  db: PortableQueries,
  input: PendingRequest
): Promise<string | undefined | typeof RECORD_LOCKED> => {
  const { record } = input
  const locking = record?.lock === true
  if (locking) await closeAbandonedLocks(db, record)
  const id = await insertRow(db, input)
  return id === undefined && locking ? RECORD_LOCKED : id
}

/** The request row itself; nothing when a unique index refuses it. */
const insertRow = async (
  db: PortableQueries,
  input: PendingRequest
): Promise<string | undefined> => {
  const { message, stepIndex, runId, timeoutSeconds, expiresAt, approvers, nextReminderAt } = input
  const { quorum, record, organizationId } = input
  const [inserted] = await db
    .insert(requests)
    .values({
      stepIndex,
      status: 'pending',
      message,
      ...(approvers !== undefined ? { approvers } : {}),
      ...(runId !== undefined ? { runId } : {}),
      ...(timeoutSeconds !== undefined ? { timeoutSeconds } : {}),
      ...(expiresAt !== undefined ? { expiresAt } : {}),
      ...(nextReminderAt !== undefined ? { nextReminderAt } : {}),
      ...(quorum === undefined
        ? {}
        : { requiredApprovals: quorum.required, electorateSize: quorum.electorate.length }),
      ...recordColumnsOf(record),
      ...(organizationId === undefined ? {} : { organizationId }),
    })
    .onConflictDoNothing()
    .returning({ id: requests.id })
  return inserted?.id
}

/** Thrown inside the insert's transaction to roll it back: `table` is already frozen. */
class TableFrozenSignal extends Error {
  constructor(readonly table: string) {
    super(`table '${table}' is already frozen by a waiting request`)
  }
}

/** The members of the repository this module implements. */
export const approvalVoteMembers: Pick<
  Members,
  | 'insertPending'
  | 'castVote'
  | 'rejudgeQuorum'
  | 'listVoters'
  | 'tallyVotes'
  | 'listAnsweredVoters'
> = {
  insertPending: (db, dialect) => (asked) =>
    withinBoundary(dialect, (limited) => {
      const input = { ...asked, ...organizationOfOwnedRow(limited) }
      const { quorum, tables } = input
      const inserted =
        quorum === undefined && tables === undefined
          ? writeWhileOrganizationOpen(
              { client: db, dialect: limited },
              (held) => insertRequest(held, input),
              failed
            )
          : withPromiseTransaction(
              db,
              async (tx): Promise<string | undefined | typeof RECORD_LOCKED> => {
                await holdOrganization(tx, limited)
                const requestId = await insertRequest(tx, input)
                if (typeof requestId !== 'string') return requestId
                const refused =
                  tables === undefined
                    ? undefined
                    : await insertRequestTables(tx, limited, requestId, tables)
                // Another waiting request freezes a table: nothing of this one is kept.
                if (refused !== undefined) throw new TableFrozenSignal(refused.frozen)
                if (quorum !== undefined && quorum.electorate.length > 0) {
                  await tx
                    .insert(votes)
                    .values(quorum.electorate.map((userId) => ({ requestId, userId })))
                }
                return requestId
              },
              (cause): AutomationApprovalDatabaseError | ApprovalTableFrozenError =>
                cause instanceof TableFrozenSignal
                  ? new ApprovalTableFrozenError({ table: cause.table })
                  : failed(cause)
            )
      return inserted.pipe(
        Effect.filterOrFail(
          (id): id is string | undefined => id !== RECORD_LOCKED,
          () => new ApprovalRecordLockedError({ table: input.record?.table ?? '' })
        )
      )
    }),

  castVote: (db) => (input) => withPromiseTransaction(db, (tx) => castVoteIn(tx, input), failed),

  rejudgeQuorum: (db) => (input) =>
    withPromiseTransaction(
      db,
      async (tx): Promise<'rejected' | undefined> => {
        const required = await lockPending(tx, input.requestId)
        if (required === undefined) return undefined
        const { unanswered, ...tally } = await countVotes(tx, input.requestId, {
          required,
          cannotAnswer: input.cannotAnswer,
        })
        // No answer arrived, so only fewer reachable approvers can decide it: a rejection.
        if (quorumDecisionOf({ ...tally, unanswered }) !== 'rejected') return undefined
        await decideLocked(tx, input.requestId, 'rejected', null)
        return 'rejected'
      },
      failed
    ),

  listVoters: (db) => (requestId) =>
    wrap(async () => {
      const rows = await db
        .select({ userId: votes.userId, decision: votes.decision })
        .from(votes)
        .where(eq(votes.requestId, requestId))
      return rows.map((row) => ({
        userId: row.userId,
        decision: row.decision === 'approved' || row.decision === 'rejected' ? row.decision : null,
      }))
    }),

  tallyVotes: (db) => (requestId) =>
    wrap(async (): Promise<ApprovalQuorumTally | undefined> => {
      const rows = await db
        .select({ required: requests.requiredApprovals })
        .from(requests)
        .where(eq(requests.id, requestId))
        .limit(1)
      const required = rows[0]?.required
      if (required === null || required === undefined) return undefined
      const { unanswered: _unanswered, ...tally } = await countVotes(db, requestId, {
        required,
        cannotAnswer: new Set(),
      })
      return tally
    }),

  listAnsweredVoters: (db) => (requestId) =>
    wrap(async (): Promise<ReadonlySet<string>> => {
      const rows = await db
        .select({ userId: votes.userId })
        .from(votes)
        .where(
          and(eq(votes.requestId, requestId), isNotNull(votes.decision), isNotNull(votes.userId))
        )
      return new Set(rows.flatMap((row) => (row.userId === null ? [] : [row.userId])))
    }),
}
