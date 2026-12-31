/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Use cases for the AI agent-approval DB mirror.
 *
 * The authoritative runtime state for agent approvals is the presentation
 * in-memory store (`agent-approval-store.ts`). These use cases mirror a subset of
 * that state into `system.automation_approval_requests` (so DB-readback spec
 * assertions observe the row) and resolve the approver's email for a decision.
 *
 * They are thin wrappers over {@link ApprovalRepository}: no shaping logic is
 * needed (the route already maps its `ApprovalRecord` onto the port-level
 * `ApprovalMirrorRecord`). The best-effort discard-on-error, of a mirror write
 * and of the email lookup, is applied by the route-side runner, NOT here — the
 * use-case/port contract stays honest about the possible
 * {@link ApprovalDatabaseError}.
 */

import { Effect } from 'effect'
import {
  ApprovalRepository,
  type ApprovalDatabaseError,
  type ApprovalMirrorRecord,
  type KeptRequest,
} from '@/application/ports/repositories/ai/approval-repository'
import type { ApprovalRecord } from '@/domain/models/app/agents/approval-record-service'

/** The columns a request's row keeps, read off the request as the store holds it. */
export const mirrorRecordOf = (record: Readonly<ApprovalRecord>): ApprovalMirrorRecord => ({
  id: record.id,
  status: record.status,
  agentName: record.agentName,
  actionPayload: record.actionPayload,
  actionExecuted: record.actionExecuted,
  timeoutSeconds: record.timeoutSeconds,
  escalated: record.escalated,
  executedAs: record.executedAs,
  escalatedTo: record.escalatedTo,
  expiresAtMs: record.expiresAtMs,
  requestedById: record.requestedById,
  organizationId: record.organizationId,
  origin: record.origin,
  execution: record.execution,
})

/** Mirror a freshly created agent-approval record into the DB table, unless its asker is gone. */
export const mirrorApprovalCreate = (
  record: ApprovalMirrorRecord
): Effect.Effect<KeptRequest, ApprovalDatabaseError, ApprovalRepository> =>
  Effect.gen(function* () {
    const repo = yield* ApprovalRepository
    return yield* repo.insertApprovalRow(record)
  }).pipe(Effect.withSpan('agents.mirror-approval-create'))

/** Mirror an updated agent-approval record into the DB table. */
export const mirrorApprovalUpdate = (
  record: ApprovalMirrorRecord
): Effect.Effect<void, ApprovalDatabaseError, ApprovalRepository> =>
  Effect.gen(function* () {
    const repo = yield* ApprovalRepository
    yield* repo.updateApprovalRow(record)
  }).pipe(Effect.withSpan('agents.mirror-approval-update'))

/** An approving user's email address, by id: `''` when no account holds the id. */
export const lookupApproverEmail = (
  userId: string
): Effect.Effect<string, ApprovalDatabaseError, ApprovalRepository> =>
  Effect.gen(function* () {
    const repo = yield* ApprovalRepository
    return (yield* repo.lookupUserIdentities([userId])).get(userId)?.email ?? ''
  }).pipe(Effect.withSpan('agents.lookup-approver-email'))
