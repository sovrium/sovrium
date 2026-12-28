/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, desc, eq } from 'drizzle-orm'
import {
  OrganizationApiKeyDatabaseError,
  OrganizationApiKeyRepository,
} from '@/application/ports/repositories/auth/organization-api-key-repository'
import { readableAddress } from '@/domain/models/app/auth/anonymous-sign-in-service'
import {
  authApiKeysTable,
  authMembersTable,
  authUsersTable,
} from '@/infrastructure/database/drizzle/dialect-schema'
import {
  layerOverDatabase,
  type MembersOverDatabase,
} from '@/infrastructure/database/drizzle/layer'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'

const wrap = makeDbWrap((cause: unknown) => new OrganizationApiKeyDatabaseError({ cause }))

const members: MembersOverDatabase<typeof OrganizationApiKeyRepository> = {
  list: (db) => (organizationId, holderId) =>
    wrap(async () => {
      const keys = authApiKeysTable()
      const people = authMembersTable()
      const users = authUsersTable()
      const rows = await db
        .select({
          id: keys.id,
          name: keys.name,
          holder: users.email,
          holderName: users.name,
          scope: keys.scope,
          createdAt: keys.createdAt,
          lastUsedAt: keys.lastRequest,
        })
        .from(keys)
        .innerJoin(
          people,
          and(eq(people.userId, keys.referenceId), eq(people.organizationId, keys.organizationId))
        )
        .innerJoin(users, eq(users.id, keys.referenceId))
        .where(
          and(
            eq(keys.organizationId, organizationId),
            ...(holderId === undefined ? [] : [eq(keys.referenceId, holderId)])
          )
        )
        .orderBy(desc(keys.createdAt), desc(keys.id))
      return rows.map((row) => ({ ...row, holder: readableAddress(row.holder) ?? '' }))
    }),

  revoke: (db) => (organizationId, keyId) =>
    wrap(async () => {
      const keys = authApiKeysTable()
      const revoked = await db
        .delete(keys)
        .where(and(eq(keys.id, keyId), eq(keys.organizationId, organizationId)))
        .returning({ id: keys.id })
      return revoked.length > 0
    }),
}

/** Drizzle implementation of {@link OrganizationApiKeyRepository}. */
export const OrganizationApiKeyRepositoryLive = layerOverDatabase(
  OrganizationApiKeyRepository,
  members
)
