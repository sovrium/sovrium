/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { CELL_COLORS_COLUMN, keepsCellColors } from '@/domain/models/app/tables/cell-colors-service'
import { declaresEngineDate } from '@/domain/models/app/tables/engine-date-name-service'
import { SQLITE_ISO_NOW } from '@/infrastructure/database/sql/dialect-ddl'
import type { Table } from '@/domain/models/app/tables'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/**
 * Trigger generation — dialect notes
 * ----------------------------------
 * The triggers below are all written in PL/pgSQL (`CREATE FUNCTION … LANGUAGE
 * plpgsql` + `CREATE TRIGGER … EXECUTE FUNCTION`). SQLite has no procedural
 * language and a different trigger grammar, so the per-trigger behavior on
 * SQLite is:
 *
 *   - `created_at`     — handled by the column `DEFAULT CURRENT_TIMESTAMP`
 *     emitted by `column-generators.ts`; the PL/pgSQL "set on INSERT, freeze
 *     on UPDATE" trigger is **skipped**. Immutability of `created_at` is not
 *     enforced at the DB level on SQLite (a low-risk degradation — the column
 *     still defaults correctly on INSERT).
 *   - `autonumber`     — the value is assigned by a **native SQLite `AFTER
 *     INSERT` trigger** (next value = largest assigned number + 1), since the
 *     column cannot be a `SERIAL`; the immutability trigger is **skipped**.
 *   - `updated-by`     — the PL/pgSQL `set_updated_by()` function is a no-op
 *     stub on Postgres too (it just `RETURN NEW`); **skipped** on SQLite.
 *   - `updated_at`     — emitted as a **native SQLite `AFTER UPDATE` trigger**
 *     so the column is bumped on every row update, matching the Postgres
 *     behavior. This is the lightest portable option (pure SQL, no app-side
 *     change to the records-CRUD layer).
 */

/**
 * Generate triggers for created-at fields (set on INSERT, prevent UPDATE)
 * Includes intrinsic created_at column if not explicitly defined
 */
export const generateCreatedAtTriggers = (
  table: Table,
  dialect: DatabaseDialect
): readonly string[] => {
  // SQLite: the column DEFAULT CURRENT_TIMESTAMP covers the INSERT case; the
  // PL/pgSQL "freeze on UPDATE" trigger is a Postgres-only guard.
  if (dialect === 'sqlite') return []

  const createdAtFields = table.fields.filter((field) => field.type === 'created-at')
  const hasCreatedAtField = declaresEngineDate(table.fields, 'created_at')

  // Collect all created_at field names
  const fieldNames = [
    ...createdAtFields.map((f) => f.name),
    // Include intrinsic created_at column if not explicitly defined
    ...(!hasCreatedAtField ? ['created_at'] : []),
  ]

  if (fieldNames.length === 0) return []

  const sanitized = sanitizeTableName(table.name)
  const setFunctionName = `set_${sanitized}_created_at`
  const setTriggerName = `a_trigger_${sanitized}_set_created_at` // Prefix with 'a_' to ensure it runs before formula triggers
  const preventFunctionName = `prevent_${sanitized}_created_at_update`
  const preventTriggerName = `a_trigger_${sanitized}_created_at_immutable` // Prefix with 'a_' to ensure it runs before formula triggers

  return [
    // Create trigger function to set created_at on INSERT
    `CREATE OR REPLACE FUNCTION ${setFunctionName}()
RETURNS TRIGGER AS $$
BEGIN
  ${fieldNames.map((name) => `IF NEW.${name} IS NULL THEN NEW.${name} = CURRENT_TIMESTAMP; END IF;`).join('\n  ')}
  RETURN NEW;
END;
$$ LANGUAGE plpgsql`,
    // Create INSERT trigger
    `DROP TRIGGER IF EXISTS ${setTriggerName} ON ${sanitized}`,
    `CREATE TRIGGER ${setTriggerName}
BEFORE INSERT ON ${sanitized}
FOR EACH ROW
EXECUTE FUNCTION ${setFunctionName}()`,
    // Create trigger function to prevent updates
    `CREATE OR REPLACE FUNCTION ${preventFunctionName}()
RETURNS TRIGGER AS $$
BEGIN
  ${fieldNames.map((name) => `NEW.${name} = OLD.${name};`).join('\n  ')}
  RETURN NEW;
END;
$$ LANGUAGE plpgsql`,
    // Create UPDATE trigger
    `DROP TRIGGER IF EXISTS ${preventTriggerName} ON ${sanitized}`,
    `CREATE TRIGGER ${preventTriggerName}
BEFORE UPDATE ON ${sanitized}
FOR EACH ROW
EXECUTE FUNCTION ${preventFunctionName}()`,
  ]
}

/**
 * SQLite: assign every autonumber left empty by an insert.
 *
 * PostgreSQL fills an autonumber from its `SERIAL` sequence whatever the field
 * declares; SQLite has no sequence for a column that is not the primary key, so
 * this `AFTER INSERT` trigger writes the next number — the largest one already
 * assigned in the column, plus one — onto the row just inserted. An insert that
 * names a number keeps it, as `SERIAL` does.
 *
 * Concurrency: SQLite serialises writers (one write transaction holds the
 * database at a time) and the trigger runs inside the inserting statement, so
 * no other insert can read the same maximum before this row carries its
 * number. Unlike a sequence, a number freed by hard-deleting the latest row
 * can be issued again.
 */
const generateSqliteAutonumberAssignment = (
  tableName: string,
  fieldNames: readonly string[]
): readonly string[] => {
  const table = quoteSqlIdentifier(tableName)
  const triggerName = quoteSqlIdentifier(`a_trigger_${tableName}_autonumber_assign`)
  const columns = fieldNames.map(quoteSqlIdentifier)
  const whenClause = columns.map((column) => `NEW.${column} IS NULL`).join(' OR ')
  const setClause = columns
    .map(
      (column) =>
        `${column} = COALESCE(${column}, (SELECT COALESCE(MAX(${column}), 0) + 1 FROM ${table}))`
    )
    .join(', ')
  return [
    `DROP TRIGGER IF EXISTS ${triggerName}`,
    `CREATE TRIGGER ${triggerName}
AFTER INSERT ON ${table}
FOR EACH ROW
WHEN ${whenClause}
BEGIN
  UPDATE ${table} SET ${setClause} WHERE rowid = NEW.rowid;
END`,
  ]
}

/**
 * Generate the autonumber triggers: assignment on SQLite (see
 * {@link generateSqliteAutonumberAssignment}), immutability on PostgreSQL
 * (where `SERIAL` already assigns the value).
 */
export const generateAutonumberTriggers = (
  table: Table,
  dialect: DatabaseDialect
): readonly string[] => {
  const autonumberFields = table.fields.filter((field) => field.type === 'autonumber')

  if (autonumberFields.length === 0) return []

  const sanitized = sanitizeTableName(table.name)

  // SQLite: the immutability guard is a PL/pgSQL trigger and is skipped; the
  // value itself still has to be assigned, which SERIAL does on PostgreSQL.
  if (dialect === 'sqlite') {
    return generateSqliteAutonumberAssignment(
      sanitized,
      autonumberFields.map((f) => f.name)
    )
  }
  const fieldNames = autonumberFields.map((f) => f.name)
  const triggerFunctionName = `prevent_${sanitized}_autonumber_update`
  const triggerName = `trigger_${sanitized}_autonumber_immutable`

  return [
    // Create trigger function
    `CREATE OR REPLACE FUNCTION ${triggerFunctionName}()
RETURNS TRIGGER AS $$
BEGIN
  ${fieldNames.map((name) => `NEW.${name} = OLD.${name};`).join('\n  ')}
  RETURN NEW;
END;
$$ LANGUAGE plpgsql`,
    // Create trigger
    `DROP TRIGGER IF EXISTS ${triggerName} ON ${sanitized}`,
    `CREATE TRIGGER ${triggerName}
BEFORE UPDATE ON ${sanitized}
FOR EACH ROW
EXECUTE FUNCTION ${triggerFunctionName}()`,
  ]
}

/**
 * Generate trigger to automatically update updated-by fields on UPDATE
 */
export const generateUpdatedByTriggers = (
  table: Table,
  dialect: DatabaseDialect
): readonly string[] => {
  // SQLite: the `set_updated_by()` PL/pgSQL function is a no-op stub even on
  // Postgres (it only `RETURN NEW`), so there is nothing to port — skipped.
  if (dialect === 'sqlite') return []

  const updatedByFields = table.fields.filter((field) => field.type === 'updated-by')

  if (updatedByFields.length === 0) return []

  const sanitized = sanitizeTableName(table.name)

  return [
    // Create trigger (fires on UPDATE only - updated_by should be NULL on INSERT)
    `DROP TRIGGER IF EXISTS set_updated_by ON ${sanitized}`,
    `CREATE TRIGGER set_updated_by
BEFORE UPDATE ON ${sanitized}
FOR EACH ROW
EXECUTE FUNCTION set_updated_by()`,
  ]
}

/**
 * The columns the update stamp writes: every `updated-at` field, plus the
 * intrinsic `updated_at` unless an `updated-at` field already takes that name.
 * A field named `updated_at` of another type is the engine's date: stamped too.
 */
export const updatedAtStampColumns = (table: Pick<Table, 'fields'>): readonly string[] => {
  const declared = table.fields
    .filter((field) => field.type === 'updated-at')
    .map((field) => field.name)
  return declared.includes('updated_at') ? declared : [...declared, 'updated_at']
}

/**
 * Generate triggers to automatically set/update updated-at fields on INSERT/UPDATE
 * Includes intrinsic updated_at column if not explicitly defined
 */
export const generateUpdatedAtTriggers = (
  table: Table,
  dialect: DatabaseDialect
): readonly string[] => {
  const fieldNames = updatedAtStampColumns(table)

  if (fieldNames.length === 0) return []

  const sanitized = sanitizeTableName(table.name)

  // SQLite: emit a native `AFTER UPDATE` trigger that re-stamps every
  // updated_at column. The value MUST be the ISO-8601 `strftime` expression
  // (SQLITE_ISO_NOW) — the same one the column DEFAULT uses on INSERT — and NOT
  // bare `CURRENT_TIMESTAMP`, which yields a space-separated `YYYY-MM-DD HH:MM:SS`
  // string that fails the records-API response schema's `z.iso.datetime()`
  // validation (surfacing as HTTP 500 on the get-by-id read of an updated row).
  // This is the lightest portable way to keep the column current — pure SQL,
  // no PL/pgSQL, no records-CRUD change.
  // A table keeping hand colours: a write of the colour column alone (it is always written
  // alone) is formatting, and leaves the update stamp where it was.
  const colours = keepsCellColors(table)
  if (dialect === 'sqlite') {
    const triggerName = `a_trigger_${sanitized}_updated_at`
    const setClause = fieldNames.map((name) => `${name} = ${SQLITE_ISO_NOW}`).join(', ')
    return [
      `DROP TRIGGER IF EXISTS ${triggerName}`,
      `CREATE TRIGGER ${triggerName}
AFTER UPDATE ON ${sanitized}
FOR EACH ROW${colours ? `\nWHEN NEW.${CELL_COLORS_COLUMN} IS OLD.${CELL_COLORS_COLUMN}` : ''}
BEGIN
  UPDATE ${sanitized} SET ${setClause} WHERE rowid = NEW.rowid;
END`,
    ]
  }

  const triggerFunctionName = `update_${sanitized}_updated_at`
  const triggerName = `a_trigger_${sanitized}_updated_at` // Prefix with 'a_' to ensure it runs before formula triggers
  const stamps = fieldNames.map((name) => `NEW.${name} = CURRENT_TIMESTAMP;`).join('\n  ')
  const colourOnly = `TG_OP = 'UPDATE' AND NEW.${CELL_COLORS_COLUMN} IS DISTINCT FROM OLD.${CELL_COLORS_COLUMN}`

  return [
    // Create trigger function (handles both INSERT and UPDATE)
    `CREATE OR REPLACE FUNCTION ${triggerFunctionName}()
RETURNS TRIGGER AS $$
BEGIN
  ${colours ? `IF NOT (${colourOnly}) THEN\n  ${stamps}\n  END IF;` : stamps}
  RETURN NEW;
END;
$$ LANGUAGE plpgsql`,
    // Create trigger for both INSERT and UPDATE
    `DROP TRIGGER IF EXISTS ${triggerName} ON ${sanitized}`,
    `CREATE TRIGGER ${triggerName}
BEFORE INSERT OR UPDATE ON ${sanitized}
FOR EACH ROW
EXECUTE FUNCTION ${triggerFunctionName}()`,
  ]
}
