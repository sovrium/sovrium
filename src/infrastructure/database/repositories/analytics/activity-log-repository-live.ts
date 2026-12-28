/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, desc, eq, gte, notInArray, sql, type SQL } from 'drizzle-orm'
import {
  ActivityLogRepository,
  ActivityLogDatabaseError,
  type ActivityLog,
  type ActivityLogPage,
  type ActivityLogPageQuery,
} from '@/application/ports/repositories/analytics/activity-log-repository'
import { readableAddress } from '@/domain/models/app/auth/anonymous-sign-in-service'
import { resolveActorUserId } from '@/domain/models/app/auth/guest-session'
import { writeWhileOrganizationOpen } from '@/infrastructure/database/account-hold'
import {
  authUsersTable,
  resolveDialectSchema,
} from '@/infrastructure/database/drizzle/dialect-schema'
import {
  activityLogs as activityLogsPg,
  SHARE_ACTIONS,
} from '@/infrastructure/database/drizzle/schema/activity-log'
import { activityLogs as activityLogsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/activity-log'
import { makeDbWrap, passingFilterRefusal } from '@/infrastructure/database/sql/db-effect'
import { executeRawTypedOn } from '@/infrastructure/database/sql/dialect-execute'
import { listTableColumns } from '@/infrastructure/database/sql/dialect-introspection'
import {
  admissionCondition,
  admissionForFilters,
  liveRowCondition,
  ruleTables,
} from '@/infrastructure/database/table-queries/query-helpers/activity-admission'
import {
  organizationBesideRecord,
  ownedAcrossTables,
  ownedBesideRecord,
} from '@/infrastructure/database/table-queries/statement/owned-rows'
import {
  andWithinReach,
  layerWithinOrganization,
  type MembersWithinBoundary,
  type TenantDialect,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'
import {
  databaseTableName,
  tableIdentifier,
} from '@/infrastructure/database/table-queries/statement/validation'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

const activityLogs = resolveDialectSchema(activityLogsPg, activityLogsSqlite)

const failed = (cause: unknown) => new ActivityLogDatabaseError({ cause })

/** Wrap a DB promise, passing a filter compiler's refusal of an unknown operator through as itself. */
const wrapPassingRefusal = makeDbWrap(passingFilterRefusal(failed))

/** A user table's `id` as the activity log names it: text. */
const idAsText = sql`CAST(${sql.identifier('id')} AS TEXT)`

/** The columns `tableName` holds, as the database reports them. */
const tableColumns = async (
  { client, dialect }: DatabaseService,
  tableName: string
): Promise<ReadonlySet<string>> =>
  new Set(
    (await listTableColumns(dialect.kind, client, databaseTableName(tableName))).map(
      (column) => column.name
    )
  )

/** The record ids the activity of the last year names for `tableName`. */
const loggedRecordIds = (db: PortableDb, dialect: TenantDialect, tableName: string) =>
  db
    .select({ recordId: activityLogs.recordId })
    .from(activityLogs)
    .where(
      and(
        eq(activityLogs.tableName, tableName),
        gte(activityLogs.createdAt, dialect.sql.dateIntervalAgo(1, 'year')),
        ownedBesideRecord(dialect, tableName, activityLogs.organizationId)
      )
    )

/** Each `rule` table's columns, read one table after another (no pool fan-out). */
const ruleTableColumns = (
  database: DatabaseService,
  tableNames: readonly string[]
): Promise<ReadonlyMap<string, ReadonlySet<string>>> =>
  tableNames.reduce<Promise<ReadonlyMap<string, ReadonlySet<string>>>>(
    async (done, tableName) =>
      new Map([...(await done), [tableName, await tableColumns(database, tableName)]]),
    Promise.resolve(new Map())
  )

/** The WHERE of the activity list: retention, filters, the reader's organisation and her admission. */
const pageCondition = (
  dialect: TenantDialect,
  query: ActivityLogPageQuery,
  columnsOf: ReadonlyMap<string, ReadonlySet<string>>
): SQL | undefined => {
  const { filters } = query
  const admission = admissionForFilters(query.admission, filters)
  return and(
    gte(activityLogs.createdAt, dialect.sql.dateIntervalAgo(1, 'year')),
    // The `share` and `unshare` entries name who a record is shared with: an admin's feed alone lists them.
    query.admission === 'everything'
      ? undefined
      : notInArray(sql`${activityLogs.action}`, [...SHARE_ACTIONS]),
    filters.tableName === undefined ? undefined : eq(activityLogs.tableName, filters.tableName),
    // The action is named through the table's column and its value bound, never spliced.
    filters.action === undefined ? undefined : sql`${activityLogs.action} = ${filters.action}`,
    filters.userId === undefined ? undefined : eq(activityLogs.userId, filters.userId),
    filters.since === undefined ? undefined : gte(activityLogs.createdAt, filters.since),
    ownedAcrossTables(dialect, {
      organization: activityLogs.organizationId,
      table: activityLogs.tableName,
    }),
    admission === 'everything'
      ? undefined
      : admissionCondition(
          dialect,
          admission,
          { tableName: activityLogs.tableName, recordId: activityLogs.recordId },
          (tableName) => columnsOf.get(tableName) ?? new Set()
        )
  )
}

/** One page of the admitted, filtered activity, and how many entries match in all. */
const listActivityPage = async (
  db: PortableDb,
  dialect: TenantDialect,
  query: ActivityLogPageQuery
): Promise<ActivityLogPage> => {
  const columnsOf = await ruleTableColumns(
    { client: db, dialect },
    ruleTables(admissionForFilters(query.admission, query.filters))
  )
  const where = pageCondition(dialect, query, columnsOf)
  // Resolve the dialect-correct auth users table per call — the user
  // table lives at `auth.user` on Postgres and `auth_user` on SQLite.
  // Capturing it locally keeps the leftJoin + projection columns aligned.
  const users = authUsersTable()
  const rows = await db
    .select({
      id: activityLogs.id,
      createdAt: activityLogs.createdAt,
      userId: activityLogs.userId,
      sessionId: activityLogs.sessionId,
      action: activityLogs.action,
      tableName: activityLogs.tableName,
      tableId: activityLogs.tableId,
      recordId: activityLogs.recordId,
      changes: activityLogs.changes,
      ipAddress: activityLogs.ipAddress,
      userAgent: activityLogs.userAgent,
      userName: users.name,
      userEmail: users.email,
    })
    .from(activityLogs)
    .leftJoin(users, eq(activityLogs.userId, users.id))
    .where(where)
    .orderBy(
      sql`(${activityLogs.userId} IS NULL) DESC`,
      desc(activityLogs.createdAt),
      desc(activityLogs.id)
    )
    .limit(query.limit)
    .offset(query.offset)
  const [counted] = await db
    .select({ total: sql<number | string>`count(*)` })
    .from(activityLogs)
    .where(where)
  return { rows: rows.map(toActivityLog), total: Number(counted?.total ?? 0) }
}

/** A selected row as the port names it, the actor folded into `user`. */
const toActivityLog = (row: {
  readonly id: string
  readonly createdAt: Date
  readonly userId: string | null
  readonly sessionId: string | null
  readonly action: ActivityLog['action']
  readonly tableName: string
  readonly tableId: string | null
  readonly recordId: string
  readonly changes: ActivityLog['changes']
  readonly ipAddress: string | null
  readonly userAgent: string | null
  readonly userName: string | null
  readonly userEmail: string | null
}): ActivityLog => ({
  id: row.id,
  createdAt: row.createdAt,
  userId: row.userId,
  sessionId: row.sessionId,
  action: row.action,
  tableName: row.tableName,
  tableId: row.tableId,
  recordId: row.recordId,
  changes: row.changes,
  ipAddress: row.ipAddress,
  userAgent: row.userAgent,
  user:
    row.userId && row.userName && row.userEmail
      ? { id: row.userId, name: row.userName, email: readableAddress(row.userEmail) ?? '' }
      : null,
})

const members: MembersWithinBoundary<typeof ActivityLogRepository> = {
  /**
   * One page of the activity of the last year, with the count of every entry
   * the filters and the reader's admission match — both judged here, so a
   * reader's page costs two statements however many records it names.
   */
  listPage: (db, dialect) => (query) =>
    wrapPassingRefusal(async () => listActivityPage(db, dialect, query)),

  /**
   * The live rows of one table an activity gate judges, in one statement.
   */
  liveRecords: (db, dialect) => (query) =>
    wrapPassingRefusal(async () => {
      const columns = await tableColumns({ client: db, dialect }, query.tableName)
      const recordIds =
        query.recordIds === 'logged'
          ? sql`${idAsText} IN (${loggedRecordIds(db, dialect, query.tableName)})`
          : dialect.sql.isInValueSet(idAsText, query.recordIds)
      return executeRawTypedOn<Readonly<Record<string, unknown>>>(
        dialect.kind,
        db,
        sql`SELECT * FROM ${tableIdentifier(query.tableName)} WHERE ${liveRowCondition(dialect, columns, query.rule)} AND ${recordIds}${andWithinReach(dialect, query.tableName)}`
      )
    }),

  /**
   * Create activity log entry.
   *
   * `user_id` references the user table, so a synthetic actor (`guest`,
   * `system`) is resolved to NULL here exactly as the activity-log helpers do —
   * an insert carrying the sentinel would fail the foreign key.
   */
  create: (db, dialect) => (log) =>
    writeWhileOrganizationOpen(
      { client: db, dialect },
      async (held) => {
        const result = await held
          .insert(activityLogs)
          .values({
            id: crypto.randomUUID(),
            userId: resolveActorUserId(log.userId),
            action: log.action,
            tableName: log.tableName,
            tableId: log.tableId,
            recordId: log.recordId,
            changes: log.changes,
            sessionId: log.sessionId,
            ipAddress: log.ipAddress,
            userAgent: log.userAgent,
            ...organizationBesideRecord(dialect, log.tableName),
          })
          .returning()

        return result[0]!
      },
      failed
    ),
}

/**
 * Activity Log Repository Implementation
 *
 * Uses Drizzle ORM query builder for type-safe, SQL-injection-proof queries.
 */
export const ActivityLogRepositoryLive = layerWithinOrganization(ActivityLogRepository, members)
