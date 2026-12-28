/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The waiting calls of `automation_approval_requests` nobody is known to have
 * asked for (`unasked-call-service.ts` judges them), found and closed for the
 * engine's own sweep (`held-call-sweep.ts`).
 *
 * One closed here ends as an erased person's does (`account-purge-held-calls.ts`):
 * `rejected`, its call out of the row. One asked for somebody whose account went
 * before it was written never gets a row ({@link isAskerGone}).
 */

import { and, asc, eq, gt, isNotNull, isNull, or } from 'drizzle-orm'
import { findConstraintViolation } from '@/domain/errors/driver-failure'
import { isUnaskedCall } from '@/domain/models/app/agents/unasked-call-service'
import { originOf } from '@/infrastructure/database/agent-approval-origin'
import {
  authUsersTable,
  resolveDialectSchema,
} from '@/infrastructure/database/drizzle/dialect-schema'
import { automationApprovalRequests as automationApprovalRequestsPg } from '@/infrastructure/database/drizzle/schema/automation-approval-requests'
import { automationApprovalRequests as automationApprovalRequestsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/automation-approval-requests'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const requests = resolveDialectSchema(
  automationApprovalRequestsPg,
  automationApprovalRequestsSqlite
)

/** The rows that may be closed: waiting, with no origin on them, or with no asker and no run. */
const maybeUnasked = and(
  isNotNull(requests.agentName),
  isNotNull(requests.actionPayload),
  eq(requests.status, 'pending'),
  or(isNull(requests.origin), and(isNull(requests.requestedById), isNull(requests.agentRunId)))
)

/** The ids of such calls among `limit` rows after `after`, and where the next page starts. */
export const selectUnaskedCalls = async (
  db: PortableDb,
  after: string | undefined,
  limit: number
): Promise<{ readonly ids: readonly string[]; readonly next: string | undefined }> => {
  const rows = await db
    .select({
      id: requests.id,
      status: requests.status,
      requestedById: requests.requestedById,
      agentRunId: requests.agentRunId,
      message: requests.message,
      origin: requests.origin,
    })
    .from(requests)
    .where(and(maybeUnasked, after === undefined ? undefined : gt(requests.id, after)))
    .orderBy(asc(requests.id))
    .limit(limit)
  return {
    ids: rows
      .filter((row) =>
        isUnaskedCall({
          status: row.status,
          origin: originOf(row),
          requestedById: row.requestedById ?? undefined,
        })
      )
      .map((row) => row.id),
    next: rows.length < limit ? undefined : rows.at(-1)?.id,
  }
}

/** Close one of them, unless it was answered or emptied meanwhile: whether it was closed. */
export const closeUnaskedCall = async (db: PortableDb, id: string): Promise<boolean> => {
  const closed = await db
    .update(requests)
    .set({
      status: 'rejected',
      actionPayload: null,
      message: null,
      nextReminderAt: null,
      respondedAt: new Date(),
    })
    .where(and(eq(requests.id, id), maybeUnasked))
    .returning({ id: requests.id })
  return closed.length > 0
}

/**
 * Whether a new request was refused because its asker has no account any more.
 * The row's own foreign key is the check, so it and the write are one act: an
 * erasure under way holds the account, the insert waits for it, then is refused.
 */
export const isAskerGone = async (
  db: PortableDb,
  askerId: string | undefined,
  error: unknown
): Promise<boolean> => {
  if (askerId === undefined || findConstraintViolation(error) !== 'foreign-key') return false
  const users = authUsersTable()
  const found = await db.select({ id: users.id }).from(users).where(eq(users.id, askerId)).limit(1)
  return found.length === 0
}
