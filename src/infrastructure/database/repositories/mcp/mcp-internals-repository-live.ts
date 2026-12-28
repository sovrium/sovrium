/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { getTableColumns, getTableName, is, sql, type SQL } from 'drizzle-orm'
import { SQLiteTable, SQLiteTextJson, SQLiteTimestamp } from 'drizzle-orm/sqlite-core'
import { Effect } from 'effect'
import {
  McpInternalsDatabaseError,
  McpInternalsRepository,
  type McpInternalColumn,
  type McpInternalColumnKind,
  type McpInternalListQuery,
} from '@/application/ports/repositories/mcp/mcp-internals-repository'
import { ORGANIZATION_COLUMN } from '@/domain/models/app/auth/organizations-service'
import * as sqliteSchema from '@/infrastructure/database/drizzle/schema-sqlite'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { sqliteSystemTableName } from '@/infrastructure/database/sql/dialect-sql'
import {
  andOwned,
  ownedWithinReach,
} from '@/infrastructure/database/table-queries/statement/owned-rows'
import { rawListStatement } from '@/infrastructure/database/table-queries/statement/raw-list-statement'
import {
  layerWithinOrganization,
  type MembersWithinBoundary,
  type TenantDialect,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'
import type { InternalTableEntry } from '@/domain/models/app/tables/internal-tables'
import type { Dialect } from '@/infrastructure/database/drizzle/layer'

/** Wrap a DB promise, adapting failures to `McpInternalsDatabaseError`. */
const wrap = makeDbWrap((cause) => new McpInternalsDatabaseError({ cause }))

/**
 * A dialect-aware, safely-quoted table reference for an internal registry entry.
 *
 * Delegates to the same `authTableRef` / `systemTableRef` helpers the GDPR
 * erasure sweep uses, so the reference is correct on BOTH dialects:
 * `auth.session` / `system."links"` on Postgres, `auth_session` /
 * `system_links` on SQLite. A hand-spliced `${entry.schema}.${entry.name}` form
 * is Postgres-only and raises "no such table" on the zero-config SQLite default.
 */
const internalTableRef = (dialect: Dialect, entry: Readonly<InternalTableEntry>) =>
  entry.schema === 'auth'
    ? dialect.sql.authTableRef(entry.name)
    : dialect.sql.systemTableRef(entry.name)

/**
 * The columns of an internal table and their declared types, from the engine's
 * own catalogue. The table name is registry data, never client input, and is
 * still bound as a value.
 */
const sqliteTableName = (entry: Readonly<InternalTableEntry>): string =>
  entry.schema === 'auth' ? `auth_${entry.name}` : sqliteSystemTableName(entry.name)

const columnsQuery = (dialect: Dialect, entry: Readonly<InternalTableEntry>): SQL =>
  dialect.sql.byEngine({
    sqlite: sql`SELECT name AS column_name, type AS data_type FROM pragma_table_info(${sqliteTableName(entry)})`,
    postgres: sql`SELECT column_name, data_type FROM information_schema.columns
          WHERE table_schema = ${entry.schema} AND table_name = ${entry.name}`,
  })

const POSTGRES_NUMBER_TYPES = new Set([
  'smallint',
  'integer',
  'bigint',
  'numeric',
  'real',
  'double precision',
])
const POSTGRES_TEXT_TYPES = new Set(['text', 'character varying', 'character'])

/** A PostgreSQL `information_schema.columns.data_type`, folded into its family. */
const postgresColumnKind = (dataType: string): McpInternalColumnKind => {
  const type = dataType.toLowerCase()
  if (type === 'boolean') return 'boolean'
  if (POSTGRES_NUMBER_TYPES.has(type)) return 'number'
  if (type.startsWith('timestamp') || type === 'date') return 'time'
  if (type === 'uuid') return 'uuid'
  if (POSTGRES_TEXT_TYPES.has(type)) return 'text'
  if (type === 'json' || type === 'jsonb') return 'json'
  return 'other'
}

/** SQLite's affinity rules, in its own order of precedence, JSON first. */
const SQLITE_AFFINITY_RULES: ReadonlyArray<
  readonly [ReadonlyArray<string>, McpInternalColumnKind]
> = [
  [['JSON'], 'json'],
  [['INT'], 'number-or-boolean'],
  [['CHAR', 'CLOB', 'TEXT'], 'text'],
  [['BLOB'], 'other'],
  [['REAL', 'FLOA', 'DOUB'], 'number'],
]

/**
 * A SQLite declared type, folded into its family by SQLite's own affinity
 * rules: an integer column is also where a boolean lives, so it takes either.
 * The epoch-millisecond time columns stored there are told apart by the
 * caller, from the table's schema.
 */
const sqliteColumnKind = (declaredType: string): McpInternalColumnKind => {
  const type = declaredType.toUpperCase()
  if (type === '') return 'other'
  const rule = SQLITE_AFFINITY_RULES.find(([fragments]) =>
    fragments.some((fragment) => type.includes(fragment))
  )
  return rule === undefined ? 'number-or-boolean' : rule[1]
}

/**
 * Which integer columns of an internal SQLite table hold a time.
 *
 * SQLite stores an instant as epoch milliseconds in an INTEGER column, so its
 * catalogue cannot tell `created_at` from `duration_ms` or a flag: both declare
 * `integer`. The Drizzle SQLite schema can — a time is declared
 * `integer(…, { mode: 'timestamp_ms' })` — so the time columns are read from it,
 * keyed by physical table name (`system_automation_runs`, `auth_user`) and
 * physical column name.
 */
export const timeColumnsFromSchema = (
  exports: Readonly<Record<string, unknown>>
): ReadonlyMap<string, ReadonlySet<string>> =>
  new Map(
    Object.values(exports)
      .filter((value): value is SQLiteTable => is(value, SQLiteTable))
      .map((table) => [
        getTableName(table),
        new Set(
          Object.values(getTableColumns(table))
            .filter((column) => is(column, SQLiteTimestamp) && column.mode === 'timestamp_ms')
            .map((column) => column.name)
        ),
      ])
  )

const SCHEMA_TIME_COLUMNS = timeColumnsFromSchema(sqliteSchema)

/**
 * The time columns assumed for a table the SQLite schema does not declare: the
 * creation and event times every internal table names alike.
 */
const FALLBACK_TIME_COLUMNS: ReadonlySet<string> = new Set([
  'created_at',
  'submitted_at',
  'paused_at',
])

/**
 * Whether an INTEGER column of a SQLite internal table holds an epoch-millisecond
 * time: as the table's schema declares it, or by name when no schema is found.
 *
 * @param tableName - the physical SQLite table name (`system_automation_runs`)
 * @param columnName - the physical column name (`started_at`)
 * @param schema - the declared time columns per table; the Drizzle schema's by default
 */
export const isSqliteTimeColumn = (
  tableName: string,
  columnName: string,
  schema: ReadonlyMap<string, ReadonlySet<string>> = SCHEMA_TIME_COLUMNS
): boolean => (schema.get(tableName) ?? FALLBACK_TIME_COLUMNS).has(columnName)

/**
 * Which text columns of an internal SQLite table hold JSON, as its schema
 * declares them: the catalogue reads them as `text`, keyed like
 * {@link timeColumnsFromSchema}.
 */
export const jsonColumnsFromSchema = (
  exports: Readonly<Record<string, unknown>>
): ReadonlyMap<string, ReadonlySet<string>> =>
  new Map(
    Object.values(exports)
      .filter((value): value is SQLiteTable => is(value, SQLiteTable))
      .map((table) => [
        getTableName(table),
        new Set(
          Object.values(getTableColumns(table))
            .filter((column) => is(column, SQLiteTextJson))
            .map((column) => column.name)
        ),
      ])
  )

const SCHEMA_JSON_COLUMNS = jsonColumnsFromSchema(sqliteSchema)

/**
 * A catalogue row as a column of `entry`. On SQLite an integer column the
 * table's schema declares as a timestamp is a time column, so a `where` on it
 * takes an ISO instant exactly as on PostgreSQL; a text column it declares as
 * JSON is a JSON column, refused by a `where` exactly as on PostgreSQL.
 */
const toColumn =
  (dialect: Dialect, entry: Readonly<InternalTableEntry>) =>
  (row: Readonly<Record<string, unknown>>): McpInternalColumn => {
    const name = String(row['column_name'])
    const dataType = String(row['data_type'] ?? '')
    const sqliteKind = (): McpInternalColumnKind => {
      const kind = sqliteColumnKind(dataType)
      const table = sqliteTableName(entry)
      if (kind === 'text' && SCHEMA_JSON_COLUMNS.get(table)?.has(name) === true) return 'json'
      return kind === 'number-or-boolean' && isSqliteTimeColumn(table, name) ? 'time' : kind
    }
    const postgresKind = (): McpInternalColumnKind => postgresColumnKind(dataType)
    return { name, kind: dialect.sql.byEngine({ postgres: postgresKind, sqlite: sqliteKind })() }
  }

/**
 * A raw SQLite row with each time column answered as the UTC ISO 8601 instant
 * PostgreSQL answers, instead of the epoch milliseconds SQLite stores. Only the
 * columns the table's schema declares a time change; a duration or a flag kept
 * in an INTEGER column stays the number it is.
 *
 * @param tableName - the physical SQLite table name (`system_automation_runs`)
 * @param row - the row as the driver answered it
 */
export const withSqliteInstants = (
  tableName: string,
  row: Readonly<Record<string, unknown>>,
  schema: ReadonlyMap<string, ReadonlySet<string>> = SCHEMA_TIME_COLUMNS
): Readonly<Record<string, unknown>> =>
  Object.fromEntries(
    Object.entries(row).map(([column, value]) =>
      typeof value === 'number' && isSqliteTimeColumn(tableName, column, schema)
        ? [column, new Date(value).toISOString()]
        : [column, value]
    )
  )

/** Rows answered by the engine, time columns as ISO instants on SQLite (PostgreSQL already is). */
export const answeredRows = <Row extends object>(
  dialect: Dialect,
  tableName: string,
  rows: ReadonlyArray<Row>
): ReadonlyArray<Row> =>
  dialect.sql.byEngine({
    sqlite: () =>
      rows.map(
        (row) => withSqliteInstants(tableName, row as Readonly<Record<string, unknown>>) as Row
      ),
    postgres: () => rows,
  })()

/**
 * The internal tables whose rows are each filed with an organisation, by their
 * physical SQLite names: both engines declare the same columns.
 */
const tablesOfOrganizations = (exports: Readonly<Record<string, unknown>>): ReadonlySet<string> =>
  new Set(
    Object.values(exports)
      .filter((value): value is SQLiteTable => is(value, SQLiteTable))
      .filter((table) =>
        Object.values(getTableColumns(table)).some(({ name }) => name === ORGANIZATION_COLUMN)
      )
      .map((table) => getTableName(table))
  )

const TABLES_OF_ORGANIZATIONS = tablesOfOrganizations(sqliteSchema)

const carriesOrganization = (entry: Readonly<InternalTableEntry>): boolean =>
  TABLES_OF_ORGANIZATIONS.has(sqliteTableName(entry))

/**
 * The rows of `entry` a caller held to one organisation reads: that one's. A
 * table filed with none has nothing to narrow by, and its tools are refused to
 * that caller before they read (`internalTableIsWithheld`).
 */
const rowsReached = (
  dialect: TenantDialect,
  entry: Readonly<InternalTableEntry>
): SQL | undefined =>
  carriesOrganization(entry)
    ? ownedWithinReach(dialect, sql`${sql.identifier(ORGANIZATION_COLUMN)}`)
    : undefined

const sayWhetherItCarries = (entry: Readonly<InternalTableEntry>): Effect.Effect<boolean> =>
  Effect.succeed(carriesOrganization(entry))

const members: MembersWithinBoundary<typeof McpInternalsRepository> = {
  listColumns: (db, dialect) => (entry: Readonly<InternalTableEntry>) =>
    wrap(async () => {
      const rows = await executeRawOn(dialect.kind, db, columnsQuery(dialect, entry))
      return rows.map(toColumn(dialect, entry))
    }),

  carriesOrganization: () => sayWhetherItCarries,

  // Column names reach SQL only through `sql.identifier`, and only after the
  // caller checked them against `listColumns`; every value is bound (S3).
  listRows: (db, dialect) => (entry: Readonly<InternalTableEntry>, query: McpInternalListQuery) =>
    wrap(async () =>
      answeredRows(
        dialect,
        sqliteTableName(entry),
        await executeRawOn(
          dialect.kind,
          db,
          rawListStatement(
            dialect,
            { ref: internalTableRef(dialect, entry), reached: rowsReached(dialect, entry) },
            sql.raw('*'),
            query
          )
        )
      )
    ),

  readRow: (db, dialect) => (entry: Readonly<InternalTableEntry>, id: string) =>
    wrap(async () => {
      // `id` is first-order user input (`args.id` off the JSON-RPC envelope),
      // so it is bound as a VALUE through the `sql` template tag — never
      // spliced as text. Quote doubling is not an escaping strategy; it is a
      // coincidence that holds until the first backslash or dollar-quote (S3).
      const rows = await executeRawOn(
        dialect.kind,
        db,
        sql`SELECT * FROM ${internalTableRef(dialect, entry)} WHERE id = ${id}${andOwned(rowsReached(dialect, entry))} LIMIT 1`
      )
      return answeredRows(dialect, sqliteTableName(entry), rows)[0]
    }),
}

export const McpInternalsRepositoryLive = layerWithinOrganization(McpInternalsRepository, members)
