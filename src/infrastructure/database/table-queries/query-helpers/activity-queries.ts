/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eq, and, asc, desc, gte, isNotNull, notInArray, sql, type SQL } from 'drizzle-orm'
import { Effect } from 'effect'
import { activityLogRetentionCutoff } from '@/domain/models/app/admin/activity-log-retention'
import { DatabaseError } from '@/infrastructure/database'
import {
  authUsersTable,
  resolveDialectSchema,
} from '@/infrastructure/database/drizzle/dialect-schema'
import {
  activityLogs as activityLogsPg,
  SHARE_ACTIONS,
} from '@/infrastructure/database/drizzle/schema/activity-log'
import { activityLogs as activityLogsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/activity-log'
import { resolveOperatorTimezone } from '@/infrastructure/process/operator-timezone'
import { ownedBesideRecord, ownedWritableWithinReach } from '../statement/owned-rows'
import {
  belongsToTenantTable,
  type TenantDialect,
  type UnboundedMember,
} from '../statement/tenant-relation'
import { paginate } from './pagination-bounds'
import { extractUserFromRow } from './user-join-helpers'
import type {
  ActivityHistoryEntry,
  ActivityRepository,
} from '@/application/ports/repositories/analytics/activity-repository'
import type { Session } from '@/infrastructure/auth/better-auth/schema'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { Dialect } from '@/infrastructure/database/drizzle/layer'

const activityLogs = resolveDialectSchema(activityLogsPg, activityLogsSqlite)

/**
 * Build where condition for activity log queries (with 1-year retention policy).
 *
 * The cutoff comes from the shared `activityLogRetentionCutoff` rather than being
 * recomputed here. This filter is not the retention policy — a filter hiding
 * expired rows while nothing deletes them retains the data forever behind a
 * query that claims otherwise. `purgeExpiredActivityLogs` removes them, so the
 * two must agree on one boundary: a filter that ran ahead of the sweep
 * would recreate the same gap, and a sweep that ran ahead of the filter would
 * silently shorten visible history.
 */
function buildActivityWhereCondition(
  dialect: TenantDialect,
  tableName: string,
  recordId: string,
  read: { readonly named?: boolean; readonly includesShares?: boolean } = {}
) {
  const { named = false, includesShares = false } = read
  const oneYearAgo = activityLogRetentionCutoff(new Date(), resolveOperatorTimezone(process.env))
  return and(
    eq(activityLogs.tableName, tableName),
    eq(activityLogs.recordId, recordId),
    ownedBesideRecord(dialect, tableName, activityLogs.organizationId),
    gte(activityLogs.createdAt, oneYearAgo),
    // A record's share entries name who it is shared with: an admin's history alone lists them.
    includesShares ? undefined : notInArray(sql`${activityLogs.action}`, [...SHARE_ACTIONS]),
    ...(named ? [isNotNull(activityLogs.label)] : [])
  )
}

/**
 * Transform an activity log row into an ActivityHistoryEntry
 */
function transformActivityRow(row: {
  readonly id: string
  readonly label: string | null
  readonly action: string
  readonly createdAt: Date
  readonly changes: unknown
  readonly userId: string | null
  readonly userName: string | null
  readonly userEmail: string | null
  readonly userImage: string | null
}): ActivityHistoryEntry {
  return {
    id: row.id,
    label: row.label,
    action: row.action,
    createdAt: row.createdAt,
    changes: row.changes,
    user: extractUserFromRow(row),
  }
}

/** The columns a history entry is read from, its author joined. */
const historyColumns = (users: ReturnType<typeof authUsersTable>) => ({
  id: activityLogs.id,
  label: activityLogs.label,
  action: activityLogs.action,
  createdAt: activityLogs.createdAt,
  changes: activityLogs.changes,
  userId: activityLogs.userId,
  userName: users.name,
  userEmail: users.email,
  userImage: users.image,
})

/**
 * The order a history is listed in: the order of the changes its entries
 * record (`created_at`), the order they were written in breaking only a tie,
 * so a version is the same on every read and nothing depends on where a row
 * lies on disk. PostgreSQL's `seq` holds no number for an entry written
 * before the column existed: those come first within their instant, then the
 * id keeps the order stable. SQLite's `seq` is the row's own `rowid`.
 */
const historyOrder = (dialect: Dialect, sortOrder: 'asc' | 'desc'): readonly SQL[] => {
  const direction = sortOrder === 'desc' ? desc : asc
  if (dialect.kind === 'sqlite')
    return [direction(activityLogs.createdAt), direction(activityLogs.seq)]
  // Oldest first, an unnumbered entry leads its instant; newest first, it closes it.
  const seq =
    sortOrder === 'desc'
      ? sql`${activityLogs.seq} DESC NULLS LAST`
      : sql`${activityLogs.seq} ASC NULLS FIRST`
  return [direction(activityLogs.createdAt), seq, direction(activityLogs.id)]
}

/**
 * Fetch activity history for a specific record with optional pagination
 */
export function getRecordHistory(
  db: PortableDb,
  dialect: TenantDialect,
  config: {
    readonly session: Readonly<Session>
    readonly tableName: string
    readonly recordId: string
    readonly limit?: number
    readonly offset?: number
    readonly sortOrder?: 'asc' | 'desc'
    readonly named?: boolean
    readonly includesShares?: boolean
  }
): ReturnType<UnboundedMember<(typeof ActivityRepository.Service)['getRecordHistory']>> {
  const { tableName, recordId, limit, offset } = config

  return Effect.tryPromise({
    try: async () => {
      const whereCondition = buildActivityWhereCondition(dialect, tableName, recordId, {
        ...(config.named === undefined ? {} : { named: config.named }),
        ...(config.includesShares === undefined ? {} : { includesShares: config.includesShares }),
      })

      const users = authUsersTable()
      const countResult = await db
        .select({ count: dialect.sql.castToInt(sql`COUNT(*)`) })
        .from(activityLogs)
        .where(whereCondition)
      const total = countResult[0]?.count ?? 0

      const baseQuery = db
        .select(historyColumns(users))
        .from(activityLogs)
        .leftJoin(users, eq(activityLogs.userId, users.id))
        .where(whereCondition)
        .orderBy(...historyOrder(dialect, config.sortOrder ?? 'asc'))

      const paginatedQuery =
        limit === undefined ? baseQuery : paginate(baseQuery.$dynamic(), limit, offset)

      const results = await paginatedQuery
      return { entries: results.map(transformActivityRow), total }
    },
    catch: (error) => new DatabaseError('Failed to fetch activity history', error),
  })
}

/**
 * Name (or unname, with `null`) the version entry `entryId` of one record left:
 * only an entry of that table and record, still within the history's
 * retention, is reached. Answers whether one was.
 */
export function labelHistoryEntry(
  db: PortableDb,
  dialect: TenantDialect,
  config: {
    readonly tableName: string
    readonly recordId: string
    readonly entryId: string
    readonly label: string | null
  }
): ReturnType<UnboundedMember<(typeof ActivityRepository.Service)['labelHistoryEntry']>> {
  const { tableName, recordId, entryId, label } = config
  return Effect.tryPromise({
    try: async () => {
      const named = await db
        .update(activityLogs)
        .set({ label })
        .where(
          and(
            buildActivityWhereCondition(dialect, tableName, recordId),
            belongsToTenantTable(dialect, tableName)
              ? ownedWritableWithinReach(dialect, activityLogs.organizationId)
              : undefined,
            eq(activityLogs.id, entryId)
          )
        )
        .returning({ id: activityLogs.id })
      return named.length > 0
    },
    catch: (error) => new DatabaseError('Failed to name a history entry', error),
  })
}
