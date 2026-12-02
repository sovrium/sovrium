/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Serialization of AI agent approval records: `serializeApproval` shapes a
 * record into the JSON contract read by the approvals API. A record is built
 * by the domain (`approval-record-service.ts`).
 */

import {
  agentApprovalListResponseSchema,
  executeResultSchema,
  serializedApprovalSchema,
} from '@/domain/models/api/agents/agents'
import {
  approvalArguments,
  type ApprovalRecord,
} from '@/domain/models/app/agents/approval-record-service'
import { shapedJson } from '@/presentation/api/runtime/run-effect'
import type { Context } from 'hono'

/**
 * What only a person who may decide the request reads: the held call's
 * arguments, and where it came from.
 */
const decidersView = (record: ApprovalRecord): Record<string, unknown> => ({
  arguments: approvalArguments(record),
  ...(record.origin === undefined ? {} : { origin: record.origin }),
})

/**
 * Serialize an approval record for API responses. `mayDecide` adds what only
 * a person who may decide it reads.
 */
export const serializeApproval = (
  record: ApprovalRecord,
  mayDecide = false
): Record<string, unknown> => ({
  approvalId: record.id,
  id: record.id,
  agent: record.agentName,
  action: record.action,
  status: record.status,
  timeout: record.timeoutSeconds,
  actionExecuted: record.actionExecuted,
  executedAs: record.executedAs,
  escalated: record.escalated,
  escalatedTo: record.escalated ? record.escalatedTo : undefined,
  createdAt: new Date(record.createdAtMs).toISOString(),
  expiresAt: new Date(record.expiresAtMs).toISOString(),
  ...(mayDecide ? decidersView(record) : {}),
  ...(record.execution === undefined ? {} : { execution: record.execution }),
})

/** Answer one approval. */
export const answerApproval = (c: Context, record: ApprovalRecord, mayDecide = false): Response =>
  shapedJson(c, serializeApproval(record, mayDecide), serializedApprovalSchema)

/** Answer a list of approvals. */
export const answerApprovals = (
  c: Context,
  records: readonly ApprovalRecord[],
  mayDecide = false
): Response =>
  shapedJson(
    c,
    { approvals: records.map((record) => serializeApproval(record, mayDecide)) },
    agentApprovalListResponseSchema
  )

/** Answer an action that ran without waiting for anyone. */
export const answerCompleted = (c: Context, agent: string): Response =>
  shapedJson(c, { status: 'completed', approvalRequired: false, agent }, executeResultSchema)

/** Answer an action held for approval. */
export const answerPendingApproval = (c: Context, approvalId: string, agent: string): Response =>
  shapedJson(
    c,
    { status: 'pending_approval', approvalRequired: true, approvalId, agent },
    executeResultSchema,
    202
  )
