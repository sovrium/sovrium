/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An agent's approval request as its row keeps it: the columns it is read back
 * from, and the request they make (`approval-repository-live.ts`).
 */

import { closedWhenUnasked } from '@/domain/models/app/agents/unasked-call-service'
import { originOf } from '@/infrastructure/database/agent-approval-origin'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { automationApprovalRequests as automationApprovalRequestsPg } from '@/infrastructure/database/drizzle/schema/automation-approval-requests'
import { automationApprovalRequests as automationApprovalRequestsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/automation-approval-requests'
import type {
  ApprovalExecution,
  StoredApproval,
} from '@/domain/models/app/agents/approval-record-service'

/**
 * The approval table for the active dialect — `system.automation_approval_requests`
 * on Postgres, the flat `system_automation_approval_requests` on SQLite. The
 * route-side runner discards the repository's failures by design, so a dialect
 * mismatch here leaves the API returning a correct 202 over an empty audit table.
 */
export const automationApprovalRequests = resolveDialectSchema(
  automationApprovalRequestsPg,
  automationApprovalRequestsSqlite
)

/** The columns a request is read back from. */
export const storedColumns = {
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
  organizationId: automationApprovalRequests.organizationId,
  agentRunId: automationApprovalRequests.agentRunId,
  message: automationApprovalRequests.message,
  origin: automationApprovalRequests.origin,
  execution: automationApprovalRequests.execution,
}

export type StoredRow = {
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
  readonly organizationId: string | null
  readonly agentRunId: string | null
  readonly message: string | null
  readonly origin: unknown
  readonly execution: unknown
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

/** The request a row keeps, as every read and every decision takes it (`unasked-call-service.ts`). */
export const toStored = (row: StoredRow): StoredApproval => closedWhenUnasked(asWritten(row))

const asWritten = (row: StoredRow): StoredApproval => ({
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
  organizationId: row.organizationId ?? undefined,
  origin: originOf(row),
  execution: executionOf(row.execution),
  // A request is opened with its call: a row without one was emptied, by the erasure
  // of its run or of who asked, or because nobody is known to have asked for it.
  emptied: row.actionPayload === null,
})
