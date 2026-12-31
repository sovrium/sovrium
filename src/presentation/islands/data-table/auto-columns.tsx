/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { resolveColumnLabel } from '@/presentation/design/field-display'
import { readDisplayLabel } from '../runtime/record-display-label'
import { cellRendererOf } from './cell-renderer-registry'
import { buildButtonCellRenderer } from './cells/button-cell'
import { buildCellFieldOptions } from './cells/cell-field-options'
import { presentedTypeOf, typePlacementOf } from './cells/type-placement'
import { columnCompares, columnSortable } from './column-presentation'
import type { FieldMetaMap } from '../hooks/use-inline-editing'
import type { TableRecord } from '../runtime/types'
import type { DataTableCellContext, DataTableColumnDef } from './island/table-features'

/**
 * Columns the grid generates when the author declares none: one per field of
 * the bound table, or per key of the first row, each with the renderer its
 * field type asks for.
 */

/**
 * Builds a read-only cell renderer for an auto-generated column when the
 * field-type has a dedicated chrome (user pill, status pill, JSON preview,
 * …). Returns undefined when the field-type falls through to TanStack
 * Table's `String(value)` default — caller omits the `cell` key.
 */
function buildAutoCellRenderer(
  field: string,
  options: AutoColumnOptions
): ((ctx: DataTableCellContext) => React.ReactNode) | undefined {
  const { fieldMeta } = options
  // A button field is an action, not a readout — it takes precedence over the
  // value-rendering path below, which would render its (always absent) value.
  const buttonRenderer = buildButtonCellRenderer(field, options)
  if (buttonRenderer) return buttonRenderer

  const fieldType = presentedTypeOf(fieldMeta?.[field])
  if (!fieldType) return undefined
  const renderer = cellRendererOf(fieldType)
  if (!renderer) return undefined
  const fieldOptions = buildCellFieldOptions(
    fieldMeta?.[field],
    options.locale,
    resolveColumnLabel(undefined, fieldMeta?.[field]?.label, field)
  )
  return ({ getValue, row }: DataTableCellContext) =>
    renderer({ value: readDisplayLabel(row.original, field) ?? getValue(), fieldOptions })
}

/**
 * Shared options for the two auto-column generators. Bundled rather than
 * passed positionally because the pair already sat at the four-parameter cap.
 *
 * `tableName` is what lets an automation button in an auto-generated column
 * address its own invoke endpoint.
 */
export interface AutoColumnOptions {
  /**
   * The active page locale (`<html lang>` ← `meta.lang`), so a generated
   * column's dates read like a declared column's on the same page.
   */
  readonly locale: string
  readonly fieldMeta?: FieldMetaMap
  readonly tableName?: string
  /** Re-reads the rows after a button run that may have written to one. */
  readonly onButtonInvoked?: () => void
  /** The keys the bound endpoint orders by, when its answer names them (`sortKeys`). */
  readonly sortKeys?: readonly string[] | undefined
}

/**
 * A generated column's meta: its field and its type's placement. A generated
 * column never edits in place: editing is declared per column (`editable`).
 */
function autoColumnMeta(
  field: string,
  meta: FieldMetaMap[string] | undefined
): DataTableColumnDef['meta'] {
  return { field, ...typePlacementOf(undefined, presentedTypeOf(meta)) }
}

function buildAutoColumn(field: string, options: AutoColumnOptions): DataTableColumnDef {
  const cellRenderer = buildAutoCellRenderer(field, options)
  // A button column's header is the button's own label — `ship_button` is a
  // config identifier, not something to show a reader. Otherwise the field's
  // declared `label`, then the name made readable (`unit_price` → `Unit Price`).
  const meta = options.fieldMeta?.[field]
  const header = meta?.button?.label ?? resolveColumnLabel(undefined, meta?.label, field)
  return {
    accessorKey: field,
    header,
    enableSorting: columnSortable({ field }, options.fieldMeta, header, options.sortKeys),
    enableColumnFilter: columnCompares({ field }, options.fieldMeta),
    meta: autoColumnMeta(field, meta),
    ...(cellRenderer && { cell: cellRenderer }),
  } satisfies DataTableColumnDef
}

/**
 * The read envelope's two timestamps, typed as the system date fields they
 * are. A reader who may read no field of the table is handed only the
 * envelope, and without a type these columns printed the stored ISO instant
 * rather than a date in the page language.
 */
const ENVELOPE_TIMESTAMP_META: FieldMetaMap = {
  createdAt: { type: 'created-at', readOnly: true },
  updatedAt: { type: 'updated-at', readOnly: true },
}

/**
 * The reader's own read state a row of a table tracking reading carries: never
 * a column there, since the row's unread marker is how the reader sees it. On
 * a table that does not track reading, a key so named is a field or a count of
 * its own, and keeps its column. (Spelled here rather than imported: the
 * domain module holding the name is a schema this island must not load.)
 */
const READER_STATE_KEY = 'unread'

/**
 * Auto-generates column defs from record keys when no explicit columns provided
 */
export function autoGenerateColumns(
  records: readonly TableRecord[],
  baseOptions: AutoColumnOptions,
  tracksReading = false
): readonly DataTableColumnDef[] {
  const firstRecord = records[0]
  if (!firstRecord) return []
  const options = {
    ...baseOptions,
    fieldMeta: { ...ENVELOPE_TIMESTAMP_META, ...baseOptions.fieldMeta },
  }
  // Record keys come from the database, and a button field has no column
  // there — so append the table's button fields, which would otherwise never
  // reach this path at all.
  const buttonFields = Object.keys(options.fieldMeta ?? {}).filter(
    (name) => options.fieldMeta?.[name]?.button && !(name in firstRecord)
  )
  const keys = Object.keys(firstRecord).filter((key) => !tracksReading || key !== READER_STATE_KEY)
  return [...keys, ...buttonFields].map((key) => buildAutoColumn(key, options))
}

/**
 * Auto-generates column defs from table field names when no records are available.
 * Used as a fallback when the table is empty and no explicit columns are configured.
 */
export function autoGenerateColumnsFromFields(
  fields: readonly string[],
  options: AutoColumnOptions
): readonly DataTableColumnDef[] {
  return fields.map((field) => buildAutoColumn(field, options))
}
