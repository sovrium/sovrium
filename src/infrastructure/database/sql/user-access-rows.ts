/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { ORGANIZATION_COLUMN } from '@/domain/models/app/auth/organizations-service'
import { executeRawTypedOn } from '@/infrastructure/database/sql/dialect-execute'
import { tenantRelation } from '../table-queries/statement/tenant-relation'
import { type RawSqlRunner } from './dialect-execute'
import type { Dialect } from '../drizzle/layer'
import type { TenantDialect } from '../table-queries/statement/tenant-relation'
import type { SQL } from 'drizzle-orm'

/**
 * Qualified reference to the engine-managed `user_access` table, as a `SQL`
 * fragment.
 *
 * Postgres keeps it in the dedicated `system` schema; SQLite has no schemas, so
 * the namespace is a flat name prefix (`system_user_access`) — see
 * `schema/user-access-table.ts`, which emits exactly these two names.
 *
 * Both arms render character-for-character what the previous string form did
 * (`"system"."user_access"` / `"system_user_access"`), which is what keeps
 * `isMissingUserAccessTable` working: that guard matches on the driver's error
 * text, and the driver quotes the name back exactly as the statement spelled it.
 */
export const userAccessTableSql = (dialect: Dialect): Readonly<SQL> =>
  dialect.kind === 'sqlite'
    ? sql`${sql.identifier('system_user_access')}`
    : sql`${sql.identifier('system')}.${sql.identifier('user_access')}`

/** Whether the grant being read names the record `id`, on a table read under another name. */
const namesRecordSql = (dialect: Dialect, id: SQL): SQL => {
  const named = sql`${userAccessTableSql(dialect)}.${sql.identifier('record_ids')}`
  return dialect.sql.byEngine({
    sqlite: sql`CAST(${id} AS TEXT) IN (SELECT CAST(value AS TEXT) FROM json_each(${named}))`,
    postgres: sql`CAST(${id} AS TEXT) = ANY(${named})`,
  })
}

/**
 * Where a grant naming no organisation counts: everywhere on a table every
 * organisation shares, and otherwise in the organisation of a record it names.
 * Only such a grant is looked up in the table it opens; one on a table the app
 * no longer opens by grants counts nowhere. `undefined` when none can count.
 */
const unfiledThatCount = (dialect: TenantDialect): SQL | undefined => {
  const { reach } = dialect
  if (reach.kind === 'neutral' || reach.granted === undefined) return undefined
  const slug = sql.identifier('table_slug')
  const record = sql.identifier('granted_record')
  const { shared, owned } = reach.granted
  const inside = reach.kind === 'one' ? owned : []
  const either = [
    ...shared.map((name) => sql`${slug} = ${name}`),
    ...inside.map(
      ({ name, key }) =>
        sql`(${slug} = ${name} AND EXISTS (SELECT 1 FROM ${tenantRelation(dialect, name, record)} WHERE ${namesRecordSql(dialect, sql`${record}.${sql.identifier(key)}`)}))`
    ),
  ]
  return either.length === 0
    ? undefined
    : sql`(${sql.identifier(ORGANIZATION_COLUMN)} IS NULL AND (${sql.join(either, sql` OR `)}))`
}

/**
 * ` AND …` keeping the grants the caller's organisation filed, and those of no
 * organisation that count in it: a role held in one never follows its holder
 * into another.
 */
export const grantsWithinReach = (dialect: TenantDialect): SQL => {
  const { reach } = dialect
  if (reach.kind !== 'one' && reach.kind !== 'none') return sql.empty()
  const unfiled = unfiledThatCount(dialect)
  if (reach.kind === 'none') return sql` AND ${unfiled ?? sql`1 = 0`}`
  const filed = sql`${sql.identifier(ORGANIZATION_COLUMN)} = ${reach.organizationId}`
  return unfiled === undefined ? sql` AND ${filed}` : sql` AND (${filed} OR ${unfiled})`
}

/** Every message in an error's transitive `cause` chain, outermost first. */
const causeChainMessages = (error: unknown, depth = 0): readonly string[] => {
  if (depth >= 6 || error === null || typeof error !== 'object') return []
  const node = error as { readonly message?: unknown; readonly cause?: unknown }
  const own = typeof node.message === 'string' ? [node.message] : []
  return [...own, ...causeChainMessages(node.cause, depth + 1)]
}

/**
 * Whether `error` means the `user_access` table has not been created — the
 * normal state for an app that declares no `auth.scopeTables`.
 *
 * Two things this has to survive:
 *
 *   - Dialect phrasing. Postgres says `relation "system.user_access" does not
 *     exist`; SQLite says `no such table: system_user_access`. Matching only the
 *     Postgres wording let every SQLite miss escape as a genuine failure.
 *   - Driver wrapping. These reads now go through Drizzle rather than a raw
 *     `sql.unsafe()`, and Drizzle rethrows as `DrizzleQueryError` with the real
 *     driver error on `cause` — so the whole chain is walked instead of only the
 *     outermost message. (Measured: `bun:sqlite` surfaces
 *     `SQLiteError` unwrapped, but relying on that would make the guard depend
 *     on an implementation detail of one driver.)
 */
export const isMissingUserAccessTable = (error: unknown): boolean =>
  causeChainMessages(error).some(
    (message) =>
      /relation .*user_access.* does not exist/i.test(message) ||
      /no such table:.*user_access/i.test(message)
  )

/**
 * Normalize a stored `record_ids` cell into a list of record ids.
 *
 * Postgres stores it as a native `TEXT[]` and the driver hands back a JS array.
 * SQLite has no array type, so the column is TEXT holding a JSON array (see the
 * SQLite DDL in `schema/user-access-table.ts`) and must be parsed.
 */
export const toRecordIdList = (value: unknown): readonly string[] => {
  if (Array.isArray(value)) return value as readonly string[]
  if (typeof value !== 'string') return []
  const parsed = parseJsonText(value)
  return Array.isArray(parsed) ? (parsed as readonly string[]) : []
}

/** One `user_access` row, as the batched reads select it. */
export interface UserAccessRow {
  readonly user_id: string
  readonly role: string | null
  readonly record_ids: unknown
}

/**
 * The `user_access` rows of every one of `userIds` — for one scope table, or
 * across all of them — in ONE query. Every value is bound. An empty `userIds`
 * reads nothing; a missing `user_access` table reads as no rows.
 */
export const readUserAccessRowsOf = async (
  { runner, dialect }: { readonly runner: Readonly<RawSqlRunner>; readonly dialect: TenantDialect },
  userIds: readonly string[],
  tableSlug: string | undefined,
  role?: string
): Promise<readonly UserAccessRow[]> => {
  const ids = [...new Set(userIds)]
  if (ids.length === 0) return []
  const inUsers = sql`${sql.identifier('user_id')} IN (${sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `
  )})`
  const inTable =
    tableSlug === undefined
      ? inUsers
      : sql`${inUsers} AND ${sql.identifier('table_slug')} = ${tableSlug}`
  const where =
    role === undefined ? inTable : sql`${inTable} AND ${sql.identifier('role')} = ${role}`
  const query = sql`SELECT ${sql.identifier('user_id')}, ${sql.identifier('role')}, ${sql.identifier('record_ids')} FROM ${userAccessTableSql(dialect)} WHERE ${where}${grantsWithinReach(dialect)}`
  try {
    return await executeRawTypedOn<UserAccessRow>(dialect.kind, runner, query)
  } catch (error) {
    if (isMissingUserAccessTable(error)) return []
    throw error
  }
}

/** Merge per-row values into one list per user, optionally without repeats. */
export const groupByUser = (
  entries: readonly (readonly [string, readonly string[]])[],
  options: { readonly distinct?: boolean } = {}
): ReadonlyMap<string, readonly string[]> =>
  new Map(
    [...Map.groupBy(entries, ([userId]) => userId)].map(([userId, rows]) => {
      const merged = rows.flatMap(([, values]) => values)
      return [userId, options.distinct === true ? [...new Set(merged)] : merged] as const
    })
  )
