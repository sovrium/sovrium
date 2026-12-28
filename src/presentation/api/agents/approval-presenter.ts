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

import { maskHeldArguments } from '@/application/use-cases/automations/run/secret-props'
import {
  agentApprovalListResponseSchema,
  executeResultSchema,
  serializedApprovalSchema,
} from '@/domain/models/api/agents/agents'
import { ApiErrorCode } from '@/domain/models/api/error'
import {
  approvalArguments,
  type ApprovalOrigin,
  type ApprovalRecord,
} from '@/domain/models/app/agents/approval-record-service'
import { errorBody } from '@/presentation/api/runtime/auth-helpers'
import { shapedJson } from '@/presentation/api/runtime/run-effect'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/**
 * What only a person who may decide the request reads: the held call's
 * arguments, its secret ones as `***` whatever her role, and where it came from.
 */
const decidersView = (record: ApprovalRecord, app: App | undefined): Record<string, unknown> => ({
  arguments: approvalArguments({
    actionPayload: maskHeldArguments(app, record.action, record.actionPayload),
  }),
  ...(record.origin === undefined ? {} : { origin: shownOrigin(record.origin) }),
})

/** Where a call came from, as it is answered: a visitor's mark is the engine's own. */
const shownOrigin = ({ kind, runId, automation, messageId }: ApprovalOrigin): ApprovalOrigin => ({
  kind,
  runId,
  automation,
  messageId,
})

/** Who reads an approval: whether she may decide it, and the app that names its secrets. */
interface ApprovalReader {
  readonly app: App | undefined
  readonly mayDecide: boolean
}

/**
 * Serialize an approval record for API responses. `mayDecide` adds what only
 * a person who may decide it reads.
 */
const serializeApproval = (
  record: ApprovalRecord,
  { app, mayDecide }: ApprovalReader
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
  ...(mayDecide ? decidersView(record, app) : {}),
  ...(record.execution === undefined ? {} : { execution: record.execution }),
})

/** Answer one approval. */
export const answerApproval = (
  c: Context,
  record: ApprovalRecord,
  reader: ApprovalReader
): Response => shapedJson(c, serializeApproval(record, reader), serializedApprovalSchema)

/** Answer a list of approvals. */
export const answerApprovals = (
  c: Context,
  records: readonly ApprovalRecord[],
  reader: ApprovalReader
): Response =>
  shapedJson(
    c,
    { approvals: records.map((record) => serializeApproval(record, reader)) },
    agentApprovalListResponseSchema
  )

/** Answer a decision whose row could not be written: the call waits on, and nothing ran. */
export const answerUnsavedDecision = (c: Readonly<Context>): Response =>
  c.json(
    errorBody({
      error:
        'The decision could not be saved, so nothing ran and the call still waits. Try again in a moment.',
      code: ApiErrorCode.SERVICE_UNAVAILABLE,
    }),
    503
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
