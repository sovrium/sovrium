/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The approval requests raised on one record: the list a reader of the record
 * sees, and whether one of them locks it. Both read the composite index on
 * (`record_table`, `record_id`, `status`).
 */

import { and, desc, eq, inArray, notExists } from 'drizzle-orm'
import {
  AutomationApprovalDatabaseError,
  type AutomationApprovalRepository,
  type RecordApprovalListRow,
} from '@/application/ports/repositories/automations/automation-approval-repository'
import { users as usersPg } from '@/infrastructure/auth/better-auth/schema'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import {
  automationDefinitions as definitionsPg,
  automationRuns as runsPg,
} from '@/infrastructure/database/drizzle/schema/automation'
import { automationApprovalRequests as approvalsPg } from '@/infrastructure/database/drizzle/schema/automation-approval-requests'
import { users as usersSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/auth-tables'
import {
  automationDefinitions as definitionsSqlite,
  automationRuns as runsSqlite,
} from '@/infrastructure/database/drizzle/schema-sqlite/automation'
import { automationApprovalRequests as approvalsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/automation-approval-requests'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { ownedWithinReach } from '@/infrastructure/database/table-queries/statement/owned-rows'
import {
  belongsToTenantTable,
  withinBoundary,
  type TenantDialect,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'
import type { MembersOverDatabase } from '@/infrastructure/database/drizzle/layer'
import type { PortableQueries } from '@/infrastructure/database/drizzle/portable-db'

const requests = resolveDialectSchema(approvalsPg, approvalsSqlite)
const runs = resolveDialectSchema(runsPg, runsSqlite)
const definitions = resolveDialectSchema(definitionsPg, definitionsSqlite)
const users = resolveDialectSchema(usersPg, usersSqlite)

const wrap = makeDbWrap((cause) => new AutomationApprovalDatabaseError({ cause }))

/** The status a run waits in while one of its approval requests is pending. */
const WAITING_APPROVAL = 'waiting-approval'

/**
 * The run statuses that still hold a pending request: waiting on it, or still
 * `running` while the step that raised it has not yet set it waiting. A
 * request raised in the same moment by another run must never close one whose
 * raise is still in progress.
 */
export const HOLDING_RUN_STATUSES: readonly string[] = [WAITING_APPROVAL, 'running']

type Members = MembersOverDatabase<typeof AutomationApprovalRepository>

/** What a locking insert answers when another waiting request locks its record. */
export const RECORD_LOCKED = Symbol('record-locked')

/**
 * Close (`cancelled`) the pending locking requests on `record` whose run no
 * longer waits on them (cancelled, failed): they lock nothing, and must not
 * hold the partial unique index a new locking request is inserted under. A
 * request whose run is still raising it ({@link HOLDING_RUN_STATUSES}) is kept.
 */
export const closeAbandonedLocks = async (
  db: PortableQueries,
  record: { readonly table: string; readonly recordId: string }
): Promise<void> => {
  await db
    .update(requests)
    .set({ status: 'cancelled' })
    .where(
      and(
        eq(requests.recordTable, record.table),
        eq(requests.recordId, record.recordId),
        eq(requests.status, 'pending'),
        eq(requests.recordLock, true),
        notExists(
          db
            .select({ id: runs.id })
            .from(runs)
            .where(
              and(eq(runs.id, requests.runId), inArray(runs.status, [...HOLDING_RUN_STATUSES]))
            )
        )
      )
    )
}

/**
 * A request's status as a list tells it, read from the request alone once it
 * left `pending`, so a status out of `pending` is never rewritten by what its
 * run does later:
 *
 *   - `pending` while its run waits on it; `cancelled` once the run no longer
 *     does (cancelled, failed);
 *   - `expired` when no approver decided it and it was closed at or after its
 *     deadline, whatever the step's `onTimeout` or `onReject` says;
 *   - `cancelled` when it was closed as rejected by its run's cancellation,
 *     which names no deciding approver and comes before any deadline;
 *   - otherwise as stored (`approved`, `rejected` by approvers, `cancelled`).
 */
export const listedStatusOf = (row: {
  readonly status: string
  readonly runStatus: string
  readonly approvedById: string | null
  readonly expiresAt: Date | null
  readonly respondedAt: Date | null
}): string => {
  if (row.status === 'pending') return row.runStatus === WAITING_APPROVAL ? 'pending' : 'cancelled'
  if (row.approvedById !== null) return row.status
  if (closedAtDeadline(row) && (row.status === 'approved' || row.status === 'rejected')) {
    return 'expired'
  }
  return row.status === 'rejected' && row.runStatus === 'cancelled' ? 'cancelled' : row.status
}

/** Whether a request was closed at or after its deadline. */
const closedAtDeadline = (row: {
  readonly expiresAt: Date | null
  readonly respondedAt: Date | null
}): boolean =>
  row.expiresAt !== null &&
  row.respondedAt !== null &&
  row.respondedAt.getTime() >= row.expiresAt.getTime()

/**
 * A request as its record's list tells it, its status by
 * {@link listedStatusOf}; it locks only
 * while it waits, declares the lock, and its run waits on it; a confidential
 * automation's message is withheld, as every payload of its runs is.
 */
const listedAsItStands = (row: {
  readonly id: string
  readonly runId: string | null
  readonly runStartedAt: Date | null
  readonly automationName: string
  readonly status: string
  readonly recordLock: boolean
  readonly message: string | null
  readonly createdAt: Date
  readonly respondedAt: Date | null
  readonly expiresAt: Date | null
  readonly decidedBy: string | null
  readonly runStatus: string
  readonly confidential: boolean
  readonly approvedById: string | null
}): RecordApprovalListRow => {
  const { runStatus, confidential, approvedById, expiresAt, ...listed } = row
  const waiting = runStatus === WAITING_APPROVAL
  const status = listedStatusOf({ ...listed, runStatus, approvedById, expiresAt })
  return {
    ...listed,
    status,
    recordLock: listed.recordLock && status === 'pending' && waiting,
    message: confidential ? null : listed.message,
  }
}

/**
 * Whose requests a reader of the record is told of. On a record every
 * organisation shares, those a run of her own raised, and every one for staff;
 * on a record of her organisation, every one raised on it, whoever's run asked.
 */
const askedOfReader = (dialect: TenantDialect, table: string) =>
  belongsToTenantTable(dialect, table)
    ? undefined
    : ownedWithinReach(dialect, requests.organizationId)

/** The members of the repository this module implements. */
export const approvalRecordMembers: Pick<Members, 'listRecordRequests' | 'hasLockingRequest'> = {
  listRecordRequests: (db, dialect) => (record) =>
    withinBoundary(dialect, (limited) =>
      wrap(async (): Promise<readonly RecordApprovalListRow[]> => {
        const rows = await db
          .select({
            id: requests.id,
            runId: requests.runId,
            runStartedAt: runs.startedAt,
            automationName: definitions.name,
            status: requests.status,
            recordLock: requests.recordLock,
            message: requests.message,
            runStatus: runs.status,
            confidential: runs.confidential,
            approvedById: requests.approvedById,
            createdAt: requests.createdAt,
            respondedAt: requests.respondedAt,
            expiresAt: requests.expiresAt,
            decidedBy: users.name,
          })
          .from(requests)
          .innerJoin(runs, eq(runs.id, requests.runId))
          .innerJoin(definitions, eq(definitions.id, runs.automationId))
          .leftJoin(users, eq(users.id, requests.approvedById))
          .where(
            and(
              eq(requests.recordTable, record.table),
              eq(requests.recordId, record.recordId),
              askedOfReader(limited, record.table)
            )
          )
          .orderBy(desc(requests.createdAt), desc(requests.id))
        return rows.map(listedAsItStands)
      })
    ),

  // A pending request whose run no longer waits on it (cancelled, failed) locks nothing.
  hasLockingRequest: (db) => (record) =>
    wrap(async (): Promise<boolean> => {
      const rows = await db
        .select({ id: requests.id })
        .from(requests)
        .innerJoin(runs, eq(runs.id, requests.runId))
        .where(
          and(
            eq(requests.recordTable, record.table),
            eq(requests.recordId, record.recordId),
            eq(requests.status, 'pending'),
            eq(requests.recordLock, true),
            eq(runs.status, WAITING_APPROVAL)
          )
        )
        .limit(1)
      return rows.length > 0
    }),
}
