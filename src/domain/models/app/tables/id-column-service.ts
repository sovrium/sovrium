/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/** Minimal shape this module needs of a field. */
interface NamedTypedField {
  readonly name: string
  readonly type: string
}

/** The intrinsic primary-key column the DDL layer adds unless told otherwise. */
const ID_COLUMN = 'id'

/**
 * Whether the table physically carries the intrinsic `id` column.
 *
 * It usually does — the DDL layer adds one automatically — but NOT when the
 * config declares a COMPOSITE primary key over other fields and no `id` field of
 * its own. Every structure in the command-palette search keys on `id`: the
 * SQLite FTS mirror stores it, the sync triggers read `new."id"`, and the
 * palette's own `SELECT id` reads it back.
 *
 * Getting this wrong would be far worse than a missing index. SQLite compiles a
 * trigger body when the triggering STATEMENT is prepared, not when the trigger
 * is created, so a trigger over a nonexistent `new."id"` is accepted quietly and
 * then fails every INSERT into that table with `no such column: new.id` — a
 * search accelerator would have broken writes.
 *
 * ## Why the rule is restated here rather than imported
 *
 * The authority is `needsAutomaticIdColumn` in
 * `infrastructure/database/table-operations/column-generators.ts`, and importing
 * it from the schema reconciler introduced a MODULE CYCLE that left
 * `INTRINSIC_ID_COLUMN` in its temporal dead zone at call time — every app with
 * tables died at boot with `ReferenceError: INTRINSIC_ID_COLUMN is not defined`.
 * The rule is three lines; the cycle was a startup crash. Parity with the
 * authority is pinned by a test rather than by an import — see
 * `infrastructure/database/schema/command-search-fts.test.ts`, which imports
 * both and asserts they agree.
 */
export const tableHasIdColumn = (table: {
  readonly fields: readonly NamedTypedField[]
  readonly primaryKey?: { readonly type?: string; readonly fields?: readonly string[] }
}): boolean => {
  if (table.fields.some((field) => field.name === ID_COLUMN)) return true
  const primaryKeyFields =
    table.primaryKey?.type === 'composite' ? (table.primaryKey.fields ?? []) : []
  // A composite key over other columns suppresses the automatic `id`; one that
  // includes `id` still gets it.
  return primaryKeyFields.length === 0 || primaryKeyFields.includes(ID_COLUMN)
}
