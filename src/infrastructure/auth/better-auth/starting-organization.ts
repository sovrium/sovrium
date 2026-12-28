/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, asc, eq, ne, sql } from 'drizzle-orm'
import { servesOrganizations } from '@/domain/models/app/auth/organizations-service'
import {
  authMembersTable,
  authUsersTable,
  organizationClosuresTable,
} from '@/infrastructure/database/drizzle/dialect-schema'
import { SOVRIUM_ORGANIZATION_ID } from './org-team-seeder'
import type { StartingOrganization } from './session-database-hooks'
import type { Auth } from '@/domain/models/app/auth'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * Where a new session starts working in an app serving customer organisations:
 * the one its account chose last, else the first one it joined, or none for a
 * person who belongs to none. Only one she belongs to now and that is open: a
 * choice outlives neither her membership nor the organisation. Never the
 * organisation holding the app's groups, which is nobody's customer.
 *
 * `undefined` for any other app, whose sessions keep naming its one
 * organisation without a read.
 */
export const startingOrganizationOver = (
  authConfig: Auth | undefined,
  db: PortableDb
): StartingOrganization | undefined => {
  if (authConfig === undefined || !servesOrganizations({ auth: authConfig })) return undefined
  return async (userId) => {
    const members = authMembersTable()
    const users = authUsersTable()
    const closures = organizationClosuresTable()
    const [first] = await db
      .select({ organizationId: members.organizationId })
      .from(members)
      .innerJoin(users, eq(users.id, members.userId))
      .where(
        and(
          eq(members.userId, userId),
          ne(members.organizationId, SOVRIUM_ORGANIZATION_ID),
          sql`NOT EXISTS (SELECT 1 FROM ${closures} WHERE ${closures.organizationId} = ${members.organizationId})`
        )
      )
      .orderBy(
        sql`CASE WHEN ${users.lastOrganizationId} = ${members.organizationId} THEN 0 ELSE 1 END`,
        asc(members.createdAt),
        asc(members.id)
      )
      .limit(1)
    return first?.organizationId ?? null
  }
}
