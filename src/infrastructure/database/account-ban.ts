/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a ban does to an account, in one place for every road that bans
 * outside the administrator's endpoint (an automation's `auth` action, a code
 * step's `context.actions.auth.banUser`, the revoke of an invitation whose
 * account already got in): the ban is written, then every session the account
 * holds ends and its live connections close, as the administrator's ban does.
 * Its API keys stop with the ban itself: a key is refused while its owner is
 * banned (`plugins/api-key.ts`).
 *
 * The two halves are separate because the last-admin rail writes the ban,
 * recounts, and may undo it: a refused ban must end nothing, so the sessions
 * end only once the ban stands ({@link endAccountSessions}).
 */

import { eq } from 'drizzle-orm'
import { authSessionsTable, authUsersTable } from '@/infrastructure/database/drizzle/dialect-schema'
import { closeUserConnections, SESSION_ENDED } from '@/infrastructure/realtime/connection-counter'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * Write the ban: `banned = true`, and `ban_reason` only when a reason is
 * supplied (an absent reason leaves the column untouched).
 */
export async function writeAccountBan(
  db: PortableDb,
  userId: string,
  reason?: string
): Promise<void> {
  const users = authUsersTable()
  await db
    .update(users)
    .set(reason === undefined ? { banned: true } : { banned: true, banReason: reason })
    .where(eq(users.id, userId))
}

/**
 * Sign the account out everywhere: delete every session it holds, then close
 * its live connections. Answers how many sessions ended.
 */
export async function endAccountSessions(db: PortableDb, userId: string): Promise<number> {
  const sessions = authSessionsTable()
  const ended = await db
    .delete(sessions)
    .where(eq(sessions.userId, userId))
    .returning({ id: sessions.id })
  closeUserConnections(userId, SESSION_ENDED)
  return ended.length
}

/** Ban the account and sign it out everywhere, for a road with no rail to consult. */
export async function banAndSignOut(db: PortableDb, userId: string, reason?: string) {
  await writeAccountBan(db, userId, reason)
  await endAccountSessions(db, userId)
}
