/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Erasure of what the approval requests hold of an erased person (GDPR Art. 17):
 * the calls she asked an agent for, in a chat or through the agent's execute
 * endpoint, and her address among the approvers of anybody's request.
 *
 * Her calls lose what they were about: the call, its message and its outcome. One
 * already decided keeps its decision, who took it and when; one still waiting is
 * closed `rejected`, so nobody can approve it any more, and a server holding it in
 * memory lets go of it at the next read (`kept-approvals.ts`). A call an automation
 * run raised follows its run instead, whoever started that run.
 *
 * In a list of approvers her address becomes the words that name nobody
 * (`approver-validation.ts`), whichever address she had when the request was raised.
 */

import { sql } from 'drizzle-orm'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { withErasedApprovers } from '@/domain/models/app/automations/actions/approval/approver-validation'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { nowEpochMsSqlLiteralOn } from './sql/dialect-ddl'
import { inTurn } from './sql/statement-slices'
import type { TransactionOn } from './drizzle/layer'

/** Empty the calls `userId` asked an agent for, and close those that still wait. */
export const emptyCallsAskedBy = async (
  { tx, dialect }: TransactionOn,
  userId: string
): Promise<void> => {
  await executeRawOn(
    dialect.kind,
    tx,
    // sql-literal: keyword -- the dialect's own clock expression, no caller value
    sql`UPDATE ${dialect.sql.systemTableRef('automation_approval_requests')} SET responded_at = CASE WHEN status = ${'pending'} THEN ${sql.raw(nowEpochMsSqlLiteralOn(dialect.kind))} ELSE responded_at END, status = CASE WHEN status = ${'pending'} THEN ${'rejected'} ELSE status END, action_payload = NULL, message = NULL, execution = NULL, next_reminder_at = NULL WHERE agent_name IS NOT NULL AND agent_run_id IS NULL AND requested_by_id = ${userId}`
  )
}

/** The rows `where` selects, each list of approvers rewritten where `isErased` says so. */
export const rewriteApprovers = async (
  { tx, dialect }: TransactionOn,
  where: Readonly<ReturnType<typeof sql>>,
  isErased: Parameters<typeof withErasedApprovers>[1]
): Promise<number> => {
  // Locked in one order on PostgreSQL. SQLite has a single writer and nothing to lock,
  // and an order would have it read the table through its key, row by row.
  const locked = dialect.sql.singleWriter ? sql`` : sql` ORDER BY id FOR UPDATE`
  const rows = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT id, CAST(approvers AS TEXT) AS approvers FROM ${dialect.sql.systemTableRef('automation_approval_requests')} WHERE ${where}${locked}`
  )
  const changed = rows.flatMap(({ id, approvers }) => {
    const held = typeof approvers === 'string' ? parseJsonText(approvers) : undefined
    const kept = withErasedApprovers(held, isErased)
    return kept === held ? [] : [{ id, kept: JSON.stringify(kept) }]
  })
  await inTurn(changed, ({ id, kept }) =>
    executeRawOn(
      dialect.kind,
      tx,
      sql`UPDATE ${dialect.sql.systemTableRef('automation_approval_requests')} SET approvers = ${dialect.sql.bindJsonText(kept)} WHERE id = ${id}`
    )
  )
  return changed.length
}

/** A text looked for within JSON text; a sign JSON or a pattern would read otherwise matches any. */
const within = (needle: string): string =>
  `%${needle
    .toLowerCase()
    .split(/["\\%_]/)
    .join('%')}%`

/**
 * Take the erased person out of every list of approvers. The search only narrows
 * (no index holds the lists, so it reads the table once); the exact rule is
 * applied to each row it answers: an address pinned to her account, or one no
 * account was pinned to that is hers now.
 */
export const forgetApprover = async (
  on: TransactionOn,
  userId: string,
  address: string | undefined
): Promise<void> => {
  const text = sql`lower(CAST(approvers AS TEXT))`
  const hers = address?.trim().toLowerCase()
  const named =
    hers === undefined || hers === ''
      ? sql`${text} LIKE ${within(userId)}`
      : sql`(${text} LIKE ${within(userId)} OR ${text} LIKE ${within(hers)})`
  await rewriteApprovers(on, sql`approvers IS NOT NULL AND ${named}`, (listed, account) =>
    account === undefined ? listed === hers : account === userId
  )
}
