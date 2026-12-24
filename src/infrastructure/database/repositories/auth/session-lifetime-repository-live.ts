/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, eq, gt, isNull, ne, or } from 'drizzle-orm'
import { Effect, Layer } from 'effect'
import {
  SessionLifetimeDatabaseError,
  SessionLifetimeRepository,
} from '@/application/ports/repositories/auth/session-lifetime-repository'
import { DESKTOP_SIGN_IN_METHOD } from '@/domain/models/app/auth/passkeys-service'
import { authSessionsTable } from '@/infrastructure/database/drizzle/dialect-schema'
import { Database } from '@/infrastructure/database/drizzle/layer'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'

const wrap = makeDbWrap((cause) => new SessionLifetimeDatabaseError({ cause }))

/**
 * The one question the one-per-account rule asks of `session`'s account: a
 * session opened after it that is neither an impersonation nor the desktop
 * app's own (`outsideOneSessionRule`). Read with `LIMIT 1`,
 * whatever the number of sessions the account holds.
 */
export const newerOwnSessionCondition = (session: {
  readonly userId: string
  readonly createdAt: Date
}) => {
  const sessions = authSessionsTable()
  return and(
    eq(sessions.userId, session.userId),
    gt(sessions.createdAt, session.createdAt),
    isNull(sessions.impersonatedBy),
    or(isNull(sessions.signInMethod), ne(sessions.signInMethod, DESKTOP_SIGN_IN_METHOD))
  )
}

/** Drizzle implementation of the session-lifetime read, on the active dialect's `auth.session`. */
export const SessionLifetimeRepositoryLive = Layer.effect(
  SessionLifetimeRepository,
  Effect.map(Database, ({ client: db }) =>
    SessionLifetimeRepository.of({
      findSessionLifetime: (sessionId) =>
        wrap(async () => {
          const sessions = authSessionsTable()
          const lifetime = {
            id: sessions.id,
            userId: sessions.userId,
            createdAt: sessions.createdAt,
            updatedAt: sessions.updatedAt,
            impersonatedBy: sessions.impersonatedBy,
            signInMethod: sessions.signInMethod,
          }
          const [session] = await db
            .select(lifetime)
            .from(sessions)
            .where(eq(sessions.id, sessionId))
            .limit(1)
          if (session === undefined) return undefined
          const newer = await db
            .select({ id: sessions.id })
            .from(sessions)
            .where(newerOwnSessionCondition(session))
            .limit(1)
          return { session, newerOwnSession: newer.length > 0 }
        }),
    })
  )
)
