/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHash } from 'node:crypto'
import { eq, sql, type AnyColumn, type SQL } from 'drizzle-orm'
import { Effect, Layer, Option } from 'effect'
import {
  IdentityStamp,
  IdentityStampReadError,
  type CallerFact,
  type CallerFacts,
  type SessionRefreshWindow,
  type StampedSession,
} from '@/application/ports/services/identity-stamp'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { parseJsonOr } from '@/domain/kernel/format/json-text'
import {
  rememberedIdentityStands,
  rememberedIdentityStandsUntil,
  type RememberedIdentity,
} from '@/domain/models/app/auth/identity-memo-service'
import {
  reachKeyOf,
  type OrganizationReach,
} from '@/domain/models/app/auth/organization-reach-service'
import { sessionLimitsOf } from '@/domain/models/app/auth/session-limits-service'
import {
  authSessionsTable,
  authTeamMembersTable,
  authTeamsTable,
  authUsersTable,
  identityStampTable,
} from '@/infrastructure/database/drizzle/dialect-schema'
import {
  Database,
  type DatabaseService,
  type Dialect,
} from '@/infrastructure/database/drizzle/layer'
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
  /**
   * Once a recall stood: until when it keeps standing while the stamp holds
   * (`rememberedIdentityStandsUntil`). Absent before the first that stood.
   */
  readonly standsUntil?: number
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

/** What an access grant says, which its organisation's records alone may be read by. */
const GRANT_FACTS: ReadonlySet<CallerFact['kind']> = new Set(['accessRoles', 'assignments'])

/**
 * The memory key of a fact: its kind, and the scope it was read for when it has
 * one. What her grants say is remembered for the organisation she works in: one
 * session may move to another, where they say something else.
 */
const factKey = (fact: CallerFact, reach: OrganizationReach | undefined): string => {
  const own = 'scope' in fact ? `${fact.kind}:${fact.scope}` : fact.kind
  return reach === undefined || reach.kind === 'neutral' || !GRANT_FACTS.has(fact.kind)
    ? own
    : `${own}@${reachKeyOf(reach)}`
}

/** A cookie is a bearer secret: the memory is keyed by its digest, never by the cookie. */
const keyOf = (credential: string): string => createHash('sha256').update(credential).digest('hex')

/** The facts of one entry, as a request's caller memory. */
const factsOf = (entry: MemoEntry): CallerFacts => ({
  remember: (fact, userId, read) => {
    if (userId !== entry.userId) return read
    return Effect.flatMap(Effect.serviceOption(OrganizationBoundary), (held) => {
      const key = factKey(fact, Option.getOrUndefined(held))
      return entry.facts.has(key)
        ? // The value was stored by this same read's success, typed by its own key.
          Effect.succeed(entry.facts.get(key) as Effect.Success<typeof read>)
        : Effect.tap(read, (value) =>
            Effect.sync(() => {
              entry.facts.set(key, value)
            })
          )
    })
  },
})

/** `Date` or epoch milliseconds, as each dialect's driver hands a timestamp back. */
const millisOf = (value: Date | number | string): number =>
  value instanceof Date ? value.getTime() : new Date(value).getTime()

/**
 * The names of the groups `userId` belongs to, as one JSON array text: the
 * groups read (a `team_member` row joined to its `team`), aggregated so it
 * rides the session's statement. `[]` for none, on both engines.
 */
const groupNamesOf = (dialect: Dialect, userId: AnyColumn): SQL<string | null> => {
  const teams = authTeamsTable()
  const members = authTeamMembersTable()
  const names = dialect.sql.byEngine({
    postgres: sql`COALESCE(json_agg(${teams.name})::text, '[]')`,
    sqlite: sql`json_group_array(${teams.name})`,
  })
  return sql<
    string | null
  >`(SELECT ${names} FROM ${members} INNER JOIN ${teams} ON ${teams.id} = ${members.teamId} WHERE ${members.userId} = ${userId})`
}

/** The group names a {@link groupNamesOf} text holds; none when it holds anything else. */
const groupNamesIn = (text: string | null): readonly string[] => {
  const names = text === null ? [] : parseJsonOr(text, [])
  return Array.isArray(names)
    ? names.filter((name): name is string => typeof name === 'string')
    : []
}

/**
 * Her groups as the session's statement selects them: read, unless a memory
 * expected to stand under `expectedStamp` answers them, in which case they are
 * read only when the stamp read is another (`NULL` otherwise: the database
 * never evaluates the groups for it).
 */
const groupsColumn = (dialect: Dialect, expectedStamp: number | undefined) => {
  const groups = groupNamesOf(dialect, authSessionsTable().userId)
  return expectedStamp === undefined
    ? groups
    : sql<
        string | null
      >`(CASE WHEN ${identityStampTable().value} = ${expectedStamp} THEN NULL ELSE ${groups} END)`
}

/**
 * What the session's statement selects: the session row, her account, her ban,
 * stored role and groups, and the stamp. Nested as the stamped read holds them.
 */
const stampedColumns = (dialect: Dialect, expectedStamp: number | undefined) => {
  const sessions = authSessionsTable()
  const users = authUsersTable()
  return {
    session: {
      ...{ id: sessions.id, userId: sessions.userId, token: sessions.token },
      ...{ expiresAt: sessions.expiresAt, createdAt: sessions.createdAt },
      ...{ updatedAt: sessions.updatedAt, ipAddress: sessions.ipAddress },
      ...{ userAgent: sessions.userAgent, impersonatedBy: sessions.impersonatedBy },
      activeOrganizationId: sessions.activeOrganizationId,
      signInMethod: sessions.signInMethod,
    },
    account: {
      ...{ name: users.name, email: users.email, emailVerified: users.emailVerified },
      ...{ language: users.language, notifyAutomationAlerts: users.notifyAutomationAlerts },
      ...{ notifyWeeklyDigest: users.notifyWeeklyDigest, twoFactorEnabled: users.twoFactorEnabled },
      isAnonymous: users.isAnonymous,
    },
    ...{ banned: users.banned, banExpires: users.banExpires, role: users.role },
    groups: groupsColumn(dialect, expectedStamp),
    stamp: identityStampTable().value,
  }
}

/**
 * The session holding `token`, its account's ban and stored role, her account
 * and her groups, and the stamp, in ONE statement. No row when the session, its
 * account or the stamp row is missing: the caller then asks the auth library.
 * Her groups are left unread when the stamp is `expectedStamp` (a memory
 * expected to stand answers them).
 */
const readSessionWithStamp = (
  { client: db, dialect }: DatabaseService,
  token: string,
  expectedStamp: number | undefined
): Effect.Effect<StampedSession | undefined, IdentityStampReadError> =>
  wrap(async () => {
    const sessions = authSessionsTable()
    const stamp = identityStampTable()
    const [row] = await db
      .select(stampedColumns(dialect, expectedStamp))
      .from(sessions)
      .innerJoin(authUsersTable(), eq(authUsersTable().id, sessions.userId))
      .innerJoin(stamp, eq(stamp.id, 1))
      .where(eq(sessions.token, token))
      .limit(1)
    if (row === undefined) return undefined
    const { session, banExpires, groups, ...rest } = row
    return {
      ...rest,
      session: {
        ...session,
        expiresAt: new Date(millisOf(session.expiresAt)),
        createdAt: new Date(millisOf(session.createdAt)),
        updatedAt: new Date(millisOf(session.updatedAt)),
      },
      banExpires: banExpires === null ? null : new Date(millisOf(banExpires)),
      // `NULL` only where a memory expected to stand was to answer them: left unread.
      ...(groups === null && expectedStamp !== undefined ? {} : { groups: groupNamesIn(groups) }),
      stamp: Number(row.stamp),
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

/**
 * Keep `read`'s stamp when it is newer than any read before it, and forget
 * every memory learned under an older one: none of them can stand again.
 */
const noteStamp = (
  seen: NewestStamp,
  memo: Map<string, MemoEntry>,
  read: StampedSession | undefined
): void => {
  if (read === undefined || (seen.newest !== undefined && read.stamp <= seen.newest)) return
  seen.newest = read.stamp
  memo.forEach((entry, key) => {
    if (entry.stamp < read.stamp) memo.delete(key)
  })
}

/**
 * A memory started from `read`. Her role and groups were read in the statement
 * that read the stamp, so they are known now: the request starting the memory
 * does not read them again. Each value is the one its read answers (a role of
 * `undefined` for none); groups the statement left unread are read when asked.
 */
const entryOf = (read: StampedSession): MemoEntry => ({
  stamp: read.stamp,
  sessionId: read.session.id,
  userId: read.session.userId,
  rememberedAt: Date.now(),
  facts: new Map<string, unknown>([
    ['role', read.role ?? undefined],
    ...(read.groups === undefined ? [] : [['groups', read.groups] as const]),
  ]),
})

/**
 * The stamp a memory for `credential` is expected to stand under, its groups
 * then answered from it: a recall of it stood, and only time ends that before
 * the stamp moves. `undefined` otherwise.
 */
const expectedStampOf = (
  memo: ReadonlyMap<string, MemoEntry>,
  credential: string | undefined
): number | undefined => {
  const entry = credential === undefined ? undefined : memo.get(keyOf(credential))
  return entry?.standsUntil !== undefined && Date.now() < entry.standsUntil
    ? entry.stamp
    : undefined
}

/** The identity stamp over `app`'s database: the session read, and the memory. */
export const makeIdentityStampLive = (app: Readonly<Pick<App, 'auth'>> | undefined) =>
  Layer.effect(
    IdentityStamp,
    Effect.map(Database, (database) => {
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
            const current = { expiresAt: read.session.expiresAt.getTime() }
            const standsUntil = rememberedIdentityStandsUntil(entry, current, window)
            if (entry.standsUntil !== standsUntil) memo.set(key, { ...entry, standsUntil })
            return factsOf(entry)
          }
          memo.delete(key)
          return undefined
        })
      const remember = (credential: string, read: StampedSession) =>
        Effect.sync(() => {
          const key = keyOf(credential)
          const entry = entryOf(read)
          memo.delete(key)
          // Learned under a stamp already moved past: it could never stand.
          if (seen.newest !== undefined && read.stamp < seen.newest) return factsOf(entry)
          memo.set(key, entry)
          if (memo.size > MEMO_LIMIT) {
            const oldest = memo.keys().next()
            if (oldest.done !== true) memo.delete(oldest.value)
          }
          return factsOf(entry)
        })
      return IdentityStamp.of({
        remembers,
        readSession: (token, credential) =>
          Effect.suspend(() =>
            readSessionWithStamp(database, token, expectedStampOf(memo, credential))
          ).pipe(Effect.tap((read) => Effect.sync(() => noteStamp(seen, memo, read)))),
        recall,
        remember,
        newestStamp: () => seen.newest,
      })
    })
  )
