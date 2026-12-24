/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { CELL_COLORS_COLUMN, keepsCellColors } from '@/domain/models/app/tables/cell-colors-service'
import { declaresEngineDate } from '@/domain/models/app/tables/engine-date-name-service'
import {
  keepsSheetSummaries,
  SHEET_SUMMARIES_COLUMN,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-document-service'
import {
  INTRINSIC_CREATED_AT_COLUMN,
  INTRINSIC_DELETED_AT_COLUMN,
  INTRINSIC_ID_COLUMN,
  INTRINSIC_UPDATED_AT_COLUMN,
} from '@/domain/models/app/tables/system-fields'
import { SQLITE_ISO_NOW } from '@/infrastructure/database/sql/dialect-ddl'
import { SQLITE_UUID_V4 } from '@/infrastructure/database/sql/sqlite-uuid'
import type { Table } from '@/domain/models/app/tables'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/**
 * The DB-side timestamp `DEFAULT` clause for the named dialect.
 *
 * - PostgreSQL: `DEFAULT CURRENT_TIMESTAMP` — yields a `timestamptz`.
 * - SQLite: `DEFAULT (strftime(...))` — bare `CURRENT_TIMESTAMP` on SQLite is
 *   not ISO-8601, and the records-API response schema validates timestamps
 *   with `z.string().datetime()`. `strftime` produces a true ISO-8601 string
 *   (see {@link SQLITE_ISO_NOW}). SQLite requires a parenthesised expression
 *   for a non-constant column default.
 */
export const timestampDefaultClause = (dialect: DatabaseDialect): string =>
  dialect === 'sqlite' ? `DEFAULT (${SQLITE_ISO_NOW})` : 'DEFAULT CURRENT_TIMESTAMP'

/**
 * SQLite UUID DB-side default.
 *
 * SQLite has no `gen_random_uuid()`. {@link SQLITE_UUID_V4} draws a version 4
 * UUID in the 8-4-4-4-12 form PostgreSQL gives, so an `INSERT` that omits `id`
 * still gets a unique value — the dynamic CRUD path relies on a DB-side `id`
 * default — and a SQLite install restores into PostgreSQL's `uuid` column as
 * it is. Engines before this one wrote 32 hex digits without hyphens; those
 * ids stay as they are on SQLite, and a restore into PostgreSQL hyphenates them.
 */
const SQLITE_UUID_DEFAULT = SQLITE_UUID_V4

/**
 * Generate automatic id column definition based on primary key type.
 *
 *, the default (omitted `primaryKeyType`) and `'bigserial'` cases
 * align to INTEGER on both dialects:
 *   - PostgreSQL: `SERIAL` / `BIGSERIAL` (unchanged)
 *   - SQLite:     `INTEGER PRIMARY KEY AUTOINCREMENT` (must be inline)
 *
 * `'uuid'` and `'text'` opt-ins still produce TEXT/UUID ids on both dialects
 * (recommended for sensitive tables per pre-launch-security S1 anti-enumeration).
 *
 * @param primaryKeyType - Type of primary key (uuid, bigserial, text, or default serial)
 * @param isPrimaryKey - Whether this id column is the primary key (PK is emitted inline)
 * @param dialect - The engine the DDL is written for
 *
 * `text` is used for tables declared in `auth.scopeTables` so applications
 * can use portable string IDs (e.g., 'acme', 'globex') in the multi-tenant
 * `user_access.record_ids` column without forcing UUIDs.
 *
 * Dialect notes for `'uuid'` / `'text'`:
 *   - Postgres uses `gen_random_uuid()`; SQLite has no such function, so the
 *     DB-side default is a v4 UUID drawn from `randomblob` and the column type is
 *     `TEXT` (SQLite has no `UUID` type).
 *
 * Dialect notes for `'bigserial'` / default `'serial'`:
 *   - Postgres uses `BIGSERIAL` / `SERIAL`.
 *   - SQLite uses `INTEGER PRIMARY KEY AUTOINCREMENT`. The AUTOINCREMENT
 *     contract requires the PK to be declared **inline** on the column —
 *     a separate table-level `PRIMARY KEY (id)` constraint under a bare
 *     `INTEGER` column will not auto-generate values. `create-table-sql.ts`
 *     therefore passes `isPrimaryKey=true` for the default automatic-id
 *     path so the inline form fires, and emits no separate table-level
 *     constraint that would duplicate it.
 */
export const generateIdColumn = (
  primaryKeyType: string | undefined,
  isPrimaryKey: boolean,
  dialect: DatabaseDialect
): string => {
  const pkConstraint = isPrimaryKey ? ' PRIMARY KEY' : ''

  if (dialect === 'sqlite') {
    // Schema-author opt-ins to opaque string ids — TEXT on both dialects.
    if (primaryKeyType === 'uuid' || primaryKeyType === 'text') {
      return `id TEXT NOT NULL DEFAULT (${SQLITE_UUID_DEFAULT})${pkConstraint}`
    }
    // Default-serial / bigserial — [internal ref]. AUTOINCREMENT requires inline PK.
    // When `isPrimaryKey=true`, emit `INTEGER PRIMARY KEY AUTOINCREMENT`
    // (no NOT NULL needed — `INTEGER PRIMARY KEY` is implicitly NOT NULL).
    // When `isPrimaryKey=false`, the caller did not request inline PK and a
    // separate table-level `PRIMARY KEY (id)` constraint will be added; the
    // column itself is still INTEGER so the relationship FK type matches.
    return isPrimaryKey ? `id INTEGER PRIMARY KEY AUTOINCREMENT` : `id INTEGER NOT NULL`
  }

  if (primaryKeyType === 'uuid') {
    return `id UUID NOT NULL DEFAULT gen_random_uuid()${pkConstraint}`
  }
  if (primaryKeyType === 'bigserial') {
    return `id BIGSERIAL NOT NULL${pkConstraint}`
  }
  if (primaryKeyType === 'text') {
    return `id TEXT NOT NULL DEFAULT gen_random_uuid()::text${pkConstraint}`
  }
  return `id SERIAL NOT NULL${pkConstraint}`
}

/**
 * Resolve the SQL column type a foreign key must declare to reference a table's
 * automatic primary-key (`id`) column.
 *
 * This MUST stay aligned with {@link generateIdColumn}'s `id` column type:
 *   - `'text'` / `'uuid'` (explicit, or implicit via `auth.scopeTables` —
 *     `applySchemaDefaults` assigns `{ type: 'text' }`) → the id is TEXT/UUID,
 *     so the FK column is TEXT/UUID.
 *   - `'bigserial'` → the id is `BIGSERIAL` (a BIGINT-backed sequence), so the
 *     FK column is plain `BIGINT` (an FK column never declares the sequence).
 *   - default / omitted → the id is `SERIAL` (an INTEGER-backed sequence), so
 *     the FK column is plain `INTEGER`.
 *
 * On SQLite, `text`/`uuid` ids are TEXT and serial/bigserial ids are INTEGER, so
 * the FK column types collapse accordingly.
 *
 * @param primaryKeyType - the table's `primaryKey.type` (undefined ⇒ default serial)
 * @param dialect - The engine the DDL is written for
 * @returns the FK column SQL type that matches the referenced `id` column
 * @public
 */
export const resolvePrimaryKeyColumnType = (
  primaryKeyType: string | undefined,
  dialect: DatabaseDialect
): string => {
  const sqlite = dialect === 'sqlite'
  if (primaryKeyType === 'uuid') return sqlite ? 'TEXT' : 'UUID'
  if (primaryKeyType === 'text') return 'TEXT'
  if (primaryKeyType === 'bigserial') return sqlite ? 'INTEGER' : 'BIGINT'
  // default / omitted serial → INTEGER on both dialects.
  return 'INTEGER'
}

/**
 * Build the table name → `primaryKey.type` map every DDL generator needs to
 * size a `relationship` foreign-key column to the key it references.
 *
 * MUST be built from the `applySchemaDefaults`-processed table list: a table
 * named in `auth.scopeTables` is granted an implicit `{ type: 'text' }` primary
 * key there, and a map built from the raw config would report it as the default
 * serial and hand every child an INTEGER foreign key onto a TEXT parent.
 *
 * Lives beside {@link resolvePrimaryKeyColumnType} — the function that consumes
 * its values — so the producer and the consumer of this vocabulary stay
 * together.
 *
 * @public
 */
export const buildTablePrimaryKeyTypesMap = (
  tables: readonly Table[]
): ReadonlyMap<string, string | undefined> =>
  new Map(tables.map((table) => [table.name, table.primaryKey?.type]))

/**
 * Determine if table needs an automatic id column
 * Creates automatic id column if:
 * - No explicit id field is defined in the fields array
 * - Either: no primary key is defined OR primary key references the special 'id' field
 */
export const needsAutomaticIdColumn = (
  table: Table,
  primaryKeyFields: readonly string[]
): boolean => {
  const hasIdField = table.fields.some((field) => field.name === INTRINSIC_ID_COLUMN)
  const primaryKeyReferencesId = primaryKeyFields.includes(INTRINSIC_ID_COLUMN)
  const hasNonIdPrimaryKey = primaryKeyFields.length > 0 && !primaryKeyReferencesId
  return !hasIdField && !hasNonIdPrimaryKey
}

/**
 * Timestamp column type for the named dialect — the INTRINSIC path (this file
 * adds `created_at` / `updated_at` / `deleted_at` when the config declares none).
 *
 * Postgres uses `TIMESTAMPTZ`. SQLite has no timezone-aware timestamp type;
 * timestamps are stored as ISO-8601 `TEXT` (the `SQLITE_ISO_NOW` default yields
 * a UTC string with an explicit `Z`), so the column type is `TEXT`.
 *
 * NOTE — a split exists today, and [internal ref] is the decision to close it. When a
 * config author DECLARES a `created-at` / `updated-at` / `deleted-at` field
 * instead of relying on this intrinsic path, the column type comes from
 * `sql/sql-type-mappings.ts:62-64`, which still emits `TIMESTAMP` **without**
 * zone. `normalizeDataType` collapses both forms to `'timestamp'`, so the
 * migration detector cannot see the difference and no ALTER ever fires between
 * them. the declared path moves to `TIMESTAMPTZ`, the detector
 * learns to distinguish the two, and existing columns are converted only behind
 * an explicit operator opt-in with a session-`TimeZone` preflight — because the
 * naive values in an existing `timestamp` column are server-local wall clock,
 * not UTC.
 *
 */
export const timestampColumnType = (dialect: DatabaseDialect): string =>
  dialect === 'sqlite' ? 'TEXT' : 'TIMESTAMPTZ'

/** The `NOT NULL` timestamp column the intrinsic path adds, named `column`. */
const intrinsicTimestampColumn = (column: string, dialect: DatabaseDialect): string =>
  `${column} ${timestampColumnType(dialect)} NOT NULL ${timestampDefaultClause(dialect)}`

/**
 * Generate created_at column definition if not explicitly defined
 * Note: Includes DEFAULT CURRENT_TIMESTAMP to support INSERT ... DEFAULT VALUES
 * Triggers also set the value to ensure consistency
 */
export const generateCreatedAtColumn = (
  table: Table,
  dialect: DatabaseDialect
): readonly string[] => {
  const hasCreatedAtField = declaresEngineDate(table.fields, INTRINSIC_CREATED_AT_COLUMN)
  return !hasCreatedAtField ? [intrinsicTimestampColumn(INTRINSIC_CREATED_AT_COLUMN, dialect)] : []
}

/**
 * Generate updated_at column definition if not explicitly defined
 * Note: Includes DEFAULT CURRENT_TIMESTAMP to support INSERT ... DEFAULT VALUES
 * Triggers update the value on INSERT and UPDATE to ensure currency
 */
export const generateUpdatedAtColumn = (
  table: Table,
  dialect: DatabaseDialect
): readonly string[] => {
  const hasUpdatedAtField = declaresEngineDate(table.fields, INTRINSIC_UPDATED_AT_COLUMN)
  return !hasUpdatedAtField ? [intrinsicTimestampColumn(INTRINSIC_UPDATED_AT_COLUMN, dialect)] : []
}

/**
 * Generate deleted_at column definition if not explicitly defined
 */
export const generateDeletedAtColumn = (
  table: Table,
  dialect: DatabaseDialect
): readonly string[] => {
  const hasDeletedAtField = declaresEngineDate(table.fields, INTRINSIC_DELETED_AT_COLUMN)
  return !hasDeletedAtField
    ? [`${INTRINSIC_DELETED_AT_COLUMN} ${timestampColumnType(dialect)}`]
    : []
}

/**
 * The column holding a record's hand colours, on a table that keeps them
 * (`cellColors: true`): a JSON document, TEXT on SQLite and JSONB on PostgreSQL.
 * A table that keeps none gets no column, so its schema is unchanged.
 */
export const generateCellColorsColumn = (
  table: Table,
  dialect: DatabaseDialect
): readonly string[] =>
  keepsCellColors(table) ? [`${CELL_COLORS_COLUMN} ${dialect === 'sqlite' ? 'TEXT' : 'JSONB'}`] : []

/**
 * The column holding the summary recorded at each `sheet` field's last batch,
 * keyed by field name, on a table that declares a sheet field: a JSON
 * document, TEXT on SQLite and JSONB on PostgreSQL. A table without one gets
 * no column, so its schema is unchanged.
 */
export const generateSheetSummariesColumn = (
  table: Table,
  dialect: DatabaseDialect
): readonly string[] =>
  keepsSheetSummaries(table)
    ? [`${SHEET_SUMMARIES_COLUMN} ${dialect === 'sqlite' ? 'TEXT' : 'JSONB'}`]
    : []
