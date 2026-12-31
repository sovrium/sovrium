/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which sessions are still alive, for the realtime re-check sweep.
 *
 * A live connection belongs to the session it opened with. A session that
 * ends inside the engine closes its connections at once (the Better Auth
 * session-delete hook); one that expires, or is deleted outside the engine,
 * is caught here, by the periodic sweep, in ONE indexed read per batch rather
 * than one per connection.
 */

import { and, eq, gt, inArray, isNull, max, ne, or } from 'drizzle-orm'
import { DESKTOP_SIGN_IN_METHOD } from '@/domain/models/app/auth/passkeys-service'
import { sessionEnded, type SessionLimits } from '@/domain/models/app/auth/session-limits-service'
import {
  authApiKeysTable,
  authSessionsTable,
} from '@/infrastructure/database/drizzle/dialect-schema'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * When each of `userIds` last opened a session that one session per account
 * counts (neither an impersonation nor the desktop app's own): one read for
 * the whole batch, whatever the number of sessions they hold.
 */
const newestOwnSessionsIn = async (
  client: PortableDb,
  userIds: readonly string[]
): Promise<ReadonlyMap<string, number>> => {
  if (userIds.length === 0) return new Map()
  const sessions = authSessionsTable()
  const rows = await client
    .select({ userId: sessions.userId, newest: max(sessions.createdAt) })
    .from(sessions)
    .where(
      and(
        inArray(sessions.userId, [...userIds]),
        isNull(sessions.impersonatedBy),
        or(isNull(sessions.signInMethod), ne(sessions.signInMethod, DESKTOP_SIGN_IN_METHOD))
      )
    )
    .groupBy(sessions.userId)
  return new Map(
    rows.flatMap((row) =>
      row.newest === null ? [] : [[row.userId, new Date(row.newest).getTime()] as const]
    )
  )
}

/**
 * The ids among `keyIds` that name an API key still accepted: not disabled,
 * not expired. A connection opened with an `x-api-key` carries the key's id
 * as its session id (the API-key plugin's session stands for the key), so its
 * liveness is the key's: it stays open while the key is valid, and closes
 * once the key is revoked (its row deleted), disabled or past its expiry.
 * One read for the whole batch.
 */
const liveApiKeyIdsIn = async (
  client: PortableDb,
  keyIds: readonly string[]
): Promise<readonly string[]> => {
  if (keyIds.length === 0) return []
  const keys = authApiKeysTable()
  const rows = await client
    .select({ id: keys.id })
    .from(keys)
    .where(
      and(
        inArray(keys.id, [...keyIds]),
        or(isNull(keys.enabled), eq(keys.enabled, true)),
        or(isNull(keys.expiresAt), gt(keys.expiresAt, new Date()))
      )
    )
  return rows.map((row) => row.id)
}

/**
 * The ids among `sessionIds` whose session row still exists, has not
 * expired and, under `limits` (`auth.sessions`), has not ended by a timeout or
 * a newer sign-in: the judgement the auth library's session read makes
 * (`sessionEnded`), so a connection whose session no request carries any more
 * is still closed within one sweep. Read through `client`, in one read per
 * batch plus one for `single`. An id with no session row is asked of the
 * API keys, in one more read: a key's connection lives while its key is
 * accepted, and the session limits, which bound sign-in sessions, do not
 * apply to it. Rejects when a read fails: the caller decides what an
 * unanswered liveness question means.
 */
export const readLiveSessionIdsIn =
  (client: PortableDb, limits?: SessionLimits | undefined) =>
  async (sessionIds: readonly string[]): Promise<ReadonlySet<string>> => {
    if (sessionIds.length === 0) return new Set()
    const sessions = authSessionsTable()
    const rows = await client
      .select({
        id: sessions.id,
        userId: sessions.userId,
        createdAt: sessions.createdAt,
        updatedAt: sessions.updatedAt,
        impersonatedBy: sessions.impersonatedBy,
        signInMethod: sessions.signInMethod,
      })
      .from(sessions)
      .where(and(inArray(sessions.id, [...sessionIds]), gt(sessions.expiresAt, new Date())))
    const found = new Set(rows.map((row) => row.id))
    const liveKeys = await liveApiKeyIdsIn(
      client,
      sessionIds.filter((id) => !found.has(id))
    )
    if (limits === undefined) return new Set([...found, ...liveKeys])
    const newest = limits.single
      ? await newestOwnSessionsIn(client, [...new Set(rows.map((row) => row.userId))])
      : new Map<string, number>()
    const now = Date.now()
    return new Set(
      rows
        .filter((row) => {
          const newer = (newest.get(row.userId) ?? 0) > new Date(row.createdAt).getTime()
          return !sessionEnded(limits, row, newer, now)
        })
        .map((row) => row.id)
        .concat(liveKeys)
    )
  }
