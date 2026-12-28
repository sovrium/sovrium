/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, eq, inArray, sql } from 'drizzle-orm'
import { Effect } from 'effect'
import {
  ViewStateDatabaseError,
  ViewStateRepository,
  type KeptViewState,
  type ReaderPageFacts,
} from '@/application/ports/repositories/tables/view-state-repository'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { userViewState as userViewStatePg } from '@/infrastructure/database/drizzle/schema/view-state'
import { userViewState as userViewStateSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/view-state'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { executeRawTypedOn } from '@/infrastructure/database/sql/dialect-execute'
import {
  isMissingUserAccessTable,
  grantsWithinReach,
  userAccessTableSql,
} from '@/infrastructure/database/sql/user-access-rows'
import {
  layerWithinOrganization,
  type MembersWithinBoundary,
  type TenantDialect,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'
import type { Dialect } from '@/infrastructure/database/drizzle/layer'
import type { SQL } from 'drizzle-orm'

/**
 * Drizzle implementation of the kept-arrangement port, resolved once per
 * dialect (`system.user_view_state` on PostgreSQL, the flat
 * `system_user_view_state` on SQLite). Every statement is scoped to one user
 * id; values are bound by Drizzle on both dialects.
 */
const userViewState = resolveDialectSchema(userViewStatePg, userViewStateSqlite)

const wrap = makeDbWrap((cause) => new ViewStateDatabaseError({ cause }))

/**
 * The arrangement as the column takes it. On PostgreSQL the JSON is bound as
 * text and cast once (`::text::jsonb`), so bun:sql's own JSON encoding of a
 * jsonb parameter cannot store it a second time, as a string; SQLite's
 * `text(mode: 'json')` column encodes it once itself.
 */
const encodedState = (state: unknown, dialect: Dialect): unknown =>
  dialect.sql.jsonColumnValue(state)

/** A stored instant as a `Date` (a driver may hand back a string or a number). */
const asDate = (value: unknown): Date =>
  value instanceof Date ? value : new Date(typeof value === 'number' ? value : String(value))

/** A stored row as the port answers it, its arrangement parsed when a driver hands back text. */
const keptOf = (row: {
  readonly viewKey: string
  readonly state: unknown
  readonly updatedAt: unknown
}): KeptViewState => ({
  key: row.viewKey,
  state: typeof row.state === 'string' ? (JSON.parse(row.state) as unknown) : row.state,
  updatedAt: asDate(row.updatedAt),
})

const ROW = {
  viewKey: userViewState.viewKey,
  state: userViewState.state,
  updatedAt: userViewState.updatedAt,
}

const hers = (userId: string, key: string) =>
  and(eq(userViewState.userId, userId), eq(userViewState.viewKey, key))

/** The store's qualified name, as a `SQL` fragment, for the one hand-written statement below. */
const viewStateTableSql = (dialect: Dialect): Readonly<SQL> =>
  dialect.sql.systemTableRef('user_view_state')

/** One row of {@link readerPageFactsQuery}: a role (`state` null) or a kept arrangement. */
interface FactRow {
  readonly kind: string
  readonly name: string | null
  readonly state: unknown
}

/**
 * Her distinct assignment roles and her arrangements under `keys`, as one
 * `UNION ALL`. Both arms are scoped to her user id, every value bound. On
 * PostgreSQL the arrangement travels as text, so the two arms share one column
 * type (`jsonb` and a `NULL` of the role arm would not unite).
 */
const readerPageFactsQuery = (
  dialect: TenantDialect,
  userId: string,
  keys: readonly string[]
): Readonly<SQL> => {
  const user = sql.identifier('user_id')
  const { noState, state } = dialect.sql.byEngine({
    sqlite: { noState: sql`NULL`, state: sql`${sql.identifier('state')}` },
    postgres: { noState: sql`NULL::text`, state: sql`${sql.identifier('state')}::text` },
  })
  // No key names no arrangement: `IN (NULL)` matches no row, and keeps the statement valid.
  const inKeys =
    keys.length === 0
      ? sql`NULL`
      : sql.join(
          keys.map((key) => sql`${key}`),
          sql`, `
        )
  return sql`SELECT DISTINCT 'role' AS ${sql.identifier('kind')}, ${sql.identifier('role')} AS ${sql.identifier('name')}, ${noState} AS ${sql.identifier('state')} FROM ${userAccessTableSql(dialect)} WHERE ${user} = ${userId}${grantsWithinReach(dialect)} UNION ALL SELECT 'kept', ${sql.identifier('view_key')}, ${state} FROM ${viewStateTableSql(dialect)} WHERE ${user} = ${userId} AND ${sql.identifier('view_key')} IN (${inKeys})`
}

/** The rows of {@link readerPageFactsQuery} as the port answers them. */
const factsOf = (rows: readonly FactRow[]): ReaderPageFacts => ({
  roles: rows.flatMap((row) =>
    row.kind === 'role' && typeof row.name === 'string' && row.name.length > 0 ? [row.name] : []
  ),
  kept: rows.flatMap((row) =>
    row.kind === 'kept' && typeof row.name === 'string'
      ? [
          {
            key: row.name,
            state: typeof row.state === 'string' ? (JSON.parse(row.state) as unknown) : row.state,
          },
        ]
      : []
  ),
})

/**
 * Her roles and arrangements in one statement. An app keeping no assignments
 * has no `user_access` table: she then holds no assignment role, and her
 * arrangements are read alone.
 */
const readFacts = async (
  db: PortableDb,
  dialect: TenantDialect,
  userId: string,
  keys: readonly string[]
): Promise<ReaderPageFacts> => {
  try {
    const rows = await executeRawTypedOn<FactRow>(
      dialect.kind,
      db,
      readerPageFactsQuery(dialect, userId, keys)
    )
    return factsOf(rows)
  } catch (error) {
    if (!isMissingUserAccessTable(error)) throw error
    if (keys.length === 0) return { roles: [], kept: [] }
    const rows = await db
      .select(ROW)
      .from(userViewState)
      .where(and(eq(userViewState.userId, userId), inArray(userViewState.viewKey, [...keys])))
    return {
      roles: [],
      kept: (rows as readonly Parameters<typeof keptOf>[0][])
        .map(keptOf)
        .map(({ key, state }) => ({ key, state })),
    }
  }
}

const members: MembersWithinBoundary<typeof ViewStateRepository> = {
  read: (db) => (userId, key) =>
    wrap(() => db.select(ROW).from(userViewState).where(hers(userId, key)).limit(1)).pipe(
      Effect.map((rows) => {
        const [row] = rows as readonly Parameters<typeof keptOf>[0][]
        return row === undefined ? undefined : keptOf(row)
      })
    ),

  readMany: (db) => (userId, keys) =>
    keys.length === 0
      ? Effect.succeed([])
      : wrap(() =>
          db
            .select(ROW)
            .from(userViewState)
            .where(and(eq(userViewState.userId, userId), inArray(userViewState.viewKey, [...keys])))
        ).pipe(Effect.map((rows) => (rows as readonly Parameters<typeof keptOf>[0][]).map(keptOf))),

  readManyWithAccessRoles: (db, dialect) => (userId, keys) =>
    wrap(() => readFacts(db, dialect, userId, keys)),

  store: (db, dialect) => (userId, key, state) => {
    const updatedAt = new Date()
    const value = encodedState(state, dialect) as never
    return wrap(() =>
      db
        .insert(userViewState)
        .values({ userId, viewKey: key, state: value, updatedAt })
        .onConflictDoUpdate({
          target: [userViewState.userId, userViewState.viewKey],
          set: { state: value, updatedAt },
        })
    ).pipe(Effect.as({ key, state, updatedAt }))
  },

  forget: (db) => (userId, key) =>
    wrap(() =>
      db.delete(userViewState).where(hers(userId, key)).returning({ key: userViewState.viewKey })
    ).pipe(Effect.map((rows) => (rows as readonly unknown[]).length > 0)),
}

export const ViewStateRepositoryLive = layerWithinOrganization(ViewStateRepository, members)
