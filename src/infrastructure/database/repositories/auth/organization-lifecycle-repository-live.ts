/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, eq, isNull, ne, notExists } from 'drizzle-orm'
import { Effect } from 'effect'
import {
  OrganizationLifecycleDatabaseError,
  OrganizationLifecycleRepository,
  type NamedOrganization,
  type OrganizationClosed,
  type OrganizationClosing,
  type OrganizationErased,
  type OrganizationErasing,
  type OrganizationStandingRecord,
  type StoredFileStanding,
} from '@/application/ports/repositories/auth/organization-lifecycle-repository'
import { appendAuditEntryOrFail } from '@/infrastructure/audit-log/drizzle-store'
import { streamedEntry } from '@/infrastructure/audit-log/streamed-entry'
import { SOVRIUM_ORGANIZATION_ID } from '@/infrastructure/auth/better-auth/org-team-seeder'
import {
  authMembersTable,
  authOrganizationsTable,
  authSessionsTable,
  fileStorageMetadataTable,
  organizationClosuresTable,
} from '@/infrastructure/database/drizzle/dialect-schema'
import {
  layerOverDatabase,
  type DatabaseService,
  type Dialect,
  type MembersOverDatabase,
} from '@/infrastructure/database/drizzle/layer'
import { endAccessTo } from '@/infrastructure/database/organizations/organization-access-end'
import { eraseOrganizationData } from '@/infrastructure/database/organizations/organization-erasure'
import { storesOutOfReachOf } from '@/infrastructure/database/organizations/organization-file-stores'
import { holdOrganizationPeople } from '@/infrastructure/database/organizations/organization-people-lock'
import { endOpenSignings } from '@/infrastructure/database/organizations/organization-signings-end'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import type { PortableDb, PortableTx } from '@/infrastructure/database/drizzle/db'

type Tx = Readonly<PortableTx>

const toError = (cause: unknown) => new OrganizationLifecycleDatabaseError({ cause })
const wrap = makeDbWrap(toError)

/** One organisation of a customer, whether it is closed or not. */
const organizationRow = async (db: PortableDb | Tx, organizationId: string) => {
  const organizations = authOrganizationsTable()
  const [row] = await db
    .select({
      id: organizations.id,
      name: organizations.name,
      openedAt: organizations.createdAt,
      erasingSince: organizations.erasingSince,
    })
    .from(organizations)
    .where(and(eq(organizations.id, organizationId), ne(organizations.id, SOVRIUM_ORGANIZATION_ID)))
    .limit(1)
  return row
}

const closureOf = async (db: PortableDb | Tx, organizationId: string) => {
  const closures = organizationClosuresTable()
  const [row] = await db
    .select({ closedAt: closures.closedAt, erasedAt: closures.erasedAt })
    .from(closures)
    .where(eq(closures.organizationId, organizationId))
    .limit(1)
  return row
}

/** Where one organisation of a customer stands, or `undefined` when no customer has it. */
export const findOrganizationStanding = async (
  db: PortableDb,
  organizationId: string
): Promise<OrganizationStandingRecord | undefined> => {
  const closure = await closureOf(db, organizationId)
  if (closure !== undefined && closure.erasedAt !== null) {
    return { id: organizationId, name: undefined, status: 'erased', erasing: false }
  }
  const row = await organizationRow(db, organizationId)
  if (row === undefined) return undefined
  return {
    ...{ id: row.id, name: row.name },
    status: closure === undefined ? 'open' : 'closed',
    erasing: row.erasingSince !== null,
  }
}

/** Whether the organisation `named` is closed. */
const isClosed = async (db: PortableDb, named: NamedOrganization): Promise<boolean> =>
  (await closureOf(db, named.organizationId)) !== undefined

/** Where the file at `key` stands: its own row, and the closing of the organisation it names. */
const standingOfFile = async (db: PortableDb, key: string): Promise<StoredFileStanding> => {
  const closures = organizationClosuresTable()
  const files = fileStorageMetadataTable()
  const [row] = await db
    .select({ closed: closures.organizationId })
    .from(files)
    .leftJoin(closures, eq(closures.organizationId, files.organizationId))
    .where(eq(files.key, key))
    .limit(1)
  if (row === undefined) return 'unrecorded'
  return row.closed === null ? 'recorded' : 'closed'
}

/** The people of it, each with her role. */
const peopleOf = async (tx: Tx, organizationId: string) => {
  const members = authMembersTable()
  return tx
    .select({ userId: members.userId, role: members.role })
    .from(members)
    .where(eq(members.organizationId, organizationId))
}

/** Point her sessions at it, unless she belongs to another one still open. */
const workInFirst = async (
  db: PortableDb,
  userId: string,
  organizationId: string
): Promise<void> => {
  const sessions = authSessionsTable()
  const members = authMembersTable()
  const closures = organizationClosuresTable()
  const another = db
    .select({ id: members.id })
    .from(members)
    .leftJoin(closures, eq(closures.organizationId, members.organizationId))
    .where(
      and(
        eq(members.userId, userId),
        ne(members.organizationId, organizationId),
        ne(members.organizationId, SOVRIUM_ORGANIZATION_ID),
        isNull(closures.organizationId)
      )
    )
  await db
    .update(sessions)
    .set({ activeOrganizationId: organizationId })
    .where(and(eq(sessions.userId, userId), notExists(another)))
}

const close = async (
  tx: Tx,
  dialect: Dialect,
  closing: OrganizationClosing
): Promise<'absent' | OrganizationClosed> => {
  const { organizationId, ownerId, at, line } = closing
  await holdOrganizationPeople(dialect, tx, organizationId)
  const people = await peopleOf(tx, organizationId)
  if (
    ownerId !== undefined &&
    !people.some(({ userId, role }) => userId === ownerId && role === 'owner')
  ) {
    return 'absent'
  }
  const already = await closureOf(tx, organizationId)
  if (already !== undefined) {
    return { closedAt: already.closedAt, first: false, people: [], signings: [] }
  }
  const organization = await organizationRow(tx, organizationId)
  if (organization === undefined) return 'absent'
  await tx
    .insert(organizationClosuresTable())
    .values({ organizationId, closedAt: at, openedAt: organization.openedAt })
  await endAccessTo(tx, organizationId)
  const signings = await endOpenSignings(tx, dialect, closing)
  await appendAuditEntryOrFail({ tx, dialect }, line)
  return { closedAt: at, first: true, people: people.map(({ userId }) => userId), signings }
}

const erase = async (
  database: DatabaseService,
  { organizationId, app, at, line }: OrganizationErasing
): Promise<OrganizationErased> => {
  const standing = await findOrganizationStanding(database.client, organizationId)
  if (standing === undefined) return { kind: 'absent' }
  if (standing.status === 'open') return { kind: 'open' }
  if (standing.status === 'erased') return { kind: 'erased', first: false }
  return eraseOrganizationData(database, app, { organizationId, at, line })
}

const members: MembersOverDatabase<typeof OrganizationLifecycleRepository> = {
  find: (db) => (organizationId) => wrap(() => findOrganizationStanding(db, organizationId)),
  isClosed: (db) => (named) => wrap(() => isClosed(db, named)),
  standingOfFile: (db) => (key) => wrap(() => standingOfFile(db, key)),
  workInFirst: (db) => (userId, organizationId) =>
    wrap(() => workInFirst(db, userId, organizationId)),
  close: (db, dialect) => (closing) =>
    withPromiseTransaction(db, (tx) => close(tx, dialect, closing), toError).pipe(
      Effect.tap((closed) =>
        closed !== 'absent' && closed.first ? streamedEntry(closing.line) : Effect.void
      )
    ),
  storesOutOfReach: (client, dialect) => (organizationId) =>
    wrap(() => storesOutOfReachOf({ client, dialect }, organizationId)),
  erase: (client, dialect) => (erasing) =>
    wrap(() => erase({ client, dialect }, erasing)).pipe(
      Effect.tap((erased) =>
        erased.kind === 'erased' && erased.first ? streamedEntry(erasing.line) : Effect.void
      )
    ),
}

/** Drizzle implementation of {@link OrganizationLifecycleRepository}. */
export const OrganizationLifecycleRepositoryLive = layerOverDatabase(
  OrganizationLifecycleRepository,
  members
)
