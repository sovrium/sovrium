/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Approval Repository Implementation (Drizzle).
 *
 * Mirrors AI agent approval requests into `system.automation_approval_requests`
 * and reads the emails and names of who decided them. The column mapping is preserved verbatim
 * from the former `approval-db.ts` presentation module. The `run_id` column is
 * left null for agent approvals — the automation-approval table was made
 * `run_id`-nullable in migration 0006 to carry both automation-step and
 * agent-action approvals; `step_index` is 0 for agent approvals.
 *
 * Every method surfaces a typed `ApprovalDatabaseError` on failure (via
 * `makeDbWrap`). The best-effort discard-on-error and the `''` email-lookup
 * default live on the route side (`mirrorBestEffort`), NOT here, so the
 * port contract stays honest about the possible failure.
 */

import { and, asc, eq, gt, inArray, isNotNull, isNull, lte, ne } from 'drizzle-orm'
import { Effect } from 'effect'
import {
  ApprovalRepository,
  ApprovalDatabaseError,
} from '@/application/ports/repositories/ai/approval-repository'
import { isAskedByPerson } from '@/domain/models/app/agents/unasked-call-service'
import { readableAddress } from '@/domain/models/app/auth/anonymous-sign-in-service'
import { writeWhileAccountExists } from '@/infrastructure/database/account-hold'
import { originColumns } from '@/infrastructure/database/agent-approval-origin'
import {
  automationApprovalRequests,
  storedColumns,
  toStored,
  type StoredRow,
} from '@/infrastructure/database/agent-approval-rows'
import {
  authUsersTable,
  organizationClosuresTable,
  resolveDialectSchema,
} from '@/infrastructure/database/drizzle/dialect-schema'
import {
  layerOverDatabase,
  type MembersOverDatabase,
} from '@/infrastructure/database/drizzle/layer'
import { automationRuns as automationRunsPg } from '@/infrastructure/database/drizzle/schema/automation'
import { automationRuns as automationRunsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/automation'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { chunksOf, inTurn } from '@/infrastructure/database/sql/statement-slices'
import { ownedWithinReach } from '@/infrastructure/database/table-queries/statement/owned-rows'
import { withinBoundary } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import {
  closeUnaskedCall,
  isAskerGone,
  selectUnaskedCalls,
} from '@/infrastructure/database/unasked-held-calls'
import type {
  ApprovalMirrorRecord,
  ApprovalUserIdentity,
  KeptRequest,
} from '@/application/ports/repositories/ai/approval-repository'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const automationRuns = resolveDialectSchema(automationRunsPg, automationRunsSqlite)

const failed = (cause: unknown) => new ApprovalDatabaseError({ cause })

/** Wrap a DB promise, adapting failures to ApprovalDatabaseError. */
const wrap = makeDbWrap(failed)

/** A closed or waiting call, as the sweeps read it off its row. */
const keptCallColumns = {
  id: automationApprovalRequests.id,
  actionPayload: automationApprovalRequests.actionPayload,
}

const toKeptCall = (row: { readonly id: string; readonly actionPayload: unknown }) => ({
  id: row.id,
  actionPayload: (row.actionPayload ?? {}) as Readonly<Record<string, unknown>>,
})

/** An agent's request whose row still keeps a call: an emptied one is written no more. */
const keepsAgentCall = and(
  isNotNull(automationApprovalRequests.agentName),
  isNotNull(automationApprovalRequests.actionPayload)
)

/**
 * The row of `id`, unless it was emptied: it is written no more, and the call it
 * ran meanwhile would bring back what it was about.
 */
const unlessEmptied = (id: string) => and(eq(automationApprovalRequests.id, id), keepsAgentCall)

/**
 * A person's call is decided while its row still names her, or still names nobody
 * for a visitor's: an asker who left meanwhile takes her call with her.
 */
const stillAskedBy = (record: ApprovalMirrorRecord) => {
  if (record.origin === undefined || !isAskedByPerson(record.origin)) return undefined
  return record.requestedById === undefined
    ? isNull(automationApprovalRequests.requestedById)
    : eq(automationApprovalRequests.requestedById, record.requestedById)
}

/** What a decision, and later its outcome, writes on a request's row. */
const decisionColumns = (record: ApprovalMirrorRecord) => ({
  status: record.status,
  // A closed request's call, without its secrets (`held-call-closing.ts`).
  ...(record.status === 'pending' ? {} : { actionPayload: record.actionPayload }),
  actionExecuted: record.actionExecuted,
  escalated: record.escalated,
  executedAs: record.executedAs ?? undefined,
  escalatedTo: record.escalatedTo ?? undefined,
  respondedAt: new Date(),
  ...(record.execution === undefined ? {} : { execution: record.execution }),
  // A request moved off `pending` has no reminder left to fall due.
  ...(record.status === 'pending' ? {} : { nextReminderAt: null }),
})

/** Those of `runIds` the run history holds with their values: one an erasure emptied is gone. */
const runsInHistory = async (
  db: PortableDb,
  runIds: readonly string[]
): Promise<ReadonlySet<string>> => {
  const found = await inTurn(chunksOf([...new Set(runIds)]), (chunk) =>
    db
      .select({ id: automationRuns.id })
      .from(automationRuns)
      .where(and(inArray(automationRuns.id, [...chunk]), isNull(automationRuns.valuesErasedAt)))
  )
  return new Set(found.flat().map((row) => row.id))
}

const members: MembersOverDatabase<typeof ApprovalRepository> = {
  findAgentApprovalRow: (db, dialect) => (id) =>
    withinBoundary(dialect, (limited) =>
      wrap(async () => {
        const rows = await db
          .select(storedColumns)
          .from(automationApprovalRequests)
          .where(
            and(
              eq(automationApprovalRequests.id, id),
              isNotNull(automationApprovalRequests.agentName),
              ownedWithinReach(limited, automationApprovalRequests.organizationId)
            )
          )
          .limit(1)
        const row = rows[0]
        return row === undefined ? undefined : toStored(row as StoredRow)
      })
    ),

  listAgentApprovalRows: (db, dialect) => (agentName) =>
    withinBoundary(dialect, (limited) =>
      wrap(async () => {
        const rows = await db
          .select(storedColumns)
          .from(automationApprovalRequests)
          .where(
            and(
              eq(automationApprovalRequests.agentName, agentName),
              ownedWithinReach(limited, automationApprovalRequests.organizationId)
            )
          )
          .orderBy(asc(automationApprovalRequests.createdAt), asc(automationApprovalRequests.id))
        return rows.map((row) => toStored(row as StoredRow))
      })
    ),

  insertApprovalRow: (client, dialect) => (record) =>
    writeWhileAccountExists(
      { client, dialect, organization: record.organizationId },
      undefined,
      async (held) => {
        // `run_id` is null for agent approvals (migration 0006 made it nullable);
        // `step_index` is 0. Column mapping preserved verbatim from approval-db.ts.
        await held.insert(automationApprovalRequests).values({
          id: record.id,
          stepIndex: 0,
          status: record.status,
          agentName: record.agentName,
          actionPayload: record.actionPayload,
          actionExecuted: record.actionExecuted,
          timeoutSeconds: record.timeoutSeconds,
          escalated: record.escalated,
          ...(record.executedAs !== undefined && { executedAs: record.executedAs }),
          ...(record.escalatedTo !== undefined && { escalatedTo: record.escalatedTo }),
          expiresAt: new Date(record.expiresAtMs),
          ...(record.requestedById !== undefined && { requestedById: record.requestedById }),
          ...(record.organizationId !== undefined && { organizationId: record.organizationId }),
          ...originColumns(record.origin),
        })
        return 'kept' as const
      },
      failed
    ).pipe(
      // Asked once the write is over: PostgreSQL answers nothing more in a transaction that failed.
      Effect.catch((failure) =>
        wrap(async (): Promise<KeptRequest> => {
          if (await isAskerGone(client, record.requestedById, failure.cause)) return 'asker-gone'
          throw failure.cause
        })
      )
    ),

  updateApprovalRow: (db) => (record) =>
    wrap(async () => {
      await db
        .update(automationApprovalRequests)
        .set(decisionColumns(record))
        .where(unlessEmptied(record.id))
    }),

  decideAgentApprovalRow: (db) => (record) =>
    wrap(async () => {
      const taken = await db
        .update(automationApprovalRequests)
        .set(decisionColumns(record))
        .where(
          and(
            unlessEmptied(record.id),
            eq(automationApprovalRequests.status, 'pending'),
            stillAskedBy(record)
          )
        )
        .returning({ id: automationApprovalRequests.id })
      if (taken.length > 0) return 'decided'
      const kept = await db
        .select({ id: automationApprovalRequests.id })
        .from(automationApprovalRequests)
        .where(eq(automationApprovalRequests.id, record.id))
        .limit(1)
      if (kept.length > 0) return 'closed'
      const runId = record.origin?.runId
      if (runId === undefined) return 'unkept'
      return (await runsInHistory(db, [runId])).has(runId) ? 'unkept' : 'closed'
    }),

  findErasedOrganizations: (db) => (organizationIds) =>
    wrap(async () => {
      const closures = organizationClosuresTable()
      const erased = await db
        .select({ id: closures.organizationId })
        .from(closures)
        .where(
          and(isNotNull(closures.erasedAt), inArray(closures.organizationId, [...organizationIds]))
        )
      return erased.map(({ id }) => id)
    }),

  findRunsInHistory: (db) => (runIds) => wrap(() => runsInHistory(db, runIds)),

  listUnaskedAgentCalls: (db) => (after, limit) => wrap(() => selectUnaskedCalls(db, after, limit)),

  closeUnaskedAgentCall: (db) => (id) => wrap(() => closeUnaskedCall(db, id)),

  listExpiredAgentCalls: (db) => (now, limit) =>
    wrap(async () => {
      const rows = await db
        .select(keptCallColumns)
        .from(automationApprovalRequests)
        .where(
          and(
            keepsAgentCall,
            eq(automationApprovalRequests.status, 'pending'),
            lte(automationApprovalRequests.expiresAt, now)
          )
        )
        .orderBy(asc(automationApprovalRequests.expiresAt))
        .limit(limit)
      return rows.map(toKeptCall)
    }),

  expireAgentCall: (db) => (id, actionPayload) =>
    wrap(async () => {
      const closed = await db
        .update(automationApprovalRequests)
        .set({ status: 'expired', actionPayload, nextReminderAt: null })
        .where(
          and(
            eq(automationApprovalRequests.id, id),
            eq(automationApprovalRequests.status, 'pending'),
            keepsAgentCall
          )
        )
        .returning({ id: automationApprovalRequests.id })
      return closed.length > 0
    }),

  listClosedAgentCalls: (db) => (after, limit) =>
    wrap(async () => {
      const rows = await db
        .select(keptCallColumns)
        .from(automationApprovalRequests)
        .where(
          and(
            keepsAgentCall,
            ne(automationApprovalRequests.status, 'pending'),
            after === undefined ? undefined : gt(automationApprovalRequests.id, after)
          )
        )
        .orderBy(asc(automationApprovalRequests.id))
        .limit(limit)
      return rows.map(toKeptCall)
    }),

  replaceClosedAgentCall: (db) => (id, actionPayload) =>
    wrap(async () => {
      await db
        .update(automationApprovalRequests)
        .set({ actionPayload })
        .where(
          and(
            eq(automationApprovalRequests.id, id),
            ne(automationApprovalRequests.status, 'pending'),
            keepsAgentCall
          )
        )
    }),

  lookupUserIdentities: (db) => (userIds) =>
    wrap(async () => {
      const wanted = [...new Set(userIds)]
      if (wanted.length === 0) return new Map<string, ApprovalUserIdentity>()
      // Resolve the dialect-correct auth users table per call — `auth.user` on
      // Postgres, `auth_user` on SQLite.
      const users = authUsersTable()
      const rows = await db
        .select({ id: users.id, email: users.email, name: users.name })
        .from(users)
        .where(inArray(users.id, wanted))
      return new Map(
        rows.map(({ id, email, name }) => [
          id,
          { name: name ?? '', email: readableAddress(email) ?? '' },
        ])
      )
    }),
}

export const ApprovalRepositoryLive = layerOverDatabase(ApprovalRepository, members)
