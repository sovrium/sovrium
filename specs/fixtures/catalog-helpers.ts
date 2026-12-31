/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Cross-dialect catalog introspection helpers for `@regression` specs.
 *
 * Postgres exposes schema metadata via `pg_*` catalogs and `information_schema`;
 * SQLite exposes the same information via `PRAGMA` table-valued functions
 * (`pragma_foreign_key_list`, `pragma_index_list`, `pragma_table_info`). These
 * surfaces return different column names and shapes — `pg_constraint.contype`
 * is a single-char code, `pragma_foreign_key_list` returns `from`/`table`/`to`
 * etc. The helpers below normalize both into a single TypeScript shape so a
 * single `@regression` step body can assert identically on either dialect.
 *
 * Use them to wrap a spec in `eachDialect`
 * (`docs/architecture/testing-strategy/sqlite-parameterization-coverage.md`)
 * whose assertions are catalog-introspection rather than business behavior.
 *
 * NOT abstracted (intentionally):
 * - Postgres-specific deferred-constraint state (no SQLite equivalent)
 * - `information_schema.constraint_column_usage` for composite FK column
 *   ordering (SQLite `pragma_foreign_key_list` returns columns in `seq` order
 *   but the column-pairing semantics differ for multi-column FKs)
 * - `pg_constraint.confdeltype`/`confupdtype` enum codes — these map to
 *   SQLite's `on_delete`/`on_update` text values but the value set is
 *   identical English ('CASCADE' / 'SET NULL' / 'RESTRICT' / 'NO ACTION' /
 *   'SET DEFAULT') so the normalization is mechanical and handled inline
 *   by `getForeignKeyColumns`.
 *
 * Scope: read-only catalog introspection. Schema-modification helpers belong
 * elsewhere — these run AFTER `startServerWithSchema` has provisioned the
 * dynamic tables on the active dialect.
 */

import type { DatabaseDialect } from './dialect-parameterize'
import type { ExecuteQueryFn } from './types'

/**
 * Normalized foreign-key constraint info — single shape for both dialects.
 *
 * - `column`: child-table column name (the FK column).
 * - `referencesTable` / `referencesColumn`: parent table + column pair.
 * - `onDelete` / `onUpdate`: SQL standard action keywords (uppercase, matching
 *   both `pg_constraint` action codes after mapping and SQLite PRAGMA text).
 */
export type ForeignKeyInfo = {
  readonly column: string
  readonly referencesTable: string
  readonly referencesColumn: string
  readonly onDelete: 'CASCADE' | 'SET NULL' | 'RESTRICT' | 'NO ACTION' | 'SET DEFAULT'
  readonly onUpdate: 'CASCADE' | 'SET NULL' | 'RESTRICT' | 'NO ACTION' | 'SET DEFAULT'
}

/**
 * Normalize action text returned by either dialect to the SQL-standard
 * uppercase keyword set. Postgres `information_schema.referential_constraints`
 * returns the full English keyword ('CASCADE' / 'SET NULL' / 'RESTRICT' /
 * 'NO ACTION' / 'SET DEFAULT'); SQLite `pragma_foreign_key_list` returns the
 * same set. No mapping from `pg_constraint.confdeltype` single-char codes is
 * needed because the joined view already gives us text.
 */
const normalizeFkAction = (text: string | null | undefined): ForeignKeyInfo['onDelete'] => {
  const upper = (text ?? 'NO ACTION').toUpperCase()
  if (
    upper === 'CASCADE' ||
    upper === 'SET NULL' ||
    upper === 'RESTRICT' ||
    upper === 'NO ACTION' ||
    upper === 'SET DEFAULT'
  ) {
    return upper
  }
  return 'NO ACTION'
}

/**
 * List all foreign-key constraints declared on a table.
 *
 * Postgres path: joins `information_schema.referential_constraints` +
 * `key_column_usage` + `constraint_column_usage` to get the (child column,
 * parent table, parent column, on_delete code, on_update code) tuple.
 *
 * SQLite path: `pragma_foreign_key_list(tableName)` returns one row per FK
 * column with `{from, table, to, on_update, on_delete}`.
 */
export const getForeignKeyColumns = async (
  execQ: ExecuteQueryFn,
  dialect: DatabaseDialect,
  tableName: string
): Promise<readonly ForeignKeyInfo[]> => {
  if (dialect === 'sqlite') {
    const result = await execQ(
      `SELECT "from", "table", "to", on_update, on_delete FROM pragma_foreign_key_list(?)`,
      [tableName]
    )
    return result.rows.map((row: any) => ({
      column: String(row.from),
      referencesTable: String(row.table),
      referencesColumn: String(row.to),
      onDelete: normalizeFkAction(row.on_delete),
      onUpdate: normalizeFkAction(row.on_update),
    }))
  }
  // Postgres
  const result = await execQ(
    `SELECT
       kcu.column_name AS column,
       ccu.table_name AS references_table,
       ccu.column_name AS references_column,
       rc.delete_rule AS delete_rule,
       rc.update_rule AS update_rule
     FROM information_schema.table_constraints tc
     JOIN information_schema.key_column_usage kcu
       ON tc.constraint_name = kcu.constraint_name
      AND tc.table_schema = kcu.table_schema
     JOIN information_schema.constraint_column_usage ccu
       ON ccu.constraint_name = tc.constraint_name
      AND ccu.table_schema = tc.table_schema
     JOIN information_schema.referential_constraints rc
       ON rc.constraint_name = tc.constraint_name
      AND rc.constraint_schema = tc.table_schema
     WHERE tc.constraint_type = 'FOREIGN KEY'
       AND tc.table_name = $1
     ORDER BY kcu.ordinal_position`,
    [tableName]
  )
  // Postgres `delete_rule` / `update_rule` from information_schema return the
  // full English keyword already ('CASCADE' / 'SET NULL' / etc.) — no need to
  // map from `pg_constraint.confdeltype` single-char codes here. We reuse the
  // SQLite normalizer because the value space is identical.
  return result.rows.map((row: any) => ({
    column: String(row.column),
    referencesTable: String(row.references_table),
    referencesColumn: String(row.references_column),
    onDelete: normalizeFkAction(row.delete_rule),
    onUpdate: normalizeFkAction(row.update_rule),
  }))
}

/**
 * Check whether a column is nullable. Returns `true` if the column allows
 * NULL, `false` if NOT NULL was declared.
 *
 * Postgres: `information_schema.columns.is_nullable` is 'YES' / 'NO'.
 * SQLite: `pragma_table_info(tableName).notnull` is `1` (NOT NULL) or `0`.
 */
export const getColumnNullability = async (
  execQ: ExecuteQueryFn,
  dialect: DatabaseDialect,
  tableName: string,
  columnName: string
): Promise<boolean> => {
  if (dialect === 'sqlite') {
    // `notnull` is a SQLite keyword (the IS [NOT] NULL postfix operator), so
    // bare-selecting it as a column name fails to parse. Alias to `nn`.
    const result = await execQ(`SELECT "notnull" AS nn FROM pragma_table_info(?) WHERE name = ?`, [
      tableName,
      columnName,
    ])
    if (result.rows.length === 0) {
      throw new Error(`Column ${tableName}.${columnName} not found`)
    }
    // nn = 1 → NOT NULL → nullable=false; nn = 0 → nullable=true
    return Number(result.rows[0].nn) === 0
  }
  const result = await execQ(
    `SELECT is_nullable FROM information_schema.columns
     WHERE table_name = $1 AND column_name = $2`,
    [tableName, columnName]
  )
  if (result.rows.length === 0) {
    throw new Error(`Column ${tableName}.${columnName} not found`)
  }
  return String(result.rows[0].is_nullable).toUpperCase() === 'YES'
}

/**
 * Count indexes that cover a specific column on a table. The exact index
 * count is dialect-dependent (Postgres may auto-create an index for FKs;
 * SQLite generally does not), so the helper is most useful with
 * `.toBeGreaterThan(0)` assertions to verify SOME index is present.
 *
 * Postgres: `pg_indexes.indexdef` text-matches `column_name`.
 * SQLite: `pragma_index_list(tableName)` + `pragma_index_info(indexName)` to
 * enumerate column membership.
 *
 * Counts only indexes the engine derives from how the config reads the table
 * (views, data sources, row rules, retention, `unique`, `fullTextSearch`). The
 * engine also maintains command-palette full-text structures over every
 * searchable text column (`cs_fts_*` — a GIN expression index on Postgres, an
 * FTS5 shadow table on SQLite), which are an implementation detail of search,
 * not a property of the field. Counting them would make a column that no read
 * asks for look indexed.
 */
export const getIndexCountForColumn = async (
  execQ: ExecuteQueryFn,
  dialect: DatabaseDialect,
  tableName: string,
  columnName: string
): Promise<number> => {
  if (dialect === 'sqlite') {
    // pragma_index_list returns indexes (excluding auto-created PK index in
    // some cases); pragma_index_info enumerates the column-name list per
    // index. Count indexes whose column list includes `columnName`.
    const indexes = await execQ(`SELECT name FROM pragma_index_list(?)`, [tableName])
    let count = 0
    for (const idxRow of indexes.rows) {
      const idxName = String(idxRow.name)
      if (idxName.startsWith('cs_fts_')) continue
      const cols = await execQ(`SELECT name FROM pragma_index_info(?)`, [idxName])
      if (cols.rows.some((c: any) => String(c.name) === columnName)) {
        count += 1
      }
    }
    return count
  }
  const result = await execQ(
    `SELECT indexname FROM pg_indexes
     WHERE tablename = $1 AND indexdef LIKE $2 AND indexname NOT LIKE 'cs\\_fts\\_%'`,
    [tableName, `%${columnName}%`]
  )
  return result.rows.length
}

/**
 * Count all foreign-key constraints visible to the current connection. Useful
 * for sanity-check assertions like "at least one FK exists after schema init".
 *
 * Postgres: `information_schema.referential_constraints` row count.
 * SQLite: sum of `pragma_foreign_key_list(t)` row counts across all user
 * tables (`sqlite_master`).
 */
export const getForeignKeyCount = async (
  execQ: ExecuteQueryFn,
  dialect: DatabaseDialect
): Promise<number> => {
  if (dialect === 'sqlite') {
    // Iterate user tables, summing FK rows. We exclude SQLite-internal
    // tables (name LIKE 'sqlite_%') and the migration-tracking table.
    const tables = await execQ(
      `SELECT name FROM sqlite_master
       WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name != '__drizzle_migrations'`
    )
    let total = 0
    for (const row of tables.rows) {
      const fks = await execQ(`SELECT 1 FROM pragma_foreign_key_list(?)`, [String(row.name)])
      total += fks.rows.length
    }
    return total
  }
  const result = await execQ(
    `SELECT COUNT(*) AS count FROM information_schema.referential_constraints`
  )
  return Number(result.rows[0].count)
}

/**
 * Count rows in a table. Portable on both dialects — provided here as a
 * convenience so spec authors do not have to remember the
 * `Number(result.rows[0].count)` coercion every time (pg returns COUNT(*) as
 * a string under the `pg` driver, SQLite as a number).
 */
export const getRowCount = async (execQ: ExecuteQueryFn, tableName: string): Promise<number> => {
  const result = await execQ(`SELECT COUNT(*) AS count FROM ${tableName}`)
  return Number(result.rows[0].count)
}

/**
 * Count columns in a table: for specs that would otherwise do `COUNT(*) FROM
 * information_schema.columns WHERE table_name='X'` to confirm a UI-only field (e.g.
 * `button`) did NOT create a column, or that a configured field WAS created.
 *
 * Postgres: `information_schema.columns` row count for the table.
 * SQLite: `pragma_table_info(tableName)` row count.
 */
export const getColumnCount = async (
  execQ: ExecuteQueryFn,
  dialect: DatabaseDialect,
  tableName: string
): Promise<number> => {
  if (dialect === 'sqlite') {
    const result = await execQ(`SELECT COUNT(*) AS count FROM pragma_table_info(?)`, [tableName])
    return Number(result.rows[0].count)
  }
  const result = await execQ(
    `SELECT COUNT(*) AS count FROM information_schema.columns WHERE table_name = $1`,
    [tableName]
  )
  return Number(result.rows[0].count)
}

/**
 * Check whether a database view exists: for view specs that would otherwise do
 * `COUNT(*) FROM information_schema.views WHERE table_name='X'`.
 *
 * Postgres: `information_schema.views.table_name` lookup.
 * SQLite: `sqlite_master WHERE type='view' AND name = ?` lookup.
 *
 * Note on schema isolation: Sovrium PG views live in the `public` schema
 * (the default); SQLite has no schema concept, so a name-only lookup is
 * sufficient on both dialects.
 */
export const getViewExists = async (
  execQ: ExecuteQueryFn,
  dialect: DatabaseDialect,
  viewName: string
): Promise<boolean> => {
  if (dialect === 'sqlite') {
    const result = await execQ(
      `SELECT COUNT(*) AS count FROM sqlite_master WHERE type = 'view' AND name = ?`,
      [viewName]
    )
    return Number(result.rows[0].count) > 0
  }
  const result = await execQ(
    `SELECT COUNT(*) AS count FROM information_schema.views WHERE table_name = $1`,
    [viewName]
  )
  return Number(result.rows[0].count) > 0
}

/**
 * Normalized storage class for a column, collapsing both dialects' native type
 * vocabularies into the lowest common denominator that BOTH engines can
 * actually distinguish.
 *
 * - `'text'`    — VARCHAR / CHAR / TEXT (PG) ; TEXT affinity (SQLite)
 * - `'integer'` — INTEGER / BIGINT / SMALLINT / SERIAL (PG) ; INTEGER affinity (SQLite)
 * - `'real'`    — NUMERIC / DECIMAL / REAL / DOUBLE PRECISION (PG) ; REAL + NUMERIC affinity (SQLite)
 * - `'boolean'` — BOOLEAN (PG only — SQLite has no native boolean; see limits below)
 * - `'datetime'`— TIMESTAMP* / DATE / TIME* (PG only — SQLite stores these as TEXT/affinity)
 * - `'json'`    — JSON / JSONB (PG only — SQLite stores JSON as TEXT)
 * - `'blob'`    — BYTEA (PG) ; BLOB affinity (SQLite)
 */
export type NormalizedColumnType =
  'text' | 'integer' | 'real' | 'boolean' | 'datetime' | 'json' | 'blob'

/**
 * Normalized column-shape info — single shape for both dialects.
 *
 * - `normalizedType`: storage class (see {@link NormalizedColumnType}).
 * - `nullable`: `true` if the column allows NULL.
 * - `hasDefault`: `true` if a column DEFAULT clause is declared.
 */
export type ColumnInfo = {
  readonly normalizedType: NormalizedColumnType
  readonly nullable: boolean
  readonly hasDefault: boolean
}

/**
 * Map a Postgres `information_schema.columns.data_type` string to a
 * normalized storage class. Postgres exposes precise SQL type names, so this
 * mapping is total and unambiguous.
 */
const normalizePgType = (dataType: string): NormalizedColumnType => {
  const t = dataType.toLowerCase()
  if (t === 'character varying' || t === 'character' || t === 'text' || t === 'varchar') {
    return 'text'
  }
  if (
    t === 'integer' ||
    t === 'bigint' ||
    t === 'smallint' ||
    t === 'serial' ||
    t === 'bigserial' ||
    t === 'smallserial'
  ) {
    return 'integer'
  }
  if (t === 'numeric' || t === 'decimal' || t === 'real' || t === 'double precision') {
    return 'real'
  }
  if (t === 'boolean') return 'boolean'
  if (t.startsWith('timestamp') || t === 'date' || t.startsWith('time')) return 'datetime'
  if (t === 'json' || t === 'jsonb') return 'json'
  if (t === 'bytea') return 'blob'
  // Unknown / exotic PG type (tsvector, uuid, inet, arrays, etc.) — fall back
  // to 'text' so callers asserting on a portable subset are not surprised, but
  // such columns are inherently PG-only and should be asserted directly.
  return 'text'
}

/**
 * Map a SQLite declared-type string to a normalized storage class using
 * SQLite's column-affinity rules (https://www.sqlite.org/datatype3.html#affinity).
 *
 * CRITICAL — SQLite affinity collapses several distinct PG types:
 *
 * - `BOOLEAN` has no native affinity; Sovrium stores booleans as INTEGER 0/1.
 *   A `BOOLEAN`-declared column receives NUMERIC affinity → normalized to
 *   `'real'`, NOT `'boolean'`. We special-case the declared-type substring
 *   `bool` → `'integer'` to keep SQLite booleans distinguishable from true
 *   reals, but `getColumnInfo` CANNOT report a SQLite column as `'boolean'`.
 * - `DATETIME` / `TIMESTAMP` / `DATE` columns have NUMERIC affinity in raw
 *   SQLite, but Sovrium declares them as `TEXT` (ISO-8601 storage), so they
 *   normalize to `'text'`, NOT `'datetime'`.
 * - `JSON` columns are declared `TEXT` in Sovrium's SQLite schema, so they
 *   normalize to `'text'`, NOT `'json'`.
 *
 * The practical consequence (documented for adopters): on SQLite,
 * `getColumnInfo` reliably distinguishes `text` / `integer` / `real` / `blob`,
 * but folds `boolean` → `integer`, `datetime` → `text`, and `json` → `text`.
 * Assertions that REQUIRE distinguishing those three classes must stay
 * Postgres-only (assert directly + skip-on-sqlite).
 */
const normalizeSqliteType = (declaredType: string): NormalizedColumnType => {
  const t = declaredType.toUpperCase()
  // SQLite affinity rule 1: contains 'INT' → INTEGER affinity.
  // Special-case BOOLEAN first: declared `BOOLEAN` columns store 0/1 ints.
  if (t.includes('BOOL')) return 'integer'
  if (t.includes('INT')) return 'integer'
  // Rule 2: contains CHAR / CLOB / TEXT → TEXT affinity. (Sovrium also declares
  // DATETIME/TIMESTAMP/DATE and JSON columns as TEXT, so they land here.)
  if (t.includes('CHAR') || t.includes('CLOB') || t.includes('TEXT') || t.includes('JSON')) {
    return 'text'
  }
  // Rule 3: contains BLOB or empty declared type → BLOB affinity.
  if (t.includes('BLOB') || t === '') return 'blob'
  // Rule 4: REAL / FLOA / DOUB → REAL affinity. Rule 5 (everything else,
  // including NUMERIC / DECIMAL) → NUMERIC affinity. We collapse both to 'real'.
  return 'real'
}

/**
 * Introspect a column's normalized storage class, nullability, and
 * default-presence on either dialect.
 *
 * Postgres path: reads `information_schema.columns` (`data_type`,
 * `is_nullable`, `column_default`).
 *
 * SQLite path: reads `pragma_table_info(table)` (`type`, `notnull`,
 * `dflt_value`). Note `notnull` is a SQLite reserved keyword — aliased to
 * `nn` — and `dflt_value` is NULL when no DEFAULT clause was declared.
 *
 * ⚠️ DIALECT MAPPING LIMITS (see {@link normalizeSqliteType}): on SQLite the
 * `normalizedType` can only ever be one of `text | integer | real | blob`.
 * `boolean` folds to `integer`, `datetime` and `json` fold to `text`. Adopters
 * asserting `normalizedType === 'boolean' | 'datetime' | 'json'` must keep that
 * assertion Postgres-only and skip-on-sqlite.
 */
export const getColumnInfo = async (
  execQ: ExecuteQueryFn,
  dialect: DatabaseDialect,
  tableName: string,
  columnName: string
): Promise<ColumnInfo> => {
  if (dialect === 'sqlite') {
    // `notnull` is a SQLite keyword — alias to `nn`. `dflt_value` is the raw
    // default expression text (NULL when none).
    const result = await execQ(
      `SELECT type, "notnull" AS nn, dflt_value FROM pragma_table_info(?) WHERE name = ?`,
      [tableName, columnName]
    )
    if (result.rows.length === 0) {
      throw new Error(`Column ${tableName}.${columnName} not found`)
    }
    const row = result.rows[0]
    return {
      normalizedType: normalizeSqliteType(String(row.type ?? '')),
      nullable: Number(row.nn) === 0,
      hasDefault: row.dflt_value !== null && row.dflt_value !== undefined,
    }
  }
  const result = await execQ(
    `SELECT data_type, is_nullable, column_default FROM information_schema.columns
     WHERE table_name = $1 AND column_name = $2`,
    [tableName, columnName]
  )
  if (result.rows.length === 0) {
    throw new Error(`Column ${tableName}.${columnName} not found`)
  }
  const row = result.rows[0]
  return {
    normalizedType: normalizePgType(String(row.data_type)),
    nullable: String(row.is_nullable).toUpperCase() === 'YES',
    hasDefault: row.column_default !== null && row.column_default !== undefined,
  }
}

/**
 * The declared maximum length of a character column, or `undefined` when the
 * engine does not cap the column's length.
 *
 * Postgres reports `character_maximum_length` for `VARCHAR(n)` and `null` for
 * unbounded `TEXT`. SQLite has NO per-column length cap at all: a column
 * declared `VARCHAR(7)` has TEXT affinity and accepts a string of any length,
 * so this returns `undefined` on that engine unconditionally.
 *
 * That asymmetry is the point. A spec asserting `toBe(dialect === 'postgres' ?
 * 7 : undefined)` states the divergence as a tested fact on BOTH arms, which is
 * strictly better than gating the assertion behind `if (dialect ===
 * 'postgres')` and leaving the SQLite side unexamined — a gate cannot tell
 * "SQLite has no cap" from "nobody checked".
 */
export const getColumnMaxLength = async (
  execQ: ExecuteQueryFn,
  dialect: DatabaseDialect,
  tableName: string,
  columnName: string
): Promise<number | undefined> => {
  if (dialect === 'sqlite') return undefined
  const result = await execQ(
    `SELECT character_maximum_length FROM information_schema.columns
     WHERE table_name = $1 AND column_name = $2`,
    [tableName, columnName]
  )
  if (result.rows.length === 0) {
    throw new Error(`Column ${tableName}.${columnName} not found`)
  }
  const raw = result.rows[0]?.character_maximum_length
  return raw === null || raw === undefined ? undefined : Number(raw)
}
