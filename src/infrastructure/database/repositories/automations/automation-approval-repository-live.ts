/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Automation Approval Repository Implementation (Drizzle).
 *
 * Owns the `system.automation_approval_requests` table for automation-step
 * approvals: load a pending row by id, and mark it `approved` / `rejected`
 * (run-scoped resolution endpoint). Raising a request and counting a quorum's
 * answers live in `automation-approval-vote-repository-live.ts`.
 *
 * Dialect-resolved (`resolveDialectSchema`) so both Postgres and SQLite share
 * the same query path. Every method surfaces a typed
 * `AutomationApprovalDatabaseError` on failure (via `makeDbWrap`).
 */

import { and, asc, desc, eq, gt, isNotNull, isNull, lte, or, sql, type SQL } from 'drizzle-orm'
import {
  AutomationApprovalDatabaseError,
  AutomationApprovalRepository,
  type AutomationApprovalListRow,
  type AutomationApprovalRow,
  type PendingQuorumRow,
  type RemindableApprovalRow,
  type RunApproversRow,
} from '@/application/ports/repositories/automations/automation-approval-repository'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import {
  layerOverDatabase,
  type MembersOverDatabase,
} from '@/infrastructure/database/drizzle/layer'
import {
  automationDefinitions as definitionsPg,
  automationRuns as runsPg,
} from '@/infrastructure/database/drizzle/schema/automation'
import { automationApprovalRequests as approvalsPg } from '@/infrastructure/database/drizzle/schema/automation-approval-requests'
import {
  automationDefinitions as definitionsSqlite,
  automationRuns as runsSqlite,
} from '@/infrastructure/database/drizzle/schema-sqlite/automation'
import { automationApprovalRequests as approvalsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/automation-approval-requests'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { approvalAnswerMembers } from './automation-approval-answer-repository-live'
import { approvalRecordMembers } from './automation-approval-record-repository-live'
import { approvalTableMembers } from './automation-approval-table-repository-live'
import { approvalVoteMembers } from './automation-approval-vote-repository-live'

const automationApprovalRequests = resolveDialectSchema(approvalsPg, approvalsSqlite)
const automationRuns = resolveDialectSchema(runsPg, runsSqlite)
const automationDefinitions = resolveDialectSchema(definitionsPg, definitionsSqlite)

/** Wrap a DB promise, adapting failures to AutomationApprovalDatabaseError. */
const wrap = makeDbWrap((cause) => new AutomationApprovalDatabaseError({ cause }))

/**
 * The requests whose persisted approvers mention one of `needles` anywhere in
 * their JSON text — bound values, so a role name is data, never SQL. The match
 * only ever WIDENS: `%`/`_` are wildcards, and a `"` or `\\` (which JSON text
 * escapes, and PostgreSQL's LIKE reads as its escape) is matched as a wildcard
 * run. The caller applies the exact approver rule to what comes back.
 * No needle list: no narrowing.
 */
const mentioningFilter = (needles: readonly string[] | undefined): readonly SQL[] =>
  needles === undefined
    ? []
    : [
        or(
          ...needles.map(
            (needle) =>
              sql`CAST(${automationApprovalRequests.approvers} AS TEXT) LIKE ${`%${needle.split(/["\\]/).join('%')}%`}`
          )
        ) ?? sql`1 = 0`,
      ]

/** The columns an {@link AutomationApprovalRow} projects. */
const approvalRowColumns = {
  id: automationApprovalRequests.id,
  runId: automationApprovalRequests.runId,
  stepIndex: automationApprovalRequests.stepIndex,
  status: automationApprovalRequests.status,
  approvers: automationApprovalRequests.approvers,
  expiresAt: automationApprovalRequests.expiresAt,
  message: automationApprovalRequests.message,
  requiredApprovals: automationApprovalRequests.requiredApprovals,
}

/**
 * The rows the timeout sweep reads: automation-step requests still `pending`
 * whose deadline is at or before `now` — and, when `after` is given, only those
 * past it in `(expiresAt, id)` order. The cursor is what lets a sweep read past
 * a request it leaves open (`onTimeout: escalate`, no `onTimeout`, an
 * automation since removed from the config): without it those rows, being the
 * oldest, would hold the head of every page forever and starve the requests
 * behind them.
 */
export const expiredPendingCondition = (input: {
  readonly now: Date
  readonly after?: { readonly expiresAt: Date; readonly id: string }
}) =>
  and(
    eq(automationApprovalRequests.status, 'pending'),
    isNotNull(automationApprovalRequests.runId),
    lte(automationApprovalRequests.expiresAt, input.now),
    input.after === undefined
      ? undefined
      : or(
          gt(automationApprovalRequests.expiresAt, input.after.expiresAt),
          and(
            eq(automationApprovalRequests.expiresAt, input.after.expiresAt),
            gt(automationApprovalRequests.id, input.after.id)
          )
        )
  )

/**
 * The rows the quorum sweep reads: pending requests requiring a quorum and
 * linked to a run, past `after` in `(createdAt, id)` order when given, so the
 * sweep pages through them all rather than reading the oldest page each tick.
 */
export const pendingQuorumCondition = (after?: { readonly createdAt: Date; readonly id: string }) =>
  and(
    eq(automationApprovalRequests.status, 'pending'),
    isNotNull(automationApprovalRequests.requiredApprovals),
    isNotNull(automationApprovalRequests.runId),
    after === undefined
      ? undefined
      : or(
          gt(automationApprovalRequests.createdAt, after.createdAt),
          and(
            eq(automationApprovalRequests.createdAt, after.createdAt),
            gt(automationApprovalRequests.id, after.id)
          )
        )
  )

/**
 * The rows the reminder sweep reads: automation-step requests still `pending`
 * whose next reminder is due at `now`, not past their deadline, and past
 * `after` in `(nextReminderAt, id)` order when given. A request without
 * reminders has none due, so a backlog of them takes no sweep's room.
 */
const remindableCondition = (input: {
  readonly now: Date
  readonly after?: { readonly nextReminderAt: Date; readonly id: string }
}) =>
  and(
    eq(automationApprovalRequests.status, 'pending'),
    isNotNull(automationApprovalRequests.runId),
    lte(automationApprovalRequests.nextReminderAt, input.now),
    or(
      isNull(automationApprovalRequests.expiresAt),
      gt(automationApprovalRequests.expiresAt, input.now)
    ),
    input.after === undefined
      ? undefined
      : or(
          gt(automationApprovalRequests.nextReminderAt, input.after.nextReminderAt),
          and(
            eq(automationApprovalRequests.nextReminderAt, input.after.nextReminderAt),
            gt(automationApprovalRequests.id, input.after.id)
          )
        )
  )

/**
 * The claim's guard: the row, and only while it is still `pending`. The
 * UPDATE that carries it is one statement, so the database decides the race —
 * PostgreSQL re-checks the predicate against the row version it locked, SQLite
 * serialises writers — and of two resolutions of one request, from one server
 * or two sharing a database, exactly one matches.
 */
export const pendingClaimCondition = (id: string) =>
  and(eq(automationApprovalRequests.id, id), eq(automationApprovalRequests.status, 'pending'))

const members: MembersOverDatabase<typeof AutomationApprovalRepository> = {
  ...approvalVoteMembers,
  ...approvalAnswerMembers,
  ...approvalRecordMembers,
  ...approvalTableMembers,

  findById: (db) => (id) =>
    wrap(async (): Promise<AutomationApprovalRow | undefined> => {
      const rows = await db
        .select(approvalRowColumns)
        .from(automationApprovalRequests)
        .where(eq(automationApprovalRequests.id, id))
        .limit(1)
      const row = rows[0]
      return row === undefined ? undefined : row
    }),

  // An INNER join on the run is what keeps agent approvals (no run) out, and
  // it names each row's automation from its definition in the same read.
  listAutomationStepRequests:
    (db) =>
    ({ status, limit }) =>
      wrap(async (): Promise<readonly AutomationApprovalListRow[]> => {
        const rows = await db
          .select({
            id: automationApprovalRequests.id,
            runId: automationRuns.id,
            automationName: automationDefinitions.name,
            stepIndex: automationApprovalRequests.stepIndex,
            status: automationApprovalRequests.status,
            message: automationApprovalRequests.message,
            approvers: automationApprovalRequests.approvers,
            createdAt: automationApprovalRequests.createdAt,
            expiresAt: automationApprovalRequests.expiresAt,
            respondedAt: automationApprovalRequests.respondedAt,
          })
          .from(automationApprovalRequests)
          .innerJoin(automationRuns, eq(automationRuns.id, automationApprovalRequests.runId))
          .innerJoin(
            automationDefinitions,
            eq(automationDefinitions.id, automationRuns.automationId)
          )
          .where(eq(automationApprovalRequests.status, status))
          .orderBy(desc(automationApprovalRequests.createdAt), desc(automationApprovalRequests.id))
          .limit(limit)
        return rows
      }),

  listRunApprovers:
    (db) =>
    ({ runId, mentioning }) =>
      wrap(async (): Promise<readonly RunApproversRow[]> => {
        const rows = await db
          .select({
            runId: automationApprovalRequests.runId,
            approvers: automationApprovalRequests.approvers,
          })
          .from(automationApprovalRequests)
          .where(
            and(
              runId === undefined
                ? isNotNull(automationApprovalRequests.runId)
                : eq(automationApprovalRequests.runId, runId),
              ...mentioningFilter(mentioning)
            )
          )
        return rows.flatMap((row) =>
          row.runId === null ? [] : [{ runId: row.runId, approvers: row.approvers }]
        )
      }),

  findPendingIdByRunId: (db) => (runId) =>
    wrap(async (): Promise<string | undefined> => {
      const rows = await db
        .select({ id: automationApprovalRequests.id })
        .from(automationApprovalRequests)
        .where(
          and(
            eq(automationApprovalRequests.runId, runId),
            eq(automationApprovalRequests.status, 'pending')
          )
        )
        .orderBy(desc(automationApprovalRequests.createdAt))
        .limit(1)
      return rows[0]?.id
    }),

  // The status index narrows to the pending rows; the deadline filters those.
  listExpiredPending:
    (db) =>
    ({ now, limit, after }) =>
      wrap(async (): Promise<readonly AutomationApprovalRow[]> =>
        db
          .select(approvalRowColumns)
          .from(automationApprovalRequests)
          .where(expiredPendingCondition({ now, ...(after === undefined ? {} : { after }) }))
          .orderBy(asc(automationApprovalRequests.expiresAt), asc(automationApprovalRequests.id))
          .limit(limit)
      ),

  listPendingQuorum:
    (db) =>
    ({ limit, after }) =>
      wrap(async (): Promise<readonly PendingQuorumRow[]> => {
        const rows = await db
          .select({ ...approvalRowColumns, createdAt: automationApprovalRequests.createdAt })
          .from(automationApprovalRequests)
          .where(pendingQuorumCondition(after))
          .orderBy(asc(automationApprovalRequests.createdAt), asc(automationApprovalRequests.id))
          .limit(limit)
        return rows
      }),

  listRemindable:
    (db) =>
    ({ now, limit, after }) =>
      wrap(async (): Promise<readonly RemindableApprovalRow[]> => {
        const rows = await db
          .select({
            ...approvalRowColumns,
            createdAt: automationApprovalRequests.createdAt,
            remindersSent: automationApprovalRequests.remindersSent,
            lastRemindedAt: automationApprovalRequests.lastRemindedAt,
            nextReminderAt: automationApprovalRequests.nextReminderAt,
          })
          .from(automationApprovalRequests)
          .where(remindableCondition({ now, ...(after === undefined ? {} : { after }) }))
          .orderBy(
            asc(automationApprovalRequests.nextReminderAt),
            asc(automationApprovalRequests.id)
          )
          .limit(limit)
        return rows.flatMap(({ runId, nextReminderAt, ...row }) =>
          runId === null || nextReminderAt === null ? [] : [{ ...row, runId, nextReminderAt }]
        )
      }),

  // Compare-and-set on the count: of two sweeps reading one row, one claims its reminder.
  claimReminder:
    (db) =>
    ({ id, remindersSent, at, next }) =>
      wrap(async (): Promise<boolean> => {
        const updated = await db
          .update(automationApprovalRequests)
          .set({ remindersSent: remindersSent + 1, lastRemindedAt: at, nextReminderAt: next })
          .where(
            and(
              pendingClaimCondition(id),
              eq(automationApprovalRequests.remindersSent, remindersSent)
            )
          )
          .returning({ id: automationApprovalRequests.id })
        return updated.length > 0
      }),

  // Compare-and-set on the count, as the claim: a reminder claimed meanwhile keeps its own due time.
  rescheduleReminder:
    (db) =>
    ({ id, remindersSent, next }) =>
      wrap(async (): Promise<void> => {
        await db
          .update(automationApprovalRequests)
          .set({ nextReminderAt: next })
          .where(
            and(
              pendingClaimCondition(id),
              eq(automationApprovalRequests.remindersSent, remindersSent)
            )
          )
      }),

  clearReminder: (db) => (id) =>
    wrap(async (): Promise<void> => {
      await db
        .update(automationApprovalRequests)
        .set({ nextReminderAt: null })
        .where(eq(automationApprovalRequests.id, id))
    }),

  // Compare-and-set on `pending` (`pendingClaimCondition`): of two concurrent
  // resolutions of one request, exactly one updates the row. The other reads
  // `undefined` and is refused, so an approval can never resume its run twice.
  resolvePending:
    (db) =>
    ({ id, status, approvedById }) =>
      wrap(async (): Promise<string | undefined> => {
        const updated = await db
          .update(automationApprovalRequests)
          .set({
            status,
            respondedAt: new Date(),
            // A decided request is reminded no more: off the due read for good.
            nextReminderAt: null,
            ...(approvedById === undefined ? {} : { approvedById }),
          })
          .where(pendingClaimCondition(id))
          .returning({ status: automationApprovalRequests.status })
        return updated[0]?.status
      }),
}

export const AutomationApprovalRepositoryLive = layerOverDatabase(
  AutomationApprovalRepository,
  members
)
