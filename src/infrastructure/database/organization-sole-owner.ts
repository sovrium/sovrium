/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, asc, eq, ne, sql } from 'drizzle-orm'
import {
  servesOrganizations,
  type OrganizationsAppLike,
} from '@/domain/models/app/auth/organizations-service'
import { SOVRIUM_ORGANIZATION_ID } from '@/infrastructure/auth/better-auth/org-team-seeder'
import {
  authMembersTable,
  authOrganizationsTable,
  organizationClosuresTable,
} from './drizzle/dialect-schema'
import { holdOrganizationPeople } from './organizations/organization-people-lock'
import type { TransactionOn } from './drizzle/layer'
import type { OwnedOrganization } from '@/application/ports/repositories/auth/organization-member-repository'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/** The open organisations `userId` alone owns, by name. */
export const soleOwnershipsOf = async (
  runner: Readonly<Pick<PortableDb, 'select'>>,
  userId: string
): Promise<readonly OwnedOrganization[]> => {
  const members = authMembersTable()
  const organizations = authOrganizationsTable()
  const closures = organizationClosuresTable()
  return runner
    .select({ id: organizations.id, name: organizations.name })
    .from(members)
    .innerJoin(organizations, eq(members.organizationId, organizations.id))
    .where(
      and(
        eq(members.userId, userId),
        eq(members.role, 'owner'),
        ne(organizations.id, SOVRIUM_ORGANIZATION_ID),
        sql`NOT EXISTS (SELECT 1 FROM ${closures} WHERE ${closures.organizationId} = ${organizations.id})`,
        sql`(SELECT COUNT(*) FROM ${members} AS other WHERE other.organization_id = ${organizations.id} AND other.role = 'owner') = 1`
      )
    )
    .orderBy(sql`lower(${organizations.name})`, asc(organizations.id))
}

/**
 * The organisations an account would leave without an owner, by name, their
 * people held until the transaction ends: an owner demoted or leaving at the
 * same moment waits, or is counted here. The organisations she owns with
 * somebody else are held too, or that other owner could go meanwhile. None, and
 * no statement, in an app serving no organisations.
 */
export const holdSoleOwnerships = async (
  { tx, dialect }: TransactionOn,
  userId: string,
  app: OrganizationsAppLike
): Promise<readonly OwnedOrganization[]> => {
  if (!servesOrganizations(app)) return []
  const members = authMembersTable()
  const owned = await tx
    .select({ id: members.organizationId })
    .from(members)
    .where(
      and(
        eq(members.userId, userId),
        eq(members.role, 'owner'),
        ne(members.organizationId, SOVRIUM_ORGANIZATION_ID)
      )
    )
    .orderBy(asc(members.organizationId))
  for (const { id } of owned) await holdOrganizationPeople(dialect, tx, id)
  return soleOwnershipsOf(tx, userId)
}
