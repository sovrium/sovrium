/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which base columns a write to a view-backed table carries, and the value each
 * one takes. `lookup-view-generators.ts` hands both to the INSTEAD OF triggers
 * of `lookup-view-triggers.ts`.
 */

import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import {
  declaresEngineDate,
  isMisdeclaredEngineDate,
} from '@/domain/models/app/tables/engine-date-name-service'
import { INTRINSIC_CREATED_AT_COLUMN } from '@/domain/models/app/tables/system-fields'
import { SQLITE_ISO_NOW } from '../sql/dialect-ddl'
import { getColumnDefaultExpression } from '../sql/sql-column-generators'
import { shouldCreateDatabaseColumn } from '../sql/sql-field-predicates'
import { SQLITE_UUID_V4 } from '../sql/sqlite-uuid'
import { getBaseTableName } from './lookup-field-kinds'
import type { Table } from '@/domain/models/app/tables'
import type { Fields } from '@/domain/models/app/tables/fields'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/**
 * PostgreSQL: the value given for a `SERIAL` column of the base table, or its
 * next number when none was given. `COALESCE` short-circuits, so the sequence
 * advances only when the column is left out.
 */
const givenOrNextNumber = (baseTableName: string, column: string): string =>
  `COALESCE(NEW.${quoteSqlIdentifier(column)}, nextval(pg_get_serial_sequence('${baseTableName}', '${column}')))`

/**
 * The `id` insert-value expression for a view-backed table's `INSTEAD OF INSERT`
 * trigger. `id` is deliberately kept OUT of {@link getBaseFields} so the UPDATE
 * trigger never rewrites it, but the INSERT path must PRESERVE an explicitly
 * supplied id — e.g. a spec seeding `INSERT INTO invoices (id, ...) VALUES (500, ...)`
 * then referencing invoice 500 from a foreign key. Without this, the trigger
 * omitted `id` entirely and the base sequence assigned a different value, breaking
 * the FK reference.
 *
 * The expression mirrors {@link generateIdColumn}'s default per primary-key type
 * so an OMITTED id (the normal create path, `NEW.id = NULL`) still picks up the
 * base column's default, while an EXPLICIT id is honoured:
 *   - serial / bigserial (default): PG `COALESCE(NEW.id, nextval(pg_get_serial_sequence(...)))`
 *     — COALESCE short-circuits, so `nextval` only advances when `NEW.id` is NULL,
 *     and `lastval()` still resolves the new id on the omitted-id path. SQLite
 *     `NEW.id` — a NULL flows into `INTEGER PRIMARY KEY AUTOINCREMENT` and
 *     auto-assigns; an explicit value is honoured.
 *   - uuid / text: `COALESCE(NEW.id, <uuid-default>)` on both dialects — SERIAL's
 *     omit-to-default trick does not apply to a defaulted TEXT/UUID column (an
 *     explicit NULL would fail NOT NULL), so COALESCE supplies the default.
 */
export const getInsertIdExpression = (
  table: Table,
  baseTableName: string,
  dialect: DatabaseDialect
): string => {
  const pkType = table.primaryKey?.type
  if (dialect === 'sqlite') {
    // uuid/text ids are `TEXT NOT NULL DEFAULT (<a v4 UUID>)` (SQLITE_UUID_V4);
    // serial ids are `INTEGER PRIMARY KEY AUTOINCREMENT` (NULL auto-assigns).
    return pkType === 'uuid' || pkType === 'text'
      ? `COALESCE(NEW.id, (${SQLITE_UUID_V4}))`
      : 'NEW.id'
  }
  if (pkType === 'uuid') return 'COALESCE(NEW.id, gen_random_uuid())'
  if (pkType === 'text') return 'COALESCE(NEW.id, gen_random_uuid()::text)'
  return givenOrNextNumber(baseTableName, 'id')
}

/**
 * Predicate: is this field a writable base column for the INSTEAD OF trigger?
 * Excludes lookup / rollup / count (handled by VIEW), ALL formula fields,
 * buttons and one-to-many / many-to-many relationship fields (no base column),
 * and `id`.
 *
 * A `formula` field is NEVER a writable base column, on either dialect:
 *   - Postgres, immutable row-local formula → emitted as a `GENERATED ALWAYS AS
 *     (…) STORED` base column that computes itself. Writing `NEW.<formula>` (even
 *     the NULL that flows in through the view for an unsupplied computed field)
 *     is rejected by Postgres with "cannot insert a non-DEFAULT value into column
 *     …" / "column … can only be updated to DEFAULT". This is the whole bug: a
 *     view-backed rollup SOURCE (a table carrying BOTH a lookup and a row-local
 *     formula) fails EVERY `INSERT`/`UPDATE` through its view.
 *   - Postgres, volatile / formula-over-formula → emitted as a plain base column
 *     populated by a BEFORE INSERT/UPDATE trigger on the base table, which fires
 *     when the INSTEAD OF trigger writes to `<table>_base`. Omitting it from the
 *     view trigger lets the base-table trigger own the value (it recomputes
 *     regardless), so exclusion is safe.
 *   - SQLite → the formula column is a plain, non-self-computing column
 *     (the SQLite degradation); the value arriving through the view is NULL anyway,
 *     so excluding it is a no-op for the observable result.
 * In every case the formula's value is computed, never carried by the view's
 * INSTEAD OF trigger — so it must be excluded from the base write.
 *
 * Any field the base table carries no column for (a `button`, a `count`, a
 * one-to-many or many-to-many relationship — {@link shouldCreateDatabaseColumn})
 * is excluded too: naming it in the trigger's column list made every insert and
 * update through the view fail on an unknown column.
 */
const isBaseColumnField = (field: Fields[number]): boolean => {
  // count, one-to-many and many-to-many relationships are covered here too.
  if (!shouldCreateDatabaseColumn(field)) return false
  if (field.type === 'lookup' || field.type === 'rollup' || field.type === 'formula') return false
  // A field named after an engine date with another type is the engine's column, kept as it is.
  if (isMisdeclaredEngineDate(field)) return false
  return field.name !== 'id'
}

/**
 * Get base fields (non-lookup, non-rollup, non-count, non-formula, non-button,
 * non-one-to-many, non-many-to-many, non-id fields)
 */
export const getBaseFields = (table: Table): readonly string[] =>
  table.fields.filter((field) => isBaseColumnField(field)).map((field) => field.name)

/**
 * Writable column list for the INSTEAD OF UPDATE trigger.
 *
 * {@link getBaseFields} enumerates DECLARED fields, but the base table carries
 * more columns than the schema declares: `generateDeletedAtColumn` appends an
 * automatic `deleted_at` to every table (soft-delete-by-default). That column
 * is not a declared field, so it is appended to the UPDATE trigger's SET list
 * here: without it, `UPDATE <view> SET deleted_at = …` would be rewritten by
 * the trigger into a base UPDATE that never touches `deleted_at`, while the
 * trigger still returns NEW and `RETURNING id` still yields a row. A soft
 * delete, restore or cascade on a view-backed table would then report success
 * and write nothing.
 *
 * A table that declares a field literally NAMED `deleted_at` already carries it
 * in `getBaseFields`.
 *
 * `deleted_at` is the ONLY column that needs appending. It is the only base
 * column the platform writes through the view without the schema declaring it
 * (`executeSoftDelete`, `cascadeSoftDelete`, batch delete/restore and
 * `restoreRecord` all target it by that literal name); `deleted_by` exists only
 * when declared, and the automatic `created_at` / `updated_at` are never
 * written after insert.
 *
 * The presence test matches `generateDeletedAtColumn`'s exactly — by NAME, over
 * all declared fields, not by field type and not over the filtered base list.
 * A field named `deleted_at` means the automatic column was suppressed, so the
 * column is either already writable (a plain declared field) or deliberately
 * excluded by {@link isBaseColumnField} (a formula/computed column the trigger
 * must never write). Both cases want "leave the list alone".
 */
export const getUpdateBaseFields = (table: Table): readonly string[] => {
  const baseFields = getBaseFields(table)
  const declaresDeletedAt = declaresEngineDate(table.fields, 'deleted_at')
  return declaresDeletedAt ? baseFields : [...baseFields, 'deleted_at']
}

/**
 * The `VALUES` expression list for the INSTEAD OF INSERT trigger, aligned
 * positionally with {@link getBaseFields}. The view-backed-table write rule: a base column that carries a
 * DEFAULT is emitted as `COALESCE(NEW.col, <default>)` so an omitted column
 * (arriving as `NEW.col = NULL` through the view) still takes its base default
 * instead of failing a `NOT NULL` constraint; columns without a default pass
 * `NEW.col` straight through. Applies to both dialects — the default expression
 * is already dialect-resolved by `getColumnDefaultExpression`.
 *
 * An `autonumber` left out takes its next number. On PostgreSQL its column is a
 * `SERIAL`, whose own default an explicit NULL would override; on SQLite the
 * NULL goes through and the number is assigned after the insert
 * (`generateAutonumberTriggers`).
 */
export const getInsertValueExpressions = (
  table: Table,
  dialect: DatabaseDialect
): readonly string[] =>
  table.fields
    .filter((field) => isBaseColumnField(field))
    .map((field) => {
      if (field.type === 'autonumber' && dialect === 'postgres') {
        return givenOrNextNumber(getBaseTableName(sanitizeTableName(table.name)), field.name)
      }
      const defaultExpr = getColumnDefaultExpression(field, dialect)
      return defaultExpr === undefined
        ? `NEW.${quoteSqlIdentifier(field.name)}`
        : `COALESCE(NEW.${quoteSqlIdentifier(field.name)}, ${defaultExpr})`
    })

/**
 * The automatic `created_at` column a view-backed table's `INSTEAD OF INSERT`
 * trigger carries, with its insert-value expression — empty when the table
 * declares a field of that name (then {@link getBaseFields} carries it).
 *
 * The column is not a declared field, so the base write left it out and every
 * row created through the view took the base default — the server's clock —
 * even when the create named its own creation date (a seed on a pinned dev
 * clock, an import keeping its source dates). An omitted date still takes the
 * column's default through the `COALESCE`.
 */
export const getInsertCreatedAtColumn = (
  table: Table,
  dialect: DatabaseDialect
): { readonly fields: readonly string[]; readonly values: readonly string[] } => {
  if (declaresEngineDate(table.fields, INTRINSIC_CREATED_AT_COLUMN)) {
    return { fields: [], values: [] }
  }
  const fallback = dialect === 'sqlite' ? `(${SQLITE_ISO_NOW})` : 'CURRENT_TIMESTAMP'
  return {
    fields: [INTRINSIC_CREATED_AT_COLUMN],
    values: [`COALESCE(NEW.${quoteSqlIdentifier(INTRINSIC_CREATED_AT_COLUMN)}, ${fallback})`],
  }
}
