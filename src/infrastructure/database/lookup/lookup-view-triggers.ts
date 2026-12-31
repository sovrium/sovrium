/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/**
 * The transaction-local setting a view's `INSTEAD OF INSERT` trigger leaves the
 * id of the base row it inserted in (PostgreSQL), for the create path to read
 * back (`resolveViewBackedInsertRow`).
 */
export const INSERTED_ID_SETTING = 'sovrium.inserted_id'

/**
 * Generate INSTEAD OF INSERT trigger for a VIEW (PostgreSQL dialect).
 *
 * Wraps the redirect in a PL/pgSQL trigger function — required because
 * PostgreSQL's `INSTEAD OF` trigger fires a function reference, not an
 * inline statement body.
 *
 * The view's `RETURNING` row is the trigger's `NEW`, so the function writes the
 * id the base table generated into `NEW.id`, and also records it in a
 * transaction-local setting ({@link INSERTED_ID_SETTING}). `lastval()` served a
 * serial key only: a text or uuid key — a scope table's — advances no sequence.
 * A view-backed insert's RETURNING carries the id on PostgreSQL and nothing on
 * SQLite, so engine code creates rows through `insertAndResolveRow`.
 */
export const generateInsertTrigger = (
  viewName: string,
  baseTableName: string,
  baseFields: readonly string[],
  insertValues?: readonly string[]
): readonly string[] => {
  const insertTriggerFunction = `${viewName}_instead_of_insert`
  const insertTrigger = `${viewName}_insert_trigger`
  const insertFieldsList = baseFields.map((name) => quoteSqlIdentifier(name)).join(', ')
  const insertValuesList = (
    insertValues ?? baseFields.map((name) => `NEW.${quoteSqlIdentifier(name)}`)
  ).join(', ')

  return [
    `CREATE OR REPLACE FUNCTION ${insertTriggerFunction}()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO ${baseTableName} (${insertFieldsList})
  VALUES (${insertValuesList})
  RETURNING id INTO NEW.id;
  PERFORM set_config('${INSERTED_ID_SETTING}', NEW.id::text, true);
  RETURN NEW;
END;
$$ LANGUAGE plpgsql`,
    `DROP TRIGGER IF EXISTS ${insertTrigger} ON ${viewName}`,
    `CREATE TRIGGER ${insertTrigger}
INSTEAD OF INSERT ON ${viewName}
FOR EACH ROW
EXECUTE FUNCTION ${insertTriggerFunction}()`,
  ]
}

/**
 * Generate INSTEAD OF UPDATE trigger for a VIEW (PostgreSQL dialect).
 */
const generateUpdateTrigger = (
  viewName: string,
  baseTableName: string,
  baseFields: readonly string[]
): readonly string[] => {
  const updateTriggerFunction = `${viewName}_instead_of_update`
  const updateTrigger = `${viewName}_update_trigger`
  const updateSetList = baseFields
    .map((name) => `${quoteSqlIdentifier(name)} = NEW.${quoteSqlIdentifier(name)}`)
    .join(', ')

  return [
    `CREATE OR REPLACE FUNCTION ${updateTriggerFunction}()
RETURNS TRIGGER AS $$
BEGIN
  UPDATE ${baseTableName}
  SET ${updateSetList}
  WHERE id = OLD.id;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql`,
    `DROP TRIGGER IF EXISTS ${updateTrigger} ON ${viewName}`,
    `CREATE TRIGGER ${updateTrigger}
INSTEAD OF UPDATE ON ${viewName}
FOR EACH ROW
EXECUTE FUNCTION ${updateTriggerFunction}()`,
  ]
}

/**
 * Generate INSTEAD OF DELETE trigger for a VIEW (PostgreSQL dialect).
 */
const generateDeleteTrigger = (viewName: string, baseTableName: string): readonly string[] => {
  const deleteTriggerFunction = `${viewName}_instead_of_delete`
  const deleteTrigger = `${viewName}_delete_trigger`

  return [
    `CREATE OR REPLACE FUNCTION ${deleteTriggerFunction}()
RETURNS TRIGGER AS $$
BEGIN
  DELETE FROM ${baseTableName}
  WHERE id = OLD.id;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql`,
    `DROP TRIGGER IF EXISTS ${deleteTrigger} ON ${viewName}`,
    `CREATE TRIGGER ${deleteTrigger}
INSTEAD OF DELETE ON ${viewName}
FOR EACH ROW
EXECUTE FUNCTION ${deleteTriggerFunction}()`,
  ]
}

// ============================================================================
// SQLite dialect: INSTEAD OF triggers
// ============================================================================
//
// SQLite supports `CREATE TRIGGER … INSTEAD OF …` on views natively, but the
// trigger language is more restrictive than PostgreSQL's PL/pgSQL:
//
//   - No function wrapper. The body is a sequence of plain SQL statements
//     between `BEGIN` and `END;` — no `CREATE FUNCTION`, no `RETURNS TRIGGER`,
//     no `LANGUAGE` clause.
//   - No `OR REPLACE`. Use `DROP TRIGGER IF EXISTS` first, then `CREATE`.
//   - No `FOR EACH ROW` clause — INSTEAD OF triggers are row-level by default
//     (the only level SQLite supports for INSTEAD OF triggers).
//   - `NEW.<col>` / `OLD.<col>` row references work the same way they do in
//     PostgreSQL.
//
// Reference: https://www.sqlite.org/lang_createtrigger.html

/**
 * Generate INSTEAD OF INSERT trigger for a VIEW (SQLite dialect).
 *
 * SQLite triggers are statement-list bodies — no function wrapper — but the
 * redirect target (`*_base` table + writable column list) is identical to
 * the PostgreSQL form.
 */
const generateInsertTriggerSqlite = (
  viewName: string,
  baseTableName: string,
  baseFields: readonly string[],
  insertValues?: readonly string[]
): readonly string[] => {
  const triggerName = `${viewName}_insert_trigger`
  const insertFieldsList = baseFields.map((name) => quoteSqlIdentifier(name)).join(', ')
  const insertValuesList = (
    insertValues ?? baseFields.map((name) => `NEW.${quoteSqlIdentifier(name)}`)
  ).join(', ')

  return [
    `DROP TRIGGER IF EXISTS ${triggerName}`,
    `CREATE TRIGGER ${triggerName}
INSTEAD OF INSERT ON ${viewName}
BEGIN
  INSERT INTO ${baseTableName} (${insertFieldsList})
  VALUES (${insertValuesList});
END`,
  ]
}

/**
 * Generate INSTEAD OF UPDATE trigger for a VIEW (SQLite dialect).
 *
 * Redirects `UPDATE <view> SET col = ?` to `UPDATE <view>_base SET col = ?`
 * matched on the base row's id, exactly mirroring the PostgreSQL semantics.
 */
const generateUpdateTriggerSqlite = (
  viewName: string,
  baseTableName: string,
  baseFields: readonly string[]
): readonly string[] => {
  const triggerName = `${viewName}_update_trigger`
  const updateSetList = baseFields
    .map((name) => `${quoteSqlIdentifier(name)} = NEW.${quoteSqlIdentifier(name)}`)
    .join(', ')

  return [
    `DROP TRIGGER IF EXISTS ${triggerName}`,
    `CREATE TRIGGER ${triggerName}
INSTEAD OF UPDATE ON ${viewName}
BEGIN
  UPDATE ${baseTableName}
  SET ${updateSetList}
  WHERE id = OLD.id;
END`,
  ]
}

/**
 * Generate INSTEAD OF DELETE trigger for a VIEW (SQLite dialect).
 */
const generateDeleteTriggerSqlite = (
  viewName: string,
  baseTableName: string
): readonly string[] => {
  const triggerName = `${viewName}_delete_trigger`

  return [
    `DROP TRIGGER IF EXISTS ${triggerName}`,
    `CREATE TRIGGER ${triggerName}
INSTEAD OF DELETE ON ${viewName}
BEGIN
  DELETE FROM ${baseTableName}
  WHERE id = OLD.id;
END`,
  ]
}

/** What the triggers of one view write, and where. */
interface ViewWrite {
  readonly viewName: string
  readonly baseTableName: string
  readonly insertFields: readonly string[]
  /** One expression per insert field, in the same order. */
  readonly insertValues: readonly string[]
  readonly updateFields: readonly string[]
}

/**
 * Generate the three INSTEAD OF triggers of a VIEW, in the form its database
 * reads. PL/pgSQL is a syntax error on SQLite, so the engine takes the
 * PostgreSQL generators of this file through here.
 *
 * Dialect-aware:
 *
 * - **PostgreSQL** emits `CREATE OR REPLACE FUNCTION … LANGUAGE plpgsql`
 *   wrappers + `CREATE TRIGGER … EXECUTE FUNCTION` — the only way to attach
 *   a body to a PG trigger.
 *
 * - **SQLite** emits plain inline `CREATE TRIGGER … INSTEAD OF … BEGIN …
 *   END;` blocks. No function wrapper, no `OR REPLACE` (preceded by
 *   `DROP TRIGGER IF EXISTS` instead), no `FOR EACH ROW` clause (implicit on
 *   SQLite INSTEAD OF triggers). The trigger body is a plain statement list
 *   that references `NEW.<col>` / `OLD.<col>` exactly the way the PG bodies
 *   do — so the redirect target (`*_base` table + writable column list,
 *   matched on `id`) is identical between the two dialects.
 */
export const generateInsteadOfTriggers = (
  { viewName, baseTableName, insertFields, insertValues, updateFields }: ViewWrite,
  dialect: DatabaseDialect
): readonly string[] => {
  if (dialect === 'sqlite') {
    return [
      ...generateInsertTriggerSqlite(viewName, baseTableName, insertFields, insertValues),
      ...generateUpdateTriggerSqlite(viewName, baseTableName, updateFields),
      ...generateDeleteTriggerSqlite(viewName, baseTableName),
    ]
  }

  return [
    ...generateInsertTrigger(viewName, baseTableName, insertFields, insertValues),
    ...generateUpdateTrigger(viewName, baseTableName, updateFields),
    ...generateDeleteTrigger(viewName, baseTableName),
  ]
}
