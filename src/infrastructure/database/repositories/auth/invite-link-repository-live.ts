/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { createHmac, randomBytes } from 'node:crypto'
import { and, desc, eq, gt, inArray, isNotNull, isNull, lt, or, sql } from 'drizzle-orm'
import { Effect, Layer, type Context } from 'effect'
import {
  InviteLinkDatabaseError,
  InviteLinkRepository,
  type InviteLinkRow,
} from '@/application/ports/repositories/auth/invite-link-repository'
import { deriveSubkey } from '@/infrastructure/crypto/root-secret'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { Database } from '@/infrastructure/database/drizzle/layer'
import {
  inviteLinkInvitations as invitationsPg,
  inviteLinks as inviteLinksPg,
} from '@/infrastructure/database/drizzle/schema/invite-links'
import {
  inviteLinkInvitations as invitationsSqlite,
  inviteLinks as inviteLinksSqlite,
} from '@/infrastructure/database/drizzle/schema-sqlite/invite-links'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'

/** `auth.invite_link` on PostgreSQL, the flat `auth_invite_link` on SQLite. */
const inviteLinks = resolveDialectSchema(inviteLinksPg, inviteLinksSqlite)
const invitations = resolveDialectSchema(invitationsPg, invitationsSqlite)

const wrap = makeDbWrap((cause) => new InviteLinkDatabaseError({ cause }))

/** Domain separation: this key hashes invite-link secrets and nothing else. */
const SECRET_PURPOSE = 'sovrium-invite-link-secret-v1'

/** The key, derived once on first use. */
const keyOf = (() => {
  const cache: { key?: Buffer } = {}
  return (): Buffer => {
    cache.key ??= deriveSubkey(SECRET_PURPOSE)
    return cache.key
  }
})()

/** The keyed hash a secret is stored and found by. */
const hashSecret = (secret: string): string =>
  createHmac('sha256', keyOf()).update(secret, 'utf8').digest('base64url')

/** 32 random bytes, URL-safe: the secret a link's address carries. */
const mintSecret = (): string => randomBytes(32).toString('base64url')

const dateOf = (value: unknown): Date =>
  value instanceof Date ? value : new Date(typeof value === 'number' ? value : String(value))

const domainsOf = (value: unknown): readonly string[] => {
  const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : value
  return Array.isArray(parsed) ? parsed.filter((entry) => typeof entry === 'string') : []
}

const rowOf = (row: Readonly<Record<string, unknown>>): InviteLinkRow => ({
  id: String(row['id']),
  creatorId: String(row['creatorId']),
  role: String(row['role']),
  maxUses: row['maxUses'] === null || row['maxUses'] === undefined ? null : Number(row['maxUses']),
  uses: Number(row['uses'] ?? 0),
  allowedEmailDomains: domainsOf(row['allowedEmailDomains']),
  createdAt: dateOf(row['createdAt']),
  expiresAt: dateOf(row['expiresAt']),
  revokedAt:
    row['revokedAt'] === null || row['revokedAt'] === undefined ? null : dateOf(row['revokedAt']),
})

/** A link that is not revoked, not expired and not used up. */
const live = (now: Date) =>
  and(
    isNull(inviteLinks.revokedAt),
    gt(inviteLinks.expiresAt, now),
    or(isNull(inviteLinks.maxUses), lt(inviteLinks.uses, inviteLinks.maxUses))
  )

/** The client the live layer reads and writes through. */
type Client = Context.Service.Shape<typeof Database>['client']

const deleteEndedBefore =
  (db: Client): InviteLinkRepository['Service']['deleteEndedBefore'] =>
  (before, limit) =>
    wrap(async () => {
      const ended = await db
        .select({ id: inviteLinks.id })
        .from(inviteLinks)
        .where(
          or(
            lt(inviteLinks.expiresAt, before),
            and(isNotNull(inviteLinks.revokedAt), lt(inviteLinks.revokedAt, before))
          )
        )
        .limit(limit)
      if (ended.length === 0) return 0
      const deleted = await db
        .delete(inviteLinks)
        .where(
          inArray(
            inviteLinks.id,
            ended.map((row) => row.id)
          )
        )
        .returning({ id: inviteLinks.id })
      return deleted.length
    })

/** Remembering which link a pending invitation came from. */
const invitationOps = (
  db: Client
): Pick<
  InviteLinkRepository['Service'],
  'rememberInvitation' | 'invitationLinkOf' | 'forgetInvitation'
> => ({
  rememberInvitation: (userId, linkId) =>
    wrap(() =>
      db
        .insert(invitations)
        .values({ userId, linkId })
        .onConflictDoUpdate({ target: invitations.userId, set: { linkId, createdAt: new Date() } })
    ).pipe(Effect.asVoid),
  invitationLinkOf: (userId) =>
    wrap(() =>
      db
        .select({ linkId: invitations.linkId })
        .from(invitations)
        .where(eq(invitations.userId, userId))
        .limit(1)
    ).pipe(Effect.map((rows) => rows[0]?.linkId)),
  forgetInvitation: (userId) =>
    wrap(() => db.delete(invitations).where(eq(invitations.userId, userId))).pipe(Effect.asVoid),
})

/** Counting a link's uses, by compare-and-set. */
const useOps = (
  db: Client
): Pick<InviteLinkRepository['Service'], 'claimUse' | 'releaseUse' | 'revoke'> => ({
  revoke: (id, now) =>
    wrap(() =>
      db
        .update(inviteLinks)
        .set({ revokedAt: now })
        .where(and(eq(inviteLinks.id, id), isNull(inviteLinks.revokedAt)))
        .returning({ id: inviteLinks.id })
    ).pipe(Effect.map((rows) => rows.length > 0)),
  claimUse: (id, now) =>
    wrap(() =>
      db
        .update(inviteLinks)
        .set({ uses: sql`${inviteLinks.uses} + 1` })
        .where(and(eq(inviteLinks.id, id), live(now)))
        .returning({ id: inviteLinks.id })
    ).pipe(Effect.map((rows) => rows.length > 0)),
  releaseUse: (id) =>
    wrap(() =>
      db
        .update(inviteLinks)
        .set({ uses: sql`${inviteLinks.uses} - 1` })
        .where(and(eq(inviteLinks.id, id), gt(inviteLinks.uses, 0)))
    ).pipe(Effect.asVoid),
})

const service = (db: Client): InviteLinkRepository['Service'] => ({
  ...invitationOps(db),
  ...useOps(db),
  create: (link) =>
    Effect.gen(function* () {
      const secret = mintSecret()
      yield* wrap(() =>
        db.insert(inviteLinks).values({
          ...link,
          allowedEmailDomains: [...link.allowedEmailDomains],
          secretHash: hashSecret(secret),
        })
      )
      return { secret }
    }),
  findLiveBySecret: (secret, now) =>
    wrap(() =>
      db
        .select()
        .from(inviteLinks)
        .where(and(eq(inviteLinks.secretHash, hashSecret(secret)), live(now)))
        .limit(1)
    ).pipe(Effect.map((rows) => (rows[0] === undefined ? undefined : rowOf(rows[0])))),
  findById: (id) =>
    wrap(() => db.select().from(inviteLinks).where(eq(inviteLinks.id, id)).limit(1)).pipe(
      Effect.map((rows) => (rows[0] === undefined ? undefined : rowOf(rows[0])))
    ),
  listLive: ({ now, creatorId, limit }) =>
    wrap(() =>
      db
        .select()
        .from(inviteLinks)
        .where(
          and(live(now), creatorId === undefined ? undefined : eq(inviteLinks.creatorId, creatorId))
        )
        .orderBy(desc(inviteLinks.createdAt))
        .limit(limit)
    ).pipe(Effect.map((rows) => rows.map(rowOf))),
  deleteEndedBefore: deleteEndedBefore(db),
})

export const InviteLinkRepositoryLive = Layer.effect(
  InviteLinkRepository,
  Effect.map(Database, ({ client: db }) => InviteLinkRepository.of(service(db)))
)
