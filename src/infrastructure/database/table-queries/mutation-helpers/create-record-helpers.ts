/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { findConstraintViolation } from '@/domain/errors/driver-failure'
import { sealWrittenValue } from '@/infrastructure/crypto/field-encrypt'
import { getBaseTableName } from '@/infrastructure/database/lookup/lookup-view-generators'
import { INSERTED_ID_SETTING } from '@/infrastructure/database/lookup/lookup-view-triggers'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import {
  organizationOfNewRow,
  tenantRelation,
  tenantTarget,
  type TenantDialect,
  type TenantTransactionOn,
} from '../statement/tenant-relation'
import { validateColumnName } from '../statement/validation'
import { encodeColumnValue, givenEntries } from './column-value-encoding'
import { rowAfterTriggers } from './record-fetch-helpers'
import type { EncryptedColumns } from '@/domain/models/app/tables/write-only-field-service'

/**
 * Check if an error is a uniqueness conflict, on EITHER dialect.
 *
 * Delegates to the single dialect-aware classifier
 * ({@link findConstraintViolation}) instead of re-deriving driver markers
 * here. The previous local heuristic was PostgreSQL-shaped and wrong in both
 * directions: it matched `!!error.constraint`, which Postgres also sets for
 * CHECK and FK violations (so a CHECK failure was reported as "Resource
 * already exists"), and its only dialect-neutral test was a case-SENSITIVE
 * `message.includes('unique constraint')`, which never matches SQLite's
 * upper-case `UNIQUE constraint failed: …` (so a genuine conflict on the
 * zero-config default engine fell through to a 500).
 */
export function isUniqueConstraintViolation(error: unknown): boolean {
  return findConstraintViolation(error) === 'unique'
}

/**
 * Check if an error is a foreign-key violation, on EITHER dialect.
 *
 * Matched on the driver's own result code — Postgres SQLSTATE `23503`, SQLite
 * `SQLITE_CONSTRAINT_FOREIGNKEY` — both measured, rather than on wire text.
 *
 * [internal ref] / a forms spec.
 */
export function isForeignKeyViolation(error: unknown): boolean {
  return findConstraintViolation(error) === 'foreign-key'
}

/**
 * Build SQL columns and values for INSERT query.
 *
 * `arrayColumnTypes` maps array-shaped column names to their PostgreSQL data
 * types as reported by `information_schema.columns`; resolve it with
 * `resolveArrayColumnTypes`. Per-value encoding is {@link encodeColumnValue}'s
 * decision — the same one the UPDATE builder makes, written once, because two
 * independent copies of it drifted into the same silent-wrong-data defect on
 * both write paths.
 *
 * It is REQUIRED rather than optional, for the same reason it is required on
 * `buildUpdateSetClauseCRUD`: when the UPDATE side was optional, two of its
 * three callers simply never passed it and every `PATCH` of a `multi-select`
 * answered 500 on PostgreSQL, with nothing in the type system asking them to.
 * Every INSERT caller already resolves the map, so requiring it costs nothing
 * today and turns the next forgetful caller from a runtime failure into a
 * compile error. A caller that genuinely has no column introspection passes
 * `{}` and says so; forgetting is not spellable.
 *
 * An absent ENTRY still means the JSONB-for-everything fallback, which is the
 * safe default: a JSONB literal written to a genuine array column fails loudly,
 * whereas guessing `text[]` for a JSONB column would silently corrupt data.
 *
 * `encrypted` names the write-only columns stored encrypted: each
 * non-empty value of such a column is sealed into its envelope here, the one
 * place every INSERT passes. It is REQUIRED for the reason `arrayColumnTypes`
 * is: an optional or ambient default would silently store plaintext. A caller
 * that writes no encrypted table passes `NO_ENCRYPTED_COLUMNS` and says so.
 */
export function buildInsertClauses(
  { dialect, tableName }: { readonly dialect: TenantDialect; readonly tableName: string },
  fields: Readonly<Record<string, unknown>>,
  arrayColumnTypes: Readonly<Record<string, string>>,
  encrypted: EncryptedColumns
): Readonly<{ columnsClause: unknown; valuesClause: unknown }> {
  // A value that is `undefined` — a template that rendered nothing as a whole
  // value — is not given: it would bind no parameter at all (`VALUES ($1, )`),
  // so the column takes its default, and a required one refuses the row by name.
  // The organisation is the engine's to write, and last: a value a caller named never stands.
  const entries = givenEntries({ ...fields, ...organizationOfNewRow(dialect, tableName) })
  // No column to write: `insertAndResolveRow` inserts `DEFAULT VALUES`.
  if (entries.length === 0) return { columnsClause: undefined, valuesClause: undefined }

  // Build column identifiers and values
  const columnIdentifiers = entries.map(([key]) => {
    validateColumnName(key)
    return sql.identifier(key)
  })
  const valueParams = entries.map(([key, value]) =>
    encodeColumnValue(
      dialect.kind,
      sealWrittenValue(value, encrypted.get(key)),
      arrayColumnTypes[key]
    )
  )

  // Build INSERT query using sql.join for columns and values
  const columnsClause = sql.join(columnIdentifiers, sql.raw(', '))
  const valuesClause = sql.join(valueParams, sql.raw(', '))

  return { columnsClause, valuesClause }
}

/**
 * the view-backed-table write rule(b): Resolve the real row for a view-backed insert.
 *
 * A table carrying a rollup / lookup / count field is materialized as a VIEW
 * over `<table>_base` with an `INSTEAD OF INSERT` trigger. `RETURNING *` on the
 * view yields the trigger's `NEW` row, whose auto/computed columns never
 * materialize — the primary key comes back NULL and any DB-side default
 * (created-at) / rollup is absent. That makes create return `id: "null"`,
 * breaks navigate-after-create, and dispatches the record-create automation
 * event with a bogus id.
 *
 * When the returned `id` is nullish we treat the insert as view-backed: read
 * the id the trigger's base INSERT just generated and re-select the full row
 * from the view so create returns the same shape a plain table would (real id,
 * stamped defaults, computed columns).
 *
 * Dialect id resolution — whatever the key type, serial, uuid or text:
 *   - PostgreSQL: the PL/pgSQL `INSTEAD OF INSERT` trigger leaves the id of the
 *     base row it inserted in a transaction-local setting
 *     ({@link INSERTED_ID_SETTING}). `lastval()` served a serial key only: a text
 *     key (a scope table's) advances no sequence, and `lastval()` refused.
 *   - SQLite: `last_insert_rowid()` is UNSAFE here — after an `INSTEAD OF` trigger
 *     completes, its value REVERTS to the pre-trigger value (SQLite semantics),
 *     so the trigger's base-INSERT rowid is lost and a stale id (a previous
 *     insert's) is returned. The many-to-many junction-write rule surfaced this: an m2m junction (and the
 *     create response id) got written against the WRONG record on a view-backed
 *     table. Instead, read the id of the `<table>_base` row with the largest
 *     `rowid`: within this write transaction SQLite serializes writers and the
 *     rowid grows, so the just-inserted base row is the last one — for an
 *     integer key the rowid IS the id, and a text key's random value has no
 *     order of its own. That id and the row of the view are read in ONE
 *     statement.
 *
 * Returns `undefined` when the id cannot be resolved so the caller falls back
 * to the raw `RETURNING *` row (no regression for the plain-table path, which
 * never has a nullish id).
 */
async function resolveViewBackedInsertRow(
  { tx, dialect }: TenantTransactionOn,
  tableName: string
): Promise<Record<string, unknown> | undefined> {
  if (dialect.kind === 'sqlite') {
    // One read: the row of the view whose id is the last base row's.
    const lastInserted = sql`SELECT id FROM ${tenantTarget(dialect, getBaseTableName(tableName))} ORDER BY rowid DESC LIMIT 1`
    const rows = await executeRawOn(
      dialect.kind,
      tx,
      sql`SELECT * FROM ${tenantRelation(dialect, tableName)} WHERE id = (${lastInserted}) LIMIT 1`
    )
    return rows[0]
  }
  const idRows = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT current_setting(${INSERTED_ID_SETTING}, true) AS id`
  )
  const newId = idRows[0]?.id
  // A custom setting once set in a session reads `''`, not NULL, outside the transaction that set it.
  if (newId === null || newId === undefined || newId === '') return undefined
  const rows = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT * FROM ${tenantRelation(dialect, tableName)} WHERE id = ${newId} LIMIT 1`
  )
  return rows[0]
}

/**
 * PostgreSQL: the transaction setting the view trigger leaves, returned beside the row.
 *
 * The alias holds a dot, which no stored column name can (a column name is
 * `[a-z0-9_]` only), so it never shadows a field of the table.
 */
export const INSERTED_ID_COLUMN = INSERTED_ID_SETTING

/**
 * PostgreSQL's `RETURNING` for an INSERT, single or multi-row: every column,
 * and the id the view trigger recorded as {@link INSERTED_ID_COLUMN}, evaluated
 * per row after the trigger ran (on a plain table, a stale or empty value).
 */
export const POSTGRES_INSERT_RETURNING = sql`*, current_setting(${INSERTED_ID_SETTING}, true) AS ${sql.identifier(INSERTED_ID_COLUMN)}`

/**
 * PostgreSQL: the row a view-backed insert created, read back from the view.
 *
 * The view's `INSTEAD OF INSERT` trigger writes the base row's id into its
 * `NEW` row, so `RETURNING *` carries that id — but every other column as `NEW`
 * held it (a lookup, a rollup, a default: blank). The trigger also left that id
 * in {@link INSERTED_ID_SETTING}, which the INSERT returns as
 * {@link INSERTED_ID_COLUMN}; when it matches the row's id, the row is
 * re-selected by id. A plain table therefore pays no extra query, and one whose
 * id equals a setting an earlier insert of the same transaction left re-selects
 * its own row, which reads the same. No match: `undefined`.
 */
async function rereadViewTriggerRow(
  { tx, dialect }: TenantTransactionOn,
  tableName: string,
  id: unknown,
  insertedId: unknown
): Promise<Record<string, unknown> | undefined> {
  if (id === null || id === undefined || typeof insertedId !== 'string') return undefined
  if (insertedId !== String(id)) return undefined
  const rows = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT * FROM ${tenantRelation(dialect, tableName)} WHERE id = ${id} LIMIT 1`
  )
  return rows[0]
}

/**
 * Run the `INSERT ... RETURNING *` and, for view-backed tables, resolve the
 * real row (the view-backed-table write rule(b)): a nullish id through
 * {@link resolveViewBackedInsertRow}, the id the PostgreSQL trigger wrote
 * through {@link rereadViewTriggerRow}.
 */
export async function insertAndResolveRow(
  on: TenantTransactionOn,
  tableName: string,
  {
    columnsClause,
    valuesClause,
  }: { readonly columnsClause: unknown; readonly valuesClause: unknown }
): Promise<Readonly<Record<string, unknown>>> {
  const { tx, dialect } = on
  // A record carrying nothing but its many-to-many links has no column to
  // write: it is inserted with every column at its default, then linked.
  const insertBody =
    columnsClause === undefined
      ? sql`DEFAULT VALUES`
      : sql`(${columnsClause}) VALUES (${valuesClause})`
  const isPostgres = dialect.kind !== 'sqlite'
  const returning = isPostgres ? POSTGRES_INSERT_RETURNING : sql`*`
  const insertResult = await executeRawOn(
    dialect.kind,
    tx,
    sql`INSERT INTO ${tenantTarget(dialect, tableName)} ${insertBody} RETURNING ${returning}`
  )
  const { [INSERTED_ID_COLUMN]: insertedId, ...raw } = insertResult[0] ?? {}
  // A view-backed insert returns the `id` COLUMN as an explicit null (the view
  // over `<table>_base` selects `id`, the trigger's NEW row leaves it unset) —
  // so the key is PRESENT with a null value. A composite-primary-key table has
  // no `id` column at all, so the key is ABSENT. Only the former needs the
  // real-id resolution; gating on `'id' in raw` (not `raw.id === undefined`)
  // avoids reading the trigger's inserted id / `<table>_base` against a plain
  // composite-key table that has no `_base` companion (SQLite "no such table").
  if ('id' in raw && raw.id === null) {
    const resolved = await resolveViewBackedInsertRow(on, tableName)
    if (resolved) return resolved
  }
  if (isPostgres && 'id' in raw) {
    const reread = await rereadViewTriggerRow({ tx, dialect }, tableName, raw.id, insertedId)
    if (reread) return reread
  }
  return rowAfterTriggers(on, tableName, raw)
}
