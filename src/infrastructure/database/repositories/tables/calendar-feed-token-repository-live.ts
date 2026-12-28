/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, eq, isNotNull, notInArray } from 'drizzle-orm'
import { Effect } from 'effect'
import {
  CalendarFeedTokenDatabaseError,
  CalendarFeedTokenRepository,
  type CalendarFeedTokenRecord,
} from '@/application/ports/repositories/tables/calendar-feed-token-repository'
import { writeWhileOrganizationOpen } from '@/infrastructure/database/account-hold'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { calendarFeedTokens as calendarFeedTokensPg } from '@/infrastructure/database/drizzle/schema/calendar-feed-tokens'
import { calendarFeedTokens as calendarFeedTokensSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/calendar-feed-tokens'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import {
  organizationOfOwnedRow,
  ownedWhereFiled,
} from '@/infrastructure/database/table-queries/statement/owned-rows'
import {
  layerWithinOrganization,
  type MembersWithinBoundary,
  type TenantDialect,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'

/**
 * Drizzle implementation of the calendar feed address port, resolved once per
 * dialect (`system.calendar_feed_tokens` on PostgreSQL, the flat
 * `system_calendar_feed_tokens` on SQLite).
 */
const calendarFeedTokens = resolveDialectSchema(calendarFeedTokensPg, calendarFeedTokensSqlite)

const failed = (cause: unknown) => new CalendarFeedTokenDatabaseError({ cause })

const wrap = makeDbWrap(failed)

/** Project a row onto the port's shape; the digest is dropped here, at the boundary. */
const decodeRow = (row: Readonly<Record<string, unknown>>): CalendarFeedTokenRecord => ({
  userId: String(row['userId']),
  tableName: String(row['tableName']),
  createdAt:
    row['createdAt'] instanceof Date ? row['createdAt'] : new Date(String(row['createdAt'])),
  organizationId: typeof row['organizationId'] === 'string' ? row['organizationId'] : null,
})

const firstOf = (
  rows: readonly Readonly<Record<string, unknown>>[]
): CalendarFeedTokenRecord | undefined => (rows[0] === undefined ? undefined : decodeRow(rows[0]))

/** The one address a person holds for a table where she works now. */
const heldBy = (dialect: TenantDialect, userId: string, tableName: string) =>
  and(
    eq(calendarFeedTokens.userId, userId),
    eq(calendarFeedTokens.tableName, tableName),
    ownedWhereFiled(dialect, calendarFeedTokens.organizationId)
  )

const members: MembersWithinBoundary<typeof CalendarFeedTokenRepository> = {
  replace:
    (db, dialect) =>
    ({ userId, tableName, tokenDigest }) =>
      writeWhileOrganizationOpen(
        { client: db, dialect },
        async (held) => {
          // One statement, so two mints racing leave one row and one live address.
          const [row] = await held
            .insert(calendarFeedTokens)
            .values({
              ...{ userId, tableName, tokenDigest, createdAt: new Date() },
              ...organizationOfOwnedRow(dialect),
            })
            .onConflictDoUpdate({
              target: dialect.sql.organizationKeyTarget(
                [calendarFeedTokens.userId, calendarFeedTokens.tableName],
                calendarFeedTokens.organizationId
              ),
              set: { tokenDigest, createdAt: new Date() },
            })
            .returning()
          return decodeRow(
            (row ?? { userId, tableName, createdAt: new Date() }) as Record<string, unknown>
          )
        },
        failed
      ),

  find: (db, dialect) => (userId, tableName) =>
    wrap(() =>
      db
        .select()
        .from(calendarFeedTokens)
        .where(heldBy(dialect, userId, tableName))
        .limit(1)
    ).pipe(Effect.map((rows) => firstOf(rows as readonly Record<string, unknown>[]))),

  findByDigest: (db) => (tokenDigest) =>
    wrap(() =>
      db
        .select()
        .from(calendarFeedTokens)
        .where(eq(calendarFeedTokens.tokenDigest, tokenDigest))
        .limit(1)
    ).pipe(Effect.map((rows) => firstOf(rows as readonly Record<string, unknown>[]))),

  revoke: (db, dialect) => (userId, tableName) =>
    wrap(() =>
      db
        .delete(calendarFeedTokens)
        .where(heldBy(dialect, userId, tableName))
        .returning()
    ).pipe(Effect.map((rows) => rows.length > 0)),

  purgeTablesWithoutFeed: (db) => (keep) =>
    wrap(() =>
      keep.size === 0
        ? // Every row: `table_name` is never null, so this names them all.
          db.delete(calendarFeedTokens).where(isNotNull(calendarFeedTokens.tableName)).returning()
        : db
            .delete(calendarFeedTokens)
            .where(notInArray(calendarFeedTokens.tableName, [...keep]))
            .returning()
    ).pipe(Effect.map((rows) => rows.length)),
}

export const CalendarFeedTokenRepositoryLive = layerWithinOrganization(
  CalendarFeedTokenRepository,
  members
)
