/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, asc, count, eq, ne, sql } from 'drizzle-orm'
import {
  OrganizationMemberDatabaseError,
  OrganizationMemberRepository,
  type GoneMember,
  type MemberRefusal,
} from '@/application/ports/repositories/auth/organization-member-repository'
import { readableAddress } from '@/domain/models/app/auth/anonymous-sign-in-service'
import { SOVRIUM_ORGANIZATION_ID } from '@/infrastructure/auth/better-auth/org-team-seeder'
import {
  invitations as invitationsPg,
  oauthAccessTokens as accessTokensPg,
  oauthConsents as consentsPg,
  oauthRefreshTokens as refreshTokensPg,
} from '@/infrastructure/auth/better-auth/schema'
import {
  authApiKeysTable,
  authMembersTable,
  authOrganizationsTable,
  authSessionsTable,
  authUsersTable,
  resolveDialectSchema,
} from '@/infrastructure/database/drizzle/dialect-schema'
import {
  layerOverDatabase,
  type MembersOverDatabase,
} from '@/infrastructure/database/drizzle/layer'
import {
  invitations as invitationsSqlite,
  oauthAccessTokens as accessTokensSqlite,
  oauthConsents as consentsSqlite,
  oauthRefreshTokens as refreshTokensSqlite,
} from '@/infrastructure/database/drizzle/schema-sqlite/auth-tables'
import { soleOwnershipsOf } from '@/infrastructure/database/organization-sole-owner'
import {
  holdOrganizationPeople,
  holdPersonOpenings,
} from '@/infrastructure/database/organizations/organization-people-lock'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import { countWaitingAt } from './organization-invitation-repository-live'
import type { PortableDb, PortableTx } from '@/infrastructure/database/drizzle/db'
import type { SQL } from 'drizzle-orm'

type Tx = Readonly<PortableTx>

const toError = (cause: unknown) => new OrganizationMemberDatabaseError({ cause })
const wrap = makeDbWrap(toError)

/** The people of one customer organisation: the one holding the app's groups has none. */
const peopleOf = (organizationId: string) => {
  const members = authMembersTable()
  return and(
    eq(members.organizationId, organizationId),
    ne(members.organizationId, SOVRIUM_ORGANIZATION_ID)
  )
}

/** One membership of it, by the id of the membership. */
const membership = (organizationId: string, memberId: string) =>
  and(peopleOf(organizationId), eq(authMembersTable().id, memberId))

/** One person's membership of it. */
const membershipOf = (organizationId: string, userId: string) =>
  and(peopleOf(organizationId), eq(authMembersTable().userId, userId))

const countPeople = async (db: PortableDb | Tx, where: SQL | undefined): Promise<number> => {
  const rows = await db.select({ value: count() }).from(authMembersTable()).where(where)
  return Number(rows[0]?.value ?? 0)
}

/** Memberships with their accounts, as the port hands them on. */
const selectPeople = async (
  db: PortableDb | Tx,
  where: SQL | undefined,
  page: { readonly limit: number; readonly offset: number }
) => {
  const members = authMembersTable()
  const users = authUsersTable()
  const rows = await db
    .select({
      id: members.id,
      userId: members.userId,
      name: users.name,
      email: users.email,
      role: members.role,
      joinedAt: members.createdAt,
    })
    .from(members)
    .innerJoin(users, eq(members.userId, users.id))
    .where(where)
    .orderBy(
      sql`CASE WHEN ${members.role} = 'owner' THEN 0 ELSE 1 END`,
      sql`lower(${users.name})`,
      asc(members.id)
    )
    .limit(page.limit)
    .offset(page.offset)
  // An account without an address (a phone account) shows none.
  return rows.map((row) => ({ ...row, email: readableAddress(row.email) ?? '' }))
}

/** Whether a person of `role` is the only owner the organisation has. */
const isLastOwner = async (tx: Tx, organizationId: string, role: string): Promise<boolean> =>
  role === 'owner' &&
  (await countPeople(tx, and(peopleOf(organizationId), eq(authMembersTable().role, 'owner')))) <= 1

/** Whether `ownerId` owns the organisation now; staff (`undefined`) were checked by the caller. */
const mayChange = async (
  tx: Tx,
  organizationId: string,
  ownerId: string | undefined
): Promise<boolean> =>
  ownerId === undefined ||
  (await countPeople(
    tx,
    and(membershipOf(organizationId, ownerId), eq(authMembersTable().role, 'owner'))
  )) === 1

/** Her sessions no longer name an organisation she is not in. */
const forgetChoice = async (tx: Tx, organizationId: string, userId: string): Promise<void> => {
  const sessions = authSessionsTable()
  await tx
    .update(sessions)
    .set({ activeOrganizationId: null })
    .where(and(eq(sessions.userId, userId), eq(sessions.activeOrganizationId, organizationId)))
}

/** Her API keys working in it end with her membership: joining again revives none. */
const endKeys = async (tx: Tx, organizationId: string, userId: string): Promise<void> => {
  const keys = authApiKeysTable()
  await tx
    .delete(keys)
    .where(and(eq(keys.referenceId, userId), eq(keys.organizationId, organizationId)))
}

/** So do her connections of a client to it: the consent, then the tokens it bought. */
const endConnectionsOf = async (tx: Tx, organizationId: string, userId: string): Promise<void> => {
  const consents = resolveDialectSchema(consentsPg, consentsSqlite)
  await tx
    .delete(consents)
    .where(and(eq(consents.userId, userId), eq(consents.referenceId, organizationId)))
  const refreshTokens = resolveDialectSchema(refreshTokensPg, refreshTokensSqlite)
  await tx
    .delete(refreshTokens)
    .where(and(eq(refreshTokens.userId, userId), eq(refreshTokens.referenceId, organizationId)))
  const accessTokens = resolveDialectSchema(accessTokensPg, accessTokensSqlite)
  await tx
    .delete(accessTokens)
    .where(and(eq(accessTokens.userId, userId), eq(accessTokens.referenceId, organizationId)))
}

/** End the membership `where` names, unless it is the last owner's. */
const endMembership = async (
  tx: Tx,
  organizationId: string,
  where: SQL | undefined
): Promise<MemberRefusal | GoneMember> => {
  const members = authMembersTable()
  const [found] = await tx
    .select({ id: members.id, userId: members.userId, role: members.role })
    .from(members)
    .where(where)
    .limit(1)
  if (found === undefined) return 'absent'
  if (await isLastOwner(tx, organizationId, found.role)) return 'last-owner'
  await tx.delete(members).where(eq(members.id, found.id))
  await forgetChoice(tx, organizationId, found.userId)
  await endKeys(tx, organizationId, found.userId)
  await endConnectionsOf(tx, organizationId, found.userId)
  return { userId: found.userId }
}

const ONE = { limit: 1, offset: 0 }

const members: MembersOverDatabase<typeof OrganizationMemberRepository> = {
  list: (db) => (organizationId, page, waitingAt) =>
    wrap(async () => {
      // The second count is part of the first one's statement: no read is added.
      const waiting =
        waitingAt === undefined
          ? sql<null>`NULL`
          : sql<number>`(${countWaitingAt(db, organizationId, waitingAt)})`
      const [counted] = await db
        .select({ total: count(), waiting })
        .from(authMembersTable())
        .where(peopleOf(organizationId))
      return {
        total: Number(counted?.total ?? 0),
        waitingInvitations: waitingAt === undefined ? undefined : Number(counted?.waiting ?? 0),
        members: await selectPeople(db, peopleOf(organizationId), page),
      }
    }),

  count: (db) => (organizationId) => wrap(() => countPeople(db, peopleOf(organizationId))),

  countBanned: (db) => (organizationId) =>
    wrap(async () => {
      const users = authUsersTable()
      const rows = await db
        .select({ value: count() })
        .from(authMembersTable())
        .innerJoin(users, eq(authMembersTable().userId, users.id))
        .where(and(peopleOf(organizationId), eq(users.banned, true)))
      return Number(rows[0]?.value ?? 0)
    }),

  among: (db, dialect) => (organizationId, userIds) =>
    wrap(async () => {
      const { userId } = authMembersTable()
      const rows = await db
        .select({ userId })
        .from(authMembersTable())
        .where(and(peopleOf(organizationId), dialect.sql.isInValueSet(userId, userIds)))
      return rows.map((row) => row.userId)
    }),

  holdsAddress: (db) => (organizationId, email) =>
    wrap(async () => {
      const users = authUsersTable()
      const found = await selectPeople(
        db,
        and(peopleOf(organizationId), sql`lower(${users.email}) = ${email.toLowerCase()}`),
        ONE
      )
      return found.length > 0
    }),

  changeRole:
    (db, dialect) =>
    ({ organizationId, memberId, ownerId }, role) =>
      withPromiseTransaction(
        db,
        async (tx) => {
          await holdOrganizationPeople(dialect, tx, organizationId)
          if (!(await mayChange(tx, organizationId, ownerId))) return 'absent' as const
          const [member] = await selectPeople(tx, membership(organizationId, memberId), ONE)
          if (member === undefined) return 'absent' as const
          if (member.role === role) return { member, previousRole: member.role }
          if (await isLastOwner(tx, organizationId, member.role)) return 'last-owner' as const
          await tx
            .update(authMembersTable())
            .set({ role })
            .where(membership(organizationId, memberId))
          return { member: { ...member, role }, previousRole: member.role }
        },
        toError
      ),

  remove:
    (db, dialect) =>
    ({ organizationId, memberId, ownerId }) =>
      withPromiseTransaction(
        db,
        async (tx) => {
          await holdOrganizationPeople(dialect, tx, organizationId)
          if (!(await mayChange(tx, organizationId, ownerId))) return 'absent' as const
          return endMembership(tx, organizationId, membership(organizationId, memberId))
        },
        toError
      ),

  leave: (db, dialect) => (organizationId, userId) =>
    withPromiseTransaction(
      db,
      async (tx) => {
        await holdOrganizationPeople(dialect, tx, organizationId)
        return endMembership(tx, organizationId, membershipOf(organizationId, userId))
      },
      toError
    ),

  soleOwnerships: (db) => (userId) => wrap(() => soleOwnershipsOf(db, userId)),

  settleJoining:
    (db, dialect) =>
    ({ organizationId, userId, invitationId, limit }) =>
      withPromiseTransaction(
        db,
        async (tx) => {
          await holdOrganizationPeople(dialect, tx, organizationId)
          if ((await countPeople(tx, peopleOf(organizationId))) <= limit) return 'kept' as const
          const invitations = resolveDialectSchema(invitationsPg, invitationsSqlite)
          await tx.delete(authMembersTable()).where(membershipOf(organizationId, userId))
          await forgetChoice(tx, organizationId, userId)
          await tx
            .update(invitations)
            .set({ status: 'pending' })
            .where(
              and(eq(invitations.id, invitationId), eq(invitations.organizationId, organizationId))
            )
          return 'full' as const
        },
        toError
      ),

  settleOpening:
    (db, dialect) =>
    ({ organizationId, userId, limit }) =>
      withPromiseTransaction(
        db,
        async (tx) => {
          await holdPersonOpenings(dialect, tx, userId)
          const memberships = authMembersTable()
          const hers = and(
            eq(memberships.userId, userId),
            ne(memberships.organizationId, SOVRIUM_ORGANIZATION_ID)
          )
          if ((await countPeople(tx, hers)) <= limit) return 'kept' as const
          const organizations = authOrganizationsTable()
          await tx.delete(memberships).where(peopleOf(organizationId))
          await tx
            .delete(organizations)
            .where(
              and(
                eq(organizations.id, organizationId),
                ne(organizations.id, SOVRIUM_ORGANIZATION_ID)
              )
            )
          return 'full' as const
        },
        toError
      ),
}

/** Drizzle implementation of {@link OrganizationMemberRepository}. */
export const OrganizationMemberRepositoryLive = layerOverDatabase(
  OrganizationMemberRepository,
  members
)
