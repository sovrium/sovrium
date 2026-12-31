/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { CELL_COLORS_COLUMN } from '@/domain/models/app/tables/cell-colors-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { updatedAtStampColumns } from '@/infrastructure/database/generators/trigger-generators'
import { shouldUseView } from '@/infrastructure/database/lookup/lookup-field-kinds'
import type { App } from '@/domain/models/app'

/**
 * How a single update learns the row it answers with.
 *
 * - `read-again`: the row is read by its id after the `UPDATE`, as every SQLite
 *   update did before; `RETURNING` reports the row before its `AFTER` triggers.
 * - `returning`: the `UPDATE … RETURNING` row is the answer. The update stamp,
 *   the one `AFTER UPDATE` trigger such a table has, is then written by the
 *   statement itself too (`stamps`), with the same `now` the trigger reads
 *   within that statement, so the row returned is the row stored.
 */
export type UpdateRowAnswer =
  | { readonly kind: 'read-again' }
  | { readonly kind: 'returning'; readonly stamps: readonly string[] }

const READ_AGAIN: UpdateRowAnswer = { kind: 'read-again' }

/**
 * PostgreSQL computes every column in `BEFORE` triggers, which `RETURNING`
 * reflects: its row is always the answer, and its stamp trigger writes it.
 */
export const RETURNING_AS_WRITTEN: UpdateRowAnswer = { kind: 'returning', stamps: [] }

/** A field a SQLite trigger computes: a stored formula on every write, an autonumber on insert. */
const COMPUTED_FIELD_TYPES: ReadonlySet<string> = new Set(['formula', 'autonumber'])

/**
 * Whether the row a SQLite update of `fields` writes into `tableName` can be
 * answered from its own `RETURNING`. It is read again when:
 *
 * - the table is unknown (no app, or not in it): nothing says what it computes;
 * - the table is view-backed (a lookup, rollup or count field): the row a
 *   reader sees comes from the view over `<table>_base`, not from the write;
 * - a field is a formula or an autonumber: a trigger computes its value (an
 *   autonumber's on insert only, but such a table is read again as ruled);
 * - the write sets the cell colours: the stamp trigger then fires only when
 *   they did not change, which the statement cannot know in advance;
 * - the write names a stamp column itself.
 *
 * Everything else a write stores is in its own `SET` (the values, the
 * authorship, the languages, the sheet summaries), and the other triggers on
 * such a table either refuse the write (`BEFORE`) or write other tables (the
 * search index): none changes the row.
 */
export const sqliteUpdateRowAnswer = (
  app: App | undefined,
  tableName: string,
  fields: Readonly<Record<string, unknown>>
): UpdateRowAnswer => {
  const table = app === undefined ? undefined : findTableByName(app.tables, tableName)
  if (table === undefined || shouldUseView(table)) return READ_AGAIN
  if (table.fields.some((field) => COMPUTED_FIELD_TYPES.has(field.type))) return READ_AGAIN
  const stamps = updatedAtStampColumns(table)
  const written = [CELL_COLORS_COLUMN, ...stamps]
  if (written.some((column) => Object.hasOwn(fields, column))) return READ_AGAIN
  return { kind: 'returning', stamps }
}
