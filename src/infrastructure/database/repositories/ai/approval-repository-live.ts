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
 * and resolves the approver's email and name. The column mapping is preserved verbatim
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

import { and, asc, eq, isNotNull } from 'drizzle-orm'
import {
  ApprovalRepository,
  ApprovalDatabaseError,
} from '@/application/ports/repositories/ai/approval-repository'
import { readableAddress } from '@/domain/models/app/auth/anonymous-sign-in-service'
import {
  authUsersTable,
  resolveDialectSchema,
} from '@/infrastructure/database/drizzle/dialect-schema'
import {
  layerOverDatabase,
  type MembersOverDatabase,
} from '@/infrastructure/database/drizzle/layer'
import { automationApprovalRequests as automationApprovalRequestsPg } from '@/infrastructure/database/drizzle/schema/automation-approval-requests'
import { automationApprovalRequests as automationApprovalRequestsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/automation-approval-requests'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import type {
  ApprovalExecution,
  ApprovalOrigin,
  StoredApproval,
} from '@/domain/models/app/agents/approval-record-service'

/**
 * The approval table for the active dialect — `system.automation_approval_requests`
 * on Postgres, the flat `system_automation_approval_requests` on SQLite. The
 * route-side runner discards this repository's failures by design, so a dialect
 * mismatch here leaves the API returning a correct 202 over an empty audit table.
 */
const automationApprovalRequests = resolveDialectSchema(
  automationApprovalRequestsPg,
  automationApprovalRequestsSqlite
)

/** Wrap a DB promise, adapting failures to ApprovalDatabaseError. */
const wrap = makeDbWrap((cause) => new ApprovalDatabaseError({ cause }))

/** The columns a request's origin is kept in: its run, its message id, the rest as JSON. */
const originColumns = (origin: ApprovalOrigin | undefined) =>
  origin === undefined
    ? {}
    : {
        origin: {
          kind: origin.kind,
          ...(origin.automation === undefined ? {} : { automation: origin.automation }),
        },
        ...(origin.runId === undefined ? {} : { agentRunId: origin.runId }),
        ...(origin.messageId === undefined ? {} : { message: origin.messageId }),
      }

const storedColumns = {
  id: automationApprovalRequests.id,
  agentName: automationApprovalRequests.agentName,
  status: automationApprovalRequests.status,
  actionPayload: automationApprovalRequests.actionPayload,
  actionExecuted: automationApprovalRequests.actionExecuted,
  executedAs: automationApprovalRequests.executedAs,
  timeoutSeconds: automationApprovalRequests.timeoutSeconds,
  escalated: automationApprovalRequests.escalated,
  escalatedTo: automationApprovalRequests.escalatedTo,
  createdAt: automationApprovalRequests.createdAt,
  expiresAt: automationApprovalRequests.expiresAt,
  requestedById: automationApprovalRequests.requestedById,
  agentRunId: automationApprovalRequests.agentRunId,
  message: automationApprovalRequests.message,
  origin: automationApprovalRequests.origin,
  execution: automationApprovalRequests.execution,
}

type StoredRow = {
  readonly id: string
  readonly agentName: string | null
  readonly status: string
  readonly actionPayload: unknown
  readonly actionExecuted: boolean
  readonly executedAs: string | null
  readonly timeoutSeconds: number | null
  readonly escalated: boolean
  readonly escalatedTo: string | null
  readonly createdAt: Date
  readonly expiresAt: Date | null
  readonly requestedById: string | null
  readonly agentRunId: string | null
  readonly message: string | null
  readonly origin: unknown
  readonly execution: unknown
}

const ORIGIN_KINDS: ReadonlySet<string> = new Set([
  'mail',
  'automation',
  'schedule',
  'chat',
  'execute',
])

/** The origin a row keeps, read back; none for a row written before it was kept. */
const originOf = (row: StoredRow): ApprovalOrigin | undefined => {
  const origin = (row.origin ?? {}) as { readonly kind?: unknown; readonly automation?: unknown }
  if (typeof origin.kind !== 'string' || !ORIGIN_KINDS.has(origin.kind)) return undefined
  return {
    kind: origin.kind as ApprovalOrigin['kind'],
    ...(row.agentRunId === null ? {} : { runId: row.agentRunId }),
    ...(typeof origin.automation === 'string' ? { automation: origin.automation } : {}),
    ...(row.message === null ? {} : { messageId: row.message }),
  }
}

/** The outcome a row keeps, read back; none until the approved call ran. */
const executionOf = (value: unknown): ApprovalExecution | undefined => {
  const { outcome, code, message } = (value ?? {}) as Record<string, unknown>
  if (outcome === 'succeeded') return { outcome }
  if ((outcome === 'failed' || outcome === 'not-run') && typeof message === 'string') {
    return outcome === 'failed'
      ? { outcome, code: typeof code === 'string' ? code : 'ACTION_FAILED', message }
      : { outcome, code: 'APPROVAL_CANNOT_RUN', message }
  }
  return undefined
}

const toStored = (row: StoredRow): StoredApproval => ({
  id: row.id,
  agentName: row.agentName ?? '',
  status: row.status,
  actionPayload: (row.actionPayload ?? {}) as Readonly<Record<string, unknown>>,
  actionExecuted: row.actionExecuted,
  executedAs: row.executedAs ?? undefined,
  timeoutSeconds: row.timeoutSeconds ?? undefined,
  escalated: row.escalated,
  escalatedTo: row.escalatedTo ?? undefined,
  createdAtMs: row.createdAt.getTime(),
  expiresAtMs: row.expiresAt?.getTime(),
  requestedById: row.requestedById ?? undefined,
  origin: originOf(row),
  execution: executionOf(row.execution),
})

const members: MembersOverDatabase<typeof ApprovalRepository> = {
  findAgentApprovalRow: (db) => (id) =>
    wrap(async () => {
      const rows = await db
        .select(storedColumns)
        .from(automationApprovalRequests)
        .where(
          and(
            eq(automationApprovalRequests.id, id),
            isNotNull(automationApprovalRequests.agentName)
          )
        )
        .limit(1)
      const row = rows[0]
      return row === undefined ? undefined : toStored(row as StoredRow)
    }),

  listAgentApprovalRows: (db) => (agentName) =>
    wrap(async () => {
      const rows = await db
        .select(storedColumns)
        .from(automationApprovalRequests)
        .where(eq(automationApprovalRequests.agentName, agentName))
        .orderBy(asc(automationApprovalRequests.createdAt), asc(automationApprovalRequests.id))
      return rows.map((row) => toStored(row as StoredRow))
    }),

  insertApprovalRow: (db) => (record) =>
    wrap(async () => {
      // `run_id` is null for agent approvals (migration 0006 made it nullable);
      // `step_index` is 0. Column mapping preserved verbatim from approval-db.ts.
      await db.insert(automationApprovalRequests).values({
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
        ...originColumns(record.origin),
      })
    }),

  updateApprovalRow: (db) => (record) =>
    wrap(async () => {
      await db
        .update(automationApprovalRequests)
        .set({
          status: record.status,
          actionExecuted: record.actionExecuted,
          escalated: record.escalated,
          executedAs: record.executedAs ?? undefined,
          escalatedTo: record.escalatedTo ?? undefined,
          respondedAt: new Date(),
          ...(record.execution === undefined ? {} : { execution: record.execution }),
          // A request moved off `pending` has no reminder left to fall due.
          ...(record.status === 'pending' ? {} : { nextReminderAt: null }),
        })
        .where(eq(automationApprovalRequests.id, record.id))
    }),

  lookupUserIdentity: (db) => (userId) =>
    wrap(async () => {
      // Resolve the dialect-correct auth users table per call — `auth.user` on
      // Postgres, `auth_user` on SQLite.
      const users = authUsersTable()
      const rows = await db
        .select({ email: users.email, name: users.name })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1)
      return { email: readableAddress(rows[0]?.email) ?? '', name: rows[0]?.name ?? '' }
    }),
}

export const ApprovalRepositoryLive = layerOverDatabase(ApprovalRepository, members)
