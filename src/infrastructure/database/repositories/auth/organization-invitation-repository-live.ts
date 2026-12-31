/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, asc, count, eq, gt, min, ne } from 'drizzle-orm'
import {
  OrganizationInvitationDatabaseError,
  OrganizationInvitationRepository,
} from '@/application/ports/repositories/auth/organization-invitation-repository'
import { SOVRIUM_ORGANIZATION_ID } from '@/infrastructure/auth/better-auth/org-team-seeder'
import { invitations as invitationsPg } from '@/infrastructure/auth/better-auth/schema'
import {
  authOrganizationsTable,
  authUsersTable,
  organizationClosuresTable,
  resolveDialectSchema,
} from '@/infrastructure/database/drizzle/dialect-schema'
import {
  layerOverDatabase,
  type MembersOverDatabase,
} from '@/infrastructure/database/drizzle/layer'
import { invitations as invitationsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/auth-tables'
import { holdOrganizationPeople } from '@/infrastructure/database/organizations/organization-people-lock'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import type { PortableDb, PortableTx } from '@/infrastructure/database/drizzle/db'

const toError = (cause: unknown) => new OrganizationInvitationDatabaseError({ cause })
const wrap = makeDbWrap(toError)

const invitationsTable = () => resolveDialectSchema(invitationsPg, invitationsSqlite)

/** The invitations to customer organisations still waiting at `now`. */
const waitingAt = (now: Date) => {
  const invitations = invitationsTable()
  return and(
    ne(invitations.organizationId, SOVRIUM_ORGANIZATION_ID),
    eq(invitations.status, 'pending'),
    gt(invitations.expiresAt, now)
  )
}

/** What every reading of an invitation answers. */
const recordColumns = () => {
  const invitations = invitationsTable()
  return {
    id: invitations.id,
    organizationId: invitations.organizationId,
    organizationName: authOrganizationsTable().name,
    email: invitations.email,
    role: invitations.role,
    expiresAt: invitations.expiresAt,
  }
}

/** The rows that carry a date: {@link waitingAt} leaves out every other one. */
const dated = <Row extends { readonly expiresAt: Date | null }>(rows: readonly Row[]) =>
  rows.flatMap(({ expiresAt, ...row }) => (expiresAt === null ? [] : [{ ...row, expiresAt }]))

/** How many invitations to one organisation still wait at `now`: a statement, or part of another. */
export const countWaitingAt = (
  db: PortableDb | Readonly<PortableTx>,
  organizationId: string,
  now: Date
) =>
  db
    .select({ value: count() })
    .from(invitationsTable())
    .where(and(eq(invitationsTable().organizationId, organizationId), waitingAt(now)))

/** Those of one organisation still waiting at `now`, soonest to run out first. */
const selectWaiting = async (
  db: PortableDb,
  now: Date,
  organizationId: string,
  page: { readonly limit: number; readonly offset: number }
) => {
  const invitations = invitationsTable()
  const organizations = authOrganizationsTable()
  return dated(
    await db
      .select(recordColumns())
      .from(invitations)
      .innerJoin(organizations, eq(invitations.organizationId, organizations.id))
      .where(and(eq(invitations.organizationId, organizationId), waitingAt(now)))
      .orderBy(asc(invitations.expiresAt), asc(invitations.id))
      .limit(page.limit)
      .offset(page.offset)
  )
}

/** One still waiting at `now`, with who sent it. */
const selectOpened = async (db: PortableDb, id: string, now: Date) => {
  const invitations = invitationsTable()
  const organizations = authOrganizationsTable()
  const users = authUsersTable()
  const rows = await db
    .select({ ...recordColumns(), inviterName: users.name, inviterEmail: users.email })
    .from(invitations)
    .innerJoin(organizations, eq(invitations.organizationId, organizations.id))
    .innerJoin(users, eq(invitations.inviterId, users.id))
    .where(and(eq(invitations.id, id), waitingAt(now)))
    .limit(1)
  return dated(rows).map(({ inviterName, inviterEmail, ...row }) => ({
    ...row,
    inviter: { name: inviterName, email: inviterEmail },
  }))[0]
}

const members: MembersOverDatabase<typeof OrganizationInvitationRepository> = {
  listWaiting: (db) => (organizationId, now, page) =>
    wrap(async () => {
      const total = Number((await countWaitingAt(db, organizationId, now))[0]?.value ?? 0)
      if (total === 0) return { invitations: [], total }
      const { limit = total, offset } = page
      return {
        invitations: await selectWaiting(db, now, organizationId, { limit, offset }),
        total,
      }
    }),

  summariseWaiting: (db) => (organizationId, now) =>
    wrap(async () => {
      const invitations = invitationsTable()
      const rows = await db
        .select({ count: count(), oldest: min(invitations.createdAt) })
        .from(invitations)
        .where(and(eq(invitations.organizationId, organizationId), waitingAt(now)))
      return { count: Number(rows[0]?.count ?? 0), oldest: rows[0]?.oldest ?? undefined }
    }),

  findWaiting: (db) => (id, now) => wrap(() => selectOpened(db, id, now)),

  invite: (db, dialect) => (invitation) =>
    withPromiseTransaction(
      db,
      async (tx) => {
        const { organizationId, email } = invitation
        await holdOrganizationPeople(dialect, tx, organizationId)
        // Read after the lock a closing holds too: one that ended first is seen here.
        const closures = organizationClosuresTable()
        const closed = await tx
          .select({ id: closures.organizationId })
          .from(closures)
          .where(eq(closures.organizationId, organizationId))
          .limit(1)
        if (closed.length > 0) return undefined
        const invitations = invitationsTable()
        await tx
          .update(invitations)
          .set({ status: 'canceled' })
          .where(
            and(
              eq(invitations.organizationId, organizationId),
              eq(invitations.email, email),
              eq(invitations.status, 'pending')
            )
          )
        const id = crypto.randomUUID()
        await tx.insert(invitations).values({ ...invitation, id, status: 'pending' })
        return id
      },
      toError
    ),
}

/** Drizzle implementation of {@link OrganizationInvitationRepository}. */
export const OrganizationInvitationRepositoryLive = layerOverDatabase(
  OrganizationInvitationRepository,
  members
)
