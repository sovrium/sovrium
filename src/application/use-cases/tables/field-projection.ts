/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  belongsToOrganizations,
  ORGANIZATION_COLUMN,
} from '@/domain/models/app/auth/organizations-service'
import { tableControls } from '@/domain/models/app/pages/record-control-service'
import { CELL_COLORS_COLUMN } from '@/domain/models/app/tables/cell-colors-service'
import { SHEET_SUMMARIES_COLUMN } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-document-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { writeOnlyFieldNames } from '@/domain/models/app/tables/write-only-field-service'
import { SELECTABLE_SYSTEM_FIELDS } from './list-helpers'
import type { App } from '@/domain/models/app'

/**
 * Turn a `?fields=` selection into the column list a `SELECT` may name.
 *
 * Field selection is a projected select list, not an in-memory trim applied
 * after `SELECT *` (where the whole row arrives either way, so nothing has to
 * decide whether a requested name is addressable). A projected list has no such slack: naming a
 * column that does not exist on the read relation is a hard database error, and
 * omitting one the response pipeline needs is a silent wrong answer. Both
 * decisions live here.
 */

type SchemaField = {
  readonly name?: unknown
  readonly type?: unknown
  readonly relationType?: unknown
}

/**
 * Columns that must be projected whatever the caller asked for.
 *
 * `id` is the envelope's identity, the junction key the many-to-many read joins
 * on, and the key the `_aiCompute` status projection is built against. The two
 * timestamps sit at the ROOT of the envelope beside it — and their absence does
 * NOT raise: `transformRecord` falls back to `new Date().toISOString()`, so a
 * missed force-include here surfaces as a plausible-looking WRONG timestamp on
 * every row rather than as an error.
 *
 * Deliberately snake_case: these are raw column names, not the camelCase the
 * envelope publishes.
 */
const ALWAYS_PROJECTED = ['id', 'created_at', 'updated_at'] as const

/**
 * Optional system columns — projected when the table actually has them.
 *
 * Unlike {@link ALWAYS_PROJECTED} these are not created for every table:
 * `created_by` / `updated_by` / `deleted_by` exist only when the table declares
 * the matching authorship field, and `deleted_at` only when it is soft-delete
 * capable. Emitting `SELECT "created_by"` against a table without one is a hard
 * error, which is why the list is resolved against the live catalog in the
 * infrastructure layer rather than assumed here.
 */
const OPTIONAL_SYSTEM_COLUMNS = [
  'created_by',
  'updated_by',
  'deleted_by',
  'deleted_at',
  // A table keeping hand colours: read back as `_cellColors`, never as a field.
  CELL_COLORS_COLUMN,
  // A table holding a sheet: each sheet field is listed as the summary recorded here.
  SHEET_SUMMARIES_COLUMN,
] as const

/**
 * Whether a declared field is addressable on the relation a list reads.
 *
 * Three field shapes have no column there and must be STRIPPED rather than
 * force-included:
 *
 *   - `many-to-many` — its values live in a junction table and are supplied
 *     afterwards by `enrichRecordsWithManyToMany`;
 *   - `one-to-many` — the foreign key is on the RELATED table;
 *   - `button` — a UI-only action that stores nothing.
 *
 * ⚠️ `shouldCreateDatabaseColumn` is the neighbouring trap and must NOT be used
 * as this predicate. It agrees on those three but also returns `false` for
 * `count` — and `count`, like `lookup` and `rollup`, is a correlated expression
 * inside the VIEW that `shouldUseView` puts in front of the base table. Those
 * ARE columns on the relation being read, so excluding them would silently drop
 * data the caller explicitly asked for. The question here is "addressable on
 * the READ RELATION", not "backed by a stored base column".
 */
const isProjectableField = (field: SchemaField): boolean => {
  if (field.type === 'button') return false
  if (
    field.type === 'relationship' &&
    (field.relationType === 'one-to-many' || field.relationType === 'many-to-many')
  ) {
    return false
  }
  return true
}

/**
 * Whether an answer of `table` carries blocks judged on the whole stored row,
 * whatever fields were asked: a control's verdict (`_disabled`, judged on
 * fields the reader may not even read), what its business rules lock
 * (`_locks`), and which write-only fields hold a value (`_writeOnly`). Such a
 * table is read whole, and the answer still carries only the fields asked.
 */
const judgesWholeRow = (app: App, tableName: string): boolean =>
  (app.tables?.find((table) => table.name === tableName)?.rules ?? []).length > 0 ||
  writeOnlyFieldNames(app, tableName).length > 0 ||
  tableControls(app, tableName).length > 0

/**
 * The columns a projected list should name, or `undefined` for `SELECT *`.
 *
 * `undefined` is returned whenever the projection cannot be adjudicated —
 * no `fields` selection, a table this app does not declare, or one whose
 * answer judges blocks on the whole row ({@link judgesWholeRow}). Falling back to
 * the whole row is the only safe reading: `export-handlers` and the MCP tool
 * call both list with no `fields` and expect every column.
 *
 * `groupBy` levels are force-included so a page row always carries the value
 * its group header names, even when `fields` leaves the grouped column out.
 *
 * The optional system columns are appended as CANDIDATES; the infrastructure
 * layer intersects the whole list with the live catalog before it reaches a
 * select list, so a table lacking one simply does not get it.
 */
export const buildProjectionColumns = (config: {
  readonly app: App
  readonly tableName: string
  readonly fields?: string
  readonly groupBy?: string
}): readonly string[] | undefined => {
  const { app, tableName, fields, groupBy } = config
  if (!fields) return undefined

  const table = findTableByName(app.tables, tableName)
  if (!table || judgesWholeRow(app, tableName)) return undefined

  const projectable = new Set(
    table.fields.filter((field) => isProjectableField(field)).map((field) => field.name)
  )

  const named = (value: string | undefined): readonly string[] =>
    (value ?? '')
      .split(',')
      .map((name) => name.trim())
      .filter((name) => name.length > 0 && !SELECTABLE_SYSTEM_FIELDS.has(name))
      .filter((name) => projectable.has(name))

  return [
    ...new Set([
      ...ALWAYS_PROJECTED,
      ...named(fields),
      ...named(groupBy),
      ...OPTIONAL_SYSTEM_COLUMNS,
      // What staff and a job serving every organisation read a customer's record by.
      ...(belongsToOrganizations(app, tableName) ? [ORGANIZATION_COLUMN] : []),
    ]),
  ]
}
