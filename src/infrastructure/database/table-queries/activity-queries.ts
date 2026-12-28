/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, eq, notInArray, sql } from 'drizzle-orm'
import { Effect } from 'effect'
import {
  ActivityDatabaseError,
  ActivityNotFoundError,
  type ActivityLogWithUser,
} from '@/application/ports/repositories/analytics/activity-repository'
import { readableAddress } from '@/domain/models/app/auth/anonymous-sign-in-service'
import {
  authUsersTable,
  resolveDialectSchema,
} from '@/infrastructure/database/drizzle/dialect-schema'
import {
  activityLogs as activityLogsPg,
  SHARE_ACTIONS,
} from '@/infrastructure/database/drizzle/schema/activity-log'
import { activityLogs as activityLogsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/activity-log'
import { ownedAcrossTables } from './statement/owned-rows'
import type { TenantDatabase } from './statement/tenant-relation'

/**
 * The audit table for the active dialect — `system.activity_logs` on Postgres,
 * the flat `system_activity_logs` on SQLite. Mirrors the resolution the sibling
 * `ActivityLogRepositoryLive` already performs; without it this read emits a
 * schema-qualified name SQLite has no table for.
 */
const activityLogs = resolveDialectSchema(activityLogsPg, activityLogsSqlite)

/** A record's share entries are no change of it: no activity read names them. */
const notAShareEntry = notInArray(sql`${activityLogs.action}`, [...SHARE_ACTIONS])

/** The entry `activityId`, when the reader's organisation has it. */
const entryWithinReach = (dialect: TenantDatabase['dialect'], activityId: string) =>
  and(
    eq(activityLogs.id, activityId),
    notAShareEntry,
    ownedAcrossTables(dialect, {
      organization: activityLogs.organizationId,
      table: activityLogs.tableName,
    })
  )

/**
 * Get activity log by ID with user metadata
 *
 * Fetches activity log details with a JOIN to the users table to include
 * user information (name, email).
 *
 * @param activityId - Activity log ID (UUID string)
 * @returns Effect program that resolves to activity with user metadata or fails with error
 */
export const getActivityById = (
  { client: db, dialect }: TenantDatabase,
  activityId: string
): Effect.Effect<ActivityLogWithUser, ActivityNotFoundError | ActivityDatabaseError> =>
  Effect.gen(function* () {
    // The dialect-correct users table, resolved per call (`auth.user` or `auth_user`).
    const users = authUsersTable()

    const result = yield* Effect.tryPromise({
      try: () =>
        db
          .select({
            id: activityLogs.id,
            userId: activityLogs.userId,
            action: activityLogs.action,
            tableName: activityLogs.tableName,
            recordId: activityLogs.recordId,
            changes: activityLogs.changes,
            createdAt: activityLogs.createdAt,
            userName: users.name,
            userEmail: users.email,
            userIdJoined: users.id,
          })
          .from(activityLogs)
          .leftJoin(users, eq(activityLogs.userId, users.id))
          .where(entryWithinReach(dialect, activityId))
          .limit(1),
      catch: (error) => new ActivityDatabaseError(error),
    })

    if (result.length === 0 || !result[0]) {
      return yield* Effect.fail(new ActivityNotFoundError(activityId))
    }

    const row = result[0]

    // Changes is already JSONB (parsed by Drizzle), cast to expected type
    const changes = (row.changes as Record<string, unknown> | null) ?? null

    const activity: ActivityLogWithUser = {
      id: row.id,
      userId: row.userId ?? '',
      action: row.action,
      tableName: row.tableName,
      recordId: row.recordId,
      changes,
      createdAt: row.createdAt,
      user: {
        id: row.userIdJoined ?? '',
        name: row.userName ?? '',
        email: readableAddress(row.userEmail) ?? '',
      },
    }

    return activity
  })
