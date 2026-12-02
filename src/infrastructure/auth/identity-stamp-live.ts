/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { Effect, Layer } from 'effect'
import {
  IdentityStamp,
  IdentityStampReadError,
  type CallerFact,
  type CallerFacts,
  type SessionRefreshWindow,
  type StampedSession,
} from '@/application/ports/services/identity-stamp'
import {
  rememberedIdentityStands,
  type RememberedIdentity,
} from '@/domain/models/app/auth/identity-memo-service'
import { sessionLimitsOf } from '@/domain/models/app/auth/session-limits-service'
import {
  authSessionsTable,
  authUsersTable,
  identityStampTable,
} from '@/infrastructure/database/drizzle/dialect-schema'
import { Database, type DatabaseService } from '@/infrastructure/database/drizzle/layer'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import type { App } from '@/domain/models/app'

/**
 * The identity stamp's Live: the one-statement session read, and the memory of
 * each proven session cookie's reader.
 *
 * The memory belongs to the server runtime, which is built for one decoded app,
 * so a config apply starts with an empty memory. It holds raw facts read from
 * the database (a stored role, group names, assignment ids, an email), never a
 * verdict: the app's rules judge them afresh on every request.
 */

/** The most cookies remembered at once; the oldest is forgotten first. */
const MEMO_LIMIT = 10_000

/** What is remembered for one proven cookie. */
interface MemoEntry extends RememberedIdentity {
  readonly facts: Map<string, unknown>
}

/**
 * The driver's own failure, without the statement around it: the query
 * builder's error quotes the statement AND its bound values, and the one value
 * bound here is a session token, which is never logged.
 */
const withoutStatement = (cause: unknown): unknown =>
  cause instanceof Error && cause.message.includes('Failed query')
    ? (cause.cause ?? new Error('the session-and-stamp read failed'))
    : cause

const wrap = makeDbWrap((cause) => new IdentityStampReadError({ cause: withoutStatement(cause) }))

/** The memory key of a fact: its kind, and for assignments the scope read. */
const factKey = (fact: CallerFact): string =>
  fact.kind === 'assignments' ? `assignments:${fact.scope}` : fact.kind

/** A cookie is a bearer secret: the memory is keyed by its digest, never by the cookie. */
const keyOf = (credential: string): string => createHash('sha256').update(credential).digest('hex')

/** The facts of one entry, as a request's caller memory. */
const factsOf = (entry: MemoEntry): CallerFacts => ({
  remember: (fact, userId, read) => {
    if (userId !== entry.userId) return read
    const key = factKey(fact)
    return Effect.suspend(() =>
      entry.facts.has(key)
        ? // The value was stored by this same read's success, typed by its own key.
          Effect.succeed(entry.facts.get(key) as Effect.Success<typeof read>)
        : Effect.tap(read, (value) =>
            Effect.sync(() => {
              entry.facts.set(key, value)
            })
          )
    )
  },
})

/** `Date` or epoch milliseconds, as each dialect's driver hands a timestamp back. */
const millisOf = (value: Date | number | string): number =>
  value instanceof Date ? value.getTime() : new Date(value).getTime()

/**
 * The session holding `token`, its account's ban and stored role, and the
 * stamp, in ONE statement. No row when the session, its account or the stamp row is missing:
 * the caller then asks the auth library.
 */
const readSessionWithStamp = (
  db: DatabaseService['client'],
  token: string
): Effect.Effect<StampedSession | undefined, IdentityStampReadError> =>
  wrap(async () => {
    const sessions = authSessionsTable()
    const users = authUsersTable()
    const stamp = identityStampTable()
    const [row] = await db
      .select({
        id: sessions.id,
        userId: sessions.userId,
        token: sessions.token,
        expiresAt: sessions.expiresAt,
        createdAt: sessions.createdAt,
        updatedAt: sessions.updatedAt,
        ipAddress: sessions.ipAddress,
        userAgent: sessions.userAgent,
        impersonatedBy: sessions.impersonatedBy,
        activeOrganizationId: sessions.activeOrganizationId,
        signInMethod: sessions.signInMethod,
        banned: users.banned,
        banExpires: users.banExpires,
        role: users.role,
        stamp: stamp.value,
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .innerJoin(stamp, eq(stamp.id, 1))
      .where(eq(sessions.token, token))
      .limit(1)
    if (row === undefined) return undefined
    const { banned, banExpires, role, stamp: value, ...session } = row
    return {
      session: {
        ...session,
        expiresAt: new Date(millisOf(session.expiresAt)),
        createdAt: new Date(millisOf(session.createdAt)),
        updatedAt: new Date(millisOf(session.updatedAt)),
      },
      banned,
      banExpires: banExpires === null ? null : new Date(millisOf(banExpires)),
      role,
      stamp: Number(value),
    }
  })

/** The current session, as the memo's judgement reads it. */
const currentOf = (read: StampedSession) => ({
  stamp: read.stamp,
  sessionId: read.session.id,
  userId: read.session.userId,
  expiresAt: read.session.expiresAt.getTime(),
  signInMethod: read.session.signInMethod,
})

/** The newest stamp this server's session reads returned. */
interface NewestStamp {
  newest: number | undefined
}

/** Keep `read`'s stamp when it is newer than any read before it. */
const noteStamp = (seen: NewestStamp, read: StampedSession | undefined): void => {
  if (read !== undefined && (seen.newest === undefined || read.stamp > seen.newest)) {
    seen.newest = read.stamp
  }
}

/** The identity stamp over `app`'s database: the session read, and the memory. */
export const makeIdentityStampLive = (app: Readonly<Pick<App, 'auth'>> | undefined) =>
  Layer.effect(
    IdentityStamp,
    Effect.map(Database, ({ client: db }) => {
      const memo = new Map<string, MemoEntry>()
      // The newest stamp a session read returned: the counter only moves forward.
      const seen: NewestStamp = { newest: undefined }
      // An app that limits its sessions is judged where the auth library reads each one.
      const remembers = sessionLimitsOf(app?.auth, undefined) === undefined
      const recall = (credential: string, read: StampedSession, window: SessionRefreshWindow) =>
        Effect.sync(() => {
          const key = keyOf(credential)
          const entry = memo.get(key)
          if (entry === undefined) return undefined
          if (rememberedIdentityStands(entry, currentOf(read), window, Date.now())) {
            return factsOf(entry)
          }
          memo.delete(key)
          return undefined
        })
      const remember = (credential: string, read: StampedSession) =>
        Effect.sync(() => {
          const key = keyOf(credential)
          const entry: MemoEntry = {
            stamp: read.stamp,
            sessionId: read.session.id,
            userId: read.session.userId,
            rememberedAt: Date.now(),
            // Her role was read in the statement that read the stamp, so it is
            // known now: the request starting the memory does not read it again.
            // The value is the one the role read answers (`undefined` for none).
            facts: new Map<string, unknown>([[factKey({ kind: 'role' }), read.role ?? undefined]]),
          }
          memo.delete(key)
          memo.set(key, entry)
          if (memo.size > MEMO_LIMIT) {
            const oldest = memo.keys().next()
            if (oldest.done !== true) memo.delete(oldest.value)
          }
          return factsOf(entry)
        })
      return IdentityStamp.of({
        remembers,
        readSession: (token) =>
          Effect.tap(readSessionWithStamp(db, token), (read) =>
            Effect.sync(() => noteStamp(seen, read))
          ),
        recall,
        remember,
        newestStamp: () => seen.newest,
      })
    })
  )
