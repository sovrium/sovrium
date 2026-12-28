/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  and,
  asc,
  count,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  lte,
  ne,
  not,
  sql,
} from 'drizzle-orm'
import { Effect } from 'effect'
import {
  OrganizationDatabaseError,
  OrganizationRepository,
  type OrganizationStatus,
  type StaffOrganizationQuery,
} from '@/application/ports/repositories/auth/organization-repository'
import { readableAddress } from '@/domain/models/app/auth/anonymous-sign-in-service'
import { SOVRIUM_ORGANIZATION_ID } from '@/infrastructure/auth/better-auth/org-team-seeder'
import {
  authMembersTable,
  authOrganizationsTable,
  authSessionsTable,
  authUsersTable,
  organizationClosuresTable,
} from '@/infrastructure/database/drizzle/dialect-schema'
import {
  layerOverDatabase,
  type MembersOverDatabase,
} from '@/infrastructure/database/drizzle/layer'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { searchAnyColumn } from '@/infrastructure/database/sql/dialect-sql-helpers'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { SQL } from 'drizzle-orm'

const toError = (cause: unknown) => new OrganizationDatabaseError({ cause })
const wrap = makeDbWrap(toError)

/** By name whatever its case, then by id so two of one name keep their order. */
const byName = () => {
  const organizations = authOrganizationsTable()
  return [sql`lower(${organizations.name})`, asc(organizations.id)] as const
}

/** Every organisation of a customer: the one holding the app's groups is none. */
const ofCustomers = () => ne(authOrganizationsTable().id, SOVRIUM_ORGANIZATION_ID)

/** Closed, erased or not. */
const isClosed = () => {
  const closures = organizationClosuresTable()
  return sql`EXISTS (SELECT 1 FROM ${closures} WHERE ${closures.organizationId} = ${authOrganizationsTable().id})`
}

/** Not closed: a closed organisation admits nobody, whoever belongs to it. */
const stillOpen = () => not(isClosed())

/**
 * A person's memberships of the organisations still open, or of those closed,
 * narrowed to one organisation when `organizationId` is given.
 */
const selectMemberships = (
  db: PortableDb,
  userId: string,
  organizationId?: string,
  standsAs: () => SQL = stillOpen
) => {
  const members = authMembersTable()
  const organizations = authOrganizationsTable()
  return db
    .select({ id: organizations.id, name: organizations.name, role: members.role })
    .from(members)
    .innerJoin(organizations, eq(members.organizationId, organizations.id))
    .where(
      and(
        eq(members.userId, userId),
        ofCustomers(),
        standsAs(),
        ...(organizationId === undefined ? [] : [eq(members.organizationId, organizationId)])
      )
    )
    .orderBy(...byName())
}

/** The people of the organisations of one page: how many in each, and who owns it. */
const peopleOf = async (db: PortableDb, ids: readonly string[]) => {
  const members = authMembersTable()
  const users = authUsersTable()
  const counts = await db
    .select({ id: members.organizationId, value: count() })
    .from(members)
    .where(inArray(members.organizationId, [...ids]))
    .groupBy(members.organizationId)
  const owners = await db
    .select({ id: members.organizationId, email: users.email })
    .from(members)
    .innerJoin(users, eq(members.userId, users.id))
    .where(and(inArray(members.organizationId, [...ids]), eq(members.role, 'owner')))
    .orderBy(asc(users.email))
  return {
    counts: new Map(counts.map((row) => [row.id, Number(row.value)])),
    owners: Map.groupBy(owners, ({ id }) => id),
  }
}

/** Whether `query` asks for those erased: they have no name to search, and one state. */
const asksForErased = ({ status, search }: StaffOrganizationQuery): boolean =>
  (search === undefined || search === '') && (status === undefined || status === 'erased')

/** Those still holding something, open or closed, that `query` asks for. */
const standing = (db: PortableDb, query: StaffOrganizationQuery) => {
  const { status, only, closedBy, search } = query
  const organizations = authOrganizationsTable()
  const closures = organizationClosuresTable()
  return db
    .select({
      id: organizations.id,
      name: sql<string | null>`${organizations.name}`.as('name'),
      createdAt: organizations.createdAt,
      closedAt: closures.closedAt,
      erased: sql<number>`0`.as('erased'),
    })
    .from(organizations)
    .leftJoin(closures, eq(closures.organizationId, organizations.id))
    .where(
      and(
        ofCustomers(),
        ...(only === undefined ? [] : [eq(organizations.id, only)]),
        ...(status === 'open' ? [isNull(closures.closedAt)] : []),
        ...(status === 'closed' ? [isNotNull(closures.closedAt)] : []),
        ...(status === 'erased' ? [sql`1 = 0`] : []),
        ...(closedBy === undefined ? [] : [lte(closures.closedAt, closedBy)]),
        ...searchAnyColumn(search, organizations.name)
      )
    )
}

/** Those erased that `query` asks for, of which only the closing state is left. */
const erasedOnes = (db: PortableDb, query: StaffOrganizationQuery) => {
  const { only, closedBy } = query
  const closures = organizationClosuresTable()
  return db
    .select({
      id: closures.organizationId,
      name: sql<string | null>`NULL`.as('name'),
      createdAt: sql<Date>`coalesce(${closures.openedAt}, ${closures.closedAt})`.as('created_at'),
      closedAt: closures.closedAt,
      erased: sql<number>`1`.as('erased'),
    })
    .from(closures)
    .where(
      and(
        isNotNull(closures.erasedAt),
        ...(asksForErased(query) ? [] : [sql`1 = 0`]),
        ...(only === undefined ? [] : [eq(closures.organizationId, only)]),
        ...(closedBy === undefined ? [] : [lte(closures.closedAt, closedBy)])
      )
    )
}

/** Every one `query` asks for, whatever is left of it, as one relation to count and to order. */
const askedFor = (db: PortableDb, query: StaffOrganizationQuery) =>
  standing(db, query).unionAll(erasedOnes(db, query)).as('asked')

/**
 * The order of the list. By name, those erased follow the others in either
 * direction, the last closed first; by the date of closing, those still open
 * do. Said outright, since the two databases place a missing value differently.
 */
const inOrder = (
  asked: ReturnType<typeof askedFor>,
  { sort = 'nameLabel', order = 'asc' }: StaffOrganizationQuery
) => {
  const directed = order === 'desc' ? desc : asc
  const byId = asc(asked.id)
  if (sort === 'createdAt') return [directed(asked.createdAt), byId]
  if (sort === 'closedAt') {
    return [asc(sql`(${asked.closedAt} IS NULL)`), directed(asked.closedAt), byId]
  }
  return [
    asc(asked.erased),
    directed(sql`lower(${asked.name})`),
    desc(sql`CASE WHEN ${asked.erased} = 1 THEN ${asked.closedAt} END`),
    byId,
  ]
}

const statusOf = (erased: boolean, closedAt: Date | null): OrganizationStatus => {
  if (erased) return 'erased'
  return closedAt === null ? 'open' : 'closed'
}

const listForStaff = async (db: PortableDb, query: StaffOrganizationQuery) => {
  const asked = askedFor(db, query)
  const totals = await db.select({ value: count() }).from(asked)
  const page = await db
    .select()
    .from(asked)
    .orderBy(...inOrder(asked, query))
    .limit(query.limit)
    .offset(query.offset)
  // Those erased have nobody left.
  const ids = page.flatMap(({ id, erased }) => (Number(erased) === 1 ? [] : [id]))
  const people = ids.length === 0 ? undefined : await peopleOf(db, ids)
  return {
    organizations: page.map(({ erased, ...organization }) => {
      const owners = people?.owners.get(organization.id) ?? []
      return {
        ...organization,
        status: statusOf(Number(erased) === 1, organization.closedAt),
        memberCount: people?.counts.get(organization.id) ?? 0,
        // An owner without an address (a phone account) is counted, not listed.
        owners: owners.flatMap(({ email }) => readableAddress(email) ?? []),
        ownerCount: owners.length,
      }
    }),
    total: Number(totals[0]?.value ?? 0),
  }
}

/** The most ids one statement binds: far past any page, so only a whole export takes a second. */
const IDS_PER_STATEMENT = 10_000

const chunksOf = (ids: readonly string[], size: number): readonly (readonly string[])[] =>
  Array.from({ length: Math.ceil(ids.length / size) }, (_, index) =>
    ids.slice(index * size, (index + 1) * size)
  )

const members: MembersOverDatabase<typeof OrganizationRepository> = {
  listMemberships: (db) => (userId) => wrap(() => selectMemberships(db, userId)),

  findMembership: (db) => (userId, organizationId) =>
    wrap(async () => (await selectMemberships(db, userId, organizationId).limit(1))[0]),

  findClosedMembership: (db) => (userId, organizationId) =>
    wrap(async () => (await selectMemberships(db, userId, organizationId, isClosed).limit(1))[0]),

  findChosenBy: (db) => (sessionId) =>
    wrap(async () => {
      const sessions = authSessionsTable()
      const [found] = await db
        .select({ organizationId: sessions.activeOrganizationId })
        .from(sessions)
        .where(eq(sessions.id, sessionId))
        .limit(1)
      return found?.organizationId
    }),

  exists: (db) => (organizationId) =>
    wrap(async () => {
      const organizations = authOrganizationsTable()
      const found = await db
        .select({ id: organizations.id })
        .from(organizations)
        .where(and(eq(organizations.id, organizationId), ofCustomers(), stillOpen()))
        .limit(1)
      return found.length > 0
    }),

  listOpenIds: (db) =>
    wrap(async () => {
      const organizations = authOrganizationsTable()
      const open = await db
        .select({ id: organizations.id })
        .from(organizations)
        .where(and(ofCustomers(), stillOpen()))
        .orderBy(organizations.id)
      return open.map(({ id }) => id)
    }),

  listForStaff: (db) => (query) => wrap(() => listForStaff(db, query)),

  namesOf: (db) => (ids) =>
    Effect.forEach(chunksOf([...new Set(ids)], IDS_PER_STATEMENT), (some) =>
      wrap(async () => {
        const organizations = authOrganizationsTable()
        return db
          .select({ id: organizations.id, name: organizations.name })
          .from(organizations)
          .where(and(ofCustomers(), inArray(organizations.id, [...some])))
      })
    ).pipe(Effect.map((named) => new Map(named.flat().map(({ id, name }) => [id, name] as const)))),

  listErasedIds: (db) =>
    wrap(async () => {
      const closures = organizationClosuresTable()
      const erased = await db
        .select({ id: closures.organizationId })
        .from(closures)
        .where(isNotNull(closures.erasedAt))
        .orderBy(asc(closures.organizationId))
      return erased.map(({ id }) => id)
    }),

  rememberChoice: (db) => (userId, organizationId) =>
    wrap(async () => {
      const users = authUsersTable()
      await db.update(users).set({ lastOrganizationId: organizationId }).where(eq(users.id, userId))
    }),

  remove: (db) => (organizationId) =>
    withPromiseTransaction(
      db,
      async (tx) => {
        const memberships = authMembersTable()
        const organizations = authOrganizationsTable()
        await tx
          .delete(memberships)
          .where(
            and(
              eq(memberships.organizationId, organizationId),
              ne(memberships.organizationId, SOVRIUM_ORGANIZATION_ID)
            )
          )
        await tx
          .delete(organizations)
          .where(and(eq(organizations.id, organizationId), ofCustomers()))
      },
      toError
    ),
}

/** Drizzle implementation of {@link OrganizationRepository}. */
export const OrganizationRepositoryLive = layerOverDatabase(OrganizationRepository, members)
