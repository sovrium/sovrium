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
 * holds ends, its live connections close, and every connection it gave an
 * OAuth client (an AI client such as Claude) ends, as the administrator's ban
 * does. Its API keys stop with the ban itself: a key is refused while its
 * owner is banned (`plugins/api-key.ts`). Lifting the ban restores none of it.
 *
 * The two halves are separate because the last-admin rail writes the ban,
 * recounts, and may undo it: a refused ban must end nothing, so the sessions
 * and the connections end only once the ban stands ({@link endBannedAccountAccess}).
 *
 * A ban stands when ending its connections fails: the failure is logged with
 * its cause and the ban is kept. Failing the ban because cleanup failed would
 * leave the account unbanned, which is worse; while the ban stands, every
 * token the connection holds is refused by the live ban check, and lifting it
 * through an unban action ends the connection then.
 */

import { eq } from 'drizzle-orm'
import { authSessionsTable, authUsersTable } from '@/infrastructure/database/drizzle/dialect-schema'
import { endConnectionsOn } from '@/infrastructure/database/repositories/auth/oauth-connection-repository-live'
import { logError } from '@/infrastructure/logging/logger'
import { closeUserConnections, SESSION_ENDED } from '@/infrastructure/realtime/connection-counter'
import type { OAuthConnectionRecord } from '@/application/ports/repositories/auth/oauth-connection-repository'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { Dialect } from '@/infrastructure/database/drizzle/layer'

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

/** Where a ban that stood logs what it could not end: the server log, unless a test hands its own. */
export type BanFailureLog = (message: string, cause: unknown) => void

/**
 * What a ban that stands ends: every session ({@link endAccountSessions}), and
 * every connection the account gave an OAuth client, its consents and grants
 * deleted, so a client's refresh is refused and its outstanding access tokens
 * with it (`api/auth/oauth-token-standing.ts`). `dialect` is the one `db`
 * speaks, handed down by the caller rather than read from the environment.
 *
 * Both are attempted, whatever the other does: the connection is the longer
 * lived credential (a refresh grant outlives every session), so ending it
 * never waits on the sessions. A failure to end the connections is logged with
 * its cause and never raised: the ban already stands (see the module comment).
 * A failure to end the sessions is raised once the connections have been
 * attempted, so each caller reports it as before. Answers the connections that
 * ended, none when ending them failed.
 */
export async function endBannedAccountAccess(
  db: PortableDb,
  dialect: Dialect,
  userId: string,
  logFailure: BanFailureLog = logError
): Promise<ReadonlyArray<OAuthConnectionRecord>> {
  const sessionFailure = await endAccountSessions(db, userId).then(
    () => undefined,
    (cause: unknown) => ({ cause })
  )
  const ended = await endConnectionsOn(db, dialect, userId).catch(
    (cause: unknown): ReadonlyArray<OAuthConnectionRecord> => {
      // Swallowed on purpose, logged first: the ban stands and refuses every
      // token of the connection while it does; failing here would report a ban
      // that stood as one that did not.
      logFailure(
        '[auth] a ban stood but the OAuth client connections of the account could not be ended',
        cause
      )
      return []
    }
  )
  if (sessionFailure !== undefined) throw sessionFailure.cause
  return ended
}

/**
 * End the account's OAuth client connections alone, before a ban on it is
 * lifted (lifting it restores none). Answers the connections that ended.
 */
export function endLiftedBanConnections(
  db: PortableDb,
  dialect: Dialect,
  userId: string
): Promise<ReadonlyArray<OAuthConnectionRecord>> {
  return endConnectionsOn(db, dialect, userId)
}

/**
 * Ban the account and end its access, for a road with no rail to consult.
 * `reason` is written beside the ban when given; `logFailure` is where a
 * connection that could not be ended is reported (the server log by default).
 * Answers the connections that ended, for the audit trail.
 */
export async function banAndSignOut(
  db: PortableDb,
  dialect: Dialect,
  userId: string,
  options: { readonly reason?: string; readonly logFailure?: BanFailureLog } = {}
): Promise<ReadonlyArray<OAuthConnectionRecord>> {
  await writeAccountBan(db, userId, options.reason)
  return endBannedAccountAccess(db, dialect, userId, options.logFailure)
}
