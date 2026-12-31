/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `spreadsheet` SSR renderer: a record's `sheet` field, mounted as the
 * `spreadsheet` island for a reader of the field, or the sentence saying it is
 * not available or could not be read.
 *
 * The document arrives resolved for this reader (`_sheetDocument`, set by
 * `spreadsheet-document-resolver.ts`); a reader who may not read the record or
 * the field gets `_sheetUnavailable`, and a document that does not read as one
 * `_sheetUnreadable`: neither is handed to an island, so no cell of it reaches
 * the page. The island's props carry the served document, the record it
 * belongs to, the field's ceilings and `writable` only when the pass found the
 * reader may write the field.
 *
 * Under the island host the server draws the island's own frame with the
 * first sheet as a plain table, a cell's value as React text, never as
 * markup: what a reader without JavaScript, a print or find-in-page reads. It
 * is a table, not a grid, since nothing in it answers a key; the island's grid
 * replaces it. Only the cells in use are drawn, up to
 * {@link SERVER_TABLE_ROWS} rows and {@link SERVER_TABLE_COLUMNS} columns,
 * with a line saying so when the sheet holds more.
 */

import { resolveInterpreterString } from '@/domain/models/app/languages/translation-resolver'
import {
  columnLettersOf,
  positionOf,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-address-service'
import { sheetCellText } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-document-service'
import {
  firstDrawnLines,
  mergeWindowOf,
  undrawnSpansOf,
  type MergeWindow,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-drawn-window-service'
import {
  SHEET_DEFAULT_MAX_BYTES,
  SHEET_DEFAULT_MAX_CELLS,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-field'
import {
  openLayout,
  storedLayoutOf,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-layout-copy-service'
import { cn } from '@/presentation/design/class-merge'
import { SHEET_MENU, SHEET_TOOL_BUTTON } from '@/presentation/design/spreadsheet-default-classes'
import { engineDrawnClassesProp } from '@/presentation/render/props/engine-drawn-classes'
import { islandUiStrings } from './island-loading-label'
import type { ComponentDispatchConfig, ComponentRenderer } from './component-dispatch-config'
import type { SheetDocument } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-field-document'
import type { ReactElement } from 'react'

/** The words the server draws itself, in the page's language; never handed to the island. */
const SERVER_ONLY_KEYS: ReadonlySet<string> = new Set([
  'spreadsheet.unavailable',
  'spreadsheet.unavailableHint',
  'spreadsheet.unreadable',
  'spreadsheet.unreadableHint',
  'spreadsheet.partial',
])

/** The most rows and columns of the server's table: enough to fill the grid's box. */
const SERVER_TABLE_ROWS = 30
const SERVER_TABLE_COLUMNS = 26

type Sheet = SheetDocument['sheets'][number]
type Words = (key: string) => string

/** The cell's text: its value, or its formula as typed when it holds no value yet. */
const cellText = (cell: Sheet['cells'][string] | undefined): string => sheetCellText(cell)

/** A number is right-aligned in figures of one width, as in the grid. */
const cellClass = (cell: Sheet['cells'][string] | undefined): string =>
  typeof cell?.v === 'number' ? 'border px-2 py-1 text-right tabular-nums' : 'border px-2 py-1'

/**
 * The extent of the cells and merges in use, within the sheet; the lines of
 * it the table draws, one more than it shows to know whether the sheet holds
 * more; and the merges meeting the drawn window. Its work is the lines drawn
 * plus the sheet's spans, groups and merges, never the extent's lines.
 */
function drawnExtent(sheet: Sheet) {
  const layout = openLayout(storedLayoutOf(sheet))
  const used = Object.keys(sheet.cells).flatMap((address) => positionOf(address) ?? [])
  const corners = [
    ...used,
    ...layout.merges.map((merge) => ({ row: merge.bottom, column: merge.right })),
  ]
  const rows = Math.min(
    corners.reduce((most, position) => Math.max(most, position.row), 1),
    sheet.rowCount
  )
  const columns = Math.min(
    corners.reduce((most, position) => Math.max(most, position.column), 1),
    sheet.columnCount
  )
  const drawnRows = firstDrawnLines(undrawnSpansOf(layout.rows), rows, SERVER_TABLE_ROWS + 1)
  const drawnColumns = firstDrawnLines(
    undrawnSpansOf(layout.columns),
    columns,
    SERVER_TABLE_COLUMNS + 1
  )
  const shown = {
    rows: drawnRows.slice(0, SERVER_TABLE_ROWS),
    columns: drawnColumns.slice(0, SERVER_TABLE_COLUMNS),
  }
  return {
    ...shown,
    merges: mergeWindowOf(layout.merges, shown.rows, shown.columns),
    partial: drawnRows.length > SERVER_TABLE_ROWS || drawnColumns.length > SERVER_TABLE_COLUMNS,
  }
}

/** A cell's place among the merges: its spans when it anchors one, `covered` when one covers it. */
const mergePlaceOf = (
  extent: {
    readonly merges: MergeWindow
    readonly rows: readonly number[]
    readonly columns: readonly number[]
  },
  row: number,
  column: number
): 'covered' | { readonly rowSpan?: number; readonly colSpan?: number } => {
  const merge = extent.merges.holding(row, column)
  if (merge === undefined) return {}
  if (merge.top !== row || merge.left !== column) return 'covered'
  const rowSpan = extent.rows.filter((line) => line >= merge.top && line <= merge.bottom).length
  const colSpan = extent.columns.filter((line) => line >= merge.left && line <= merge.right).length
  return { ...(rowSpan > 1 ? { rowSpan } : {}), ...(colSpan > 1 ? { colSpan } : {}) }
}

/** One row of the table: its header, then each value in its cell, in its own direction. */
function tableRow(sheet: Sheet, row: number, extent: ReturnType<typeof drawnExtent>): ReactElement {
  return (
    <tr key={row}>
      <th
        scope="row"
        className="text-muted-foreground w-12 border px-2 py-1 font-medium"
      >
        {row}
      </th>
      {extent.columns.map((line) => {
        const column = columnLettersOf(line)
        const place = mergePlaceOf(extent, row, line)
        if (place === 'covered') return null
        const cell = sheet.cells[`${column}${row}`]
        return (
          <td
            key={column}
            dir="auto"
            {...place}
            className={cellClass(cell)}
          >
            {cellText(cell)}
          </td>
        )
      })}
    </tr>
  )
}

/** One sheet as a plain table: column headers, row headers, each value in its cell. */
function sheetTable(sheet: Sheet, extent: ReturnType<typeof drawnExtent>): ReactElement {
  const letters = extent.columns.map((line) => columnLettersOf(line))
  return (
    <table
      data-slot="spreadsheet-table"
      className="w-max table-fixed border-collapse text-sm"
    >
      <caption className="sr-only">{sheet.name}</caption>
      <thead>
        <tr>
          <td
            aria-hidden="true"
            className="w-12"
          />
          {letters.map((column) => (
            <th
              key={column}
              scope="col"
              className="text-muted-foreground w-28 border px-2 py-1 font-medium"
            >
              {column}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>{extent.rows.map((row) => tableRow(sheet, row, extent))}</tbody>
    </table>
  )
}

/**
 * The frame the island mounts, drawn from the start: a row the height of the
 * Formula bar, the table in a scrolling box the grid's size, a row the height
 * of the tabs and a line the height of the alert, so nothing moves when the
 * island replaces it.
 */
function servedFrame(sheet: Sheet, words: Words): ReactElement {
  const extent = drawnExtent(sheet)
  return (
    <div className="flex flex-col gap-2">
      <div
        aria-hidden="true"
        className="h-8"
      />
      <div
        data-slot="spreadsheet-table-scroll"
        className="h-96 overflow-auto rounded-lg border"
      >
        {sheetTable(sheet, extent)}
        {extent.partial && (
          <p className="text-muted-foreground px-2 py-1 text-xs">{words('spreadsheet.partial')}</p>
        )}
      </div>
      <div
        aria-hidden="true"
        className="h-9"
      />
      <div
        aria-hidden="true"
        className="min-h-5"
      />
    </div>
  )
}

/** The fact, then the way forward: the sheet is not available, or could not be opened. */
function withheld(unreadable: boolean, words: Words): ReactElement {
  const key = unreadable ? 'spreadsheet.unreadable' : 'spreadsheet.unavailable'
  return (
    <>
      <p className="text-sm">{words(key)}</p>
      <p className="text-muted-foreground text-xs">{words(`${key}Hint`)}</p>
    </>
  )
}

/** The ceilings of the sheet field a component names: its own, or the defaults. */
function fieldCeilings(config: ComponentDispatchConfig<'spreadsheet'>): {
  readonly maxCells: number
  readonly maxBytes: number
} {
  const { component, tables } = config
  const table = tables?.find((candidate) => candidate.name === component?.table)
  const field = table?.fields.find((candidate) => candidate.name === component?.field) as
    { readonly type: string; readonly maxCells?: number; readonly maxBytes?: number } | undefined
  const own: { readonly maxCells?: number; readonly maxBytes?: number } =
    field?.type === 'sheet' ? field : {}
  return {
    maxCells: own.maxCells ?? SHEET_DEFAULT_MAX_CELLS,
    maxBytes: own.maxBytes ?? SHEET_DEFAULT_MAX_BYTES,
  }
}

/** The tool buttons and the menus the sheet draws, each styled by its type's entry. */
const SHEET_PRIMITIVES = {
  button: { type: 'button', variant: 'ghost', recipe: SHEET_TOOL_BUTTON },
  menu: { type: 'context-menu', recipe: SHEET_MENU },
} as const

/** The island's props: the served document, the record and field it belongs to, the field's ceilings. */
function islandProps(
  config: ComponentDispatchConfig<'spreadsheet'>,
  document: SheetDocument
): Record<string, unknown> {
  const { component, rawProps, currentLang, languages } = config
  return {
    table: component?.table,
    recordId: rawProps?.['_sheetRecordId'],
    field: component?.field,
    document,
    ...fieldCeilings(config),
    ...(rawProps?.['_sheetWritable'] === true ? { writable: true } : {}),
    uiStrings: Object.fromEntries(
      Object.entries(islandUiStrings('spreadsheet', currentLang, languages) ?? {}).filter(
        ([key]) => !SERVER_ONLY_KEYS.has(key)
      )
    ),
    ...engineDrawnClassesProp(config.design, SHEET_PRIMITIVES),
  }
}

export const spreadsheetComponent: ComponentRenderer<'spreadsheet'> = (config) => {
  const { rawProps, elementProps, currentLang, languages } = config
  const document = rawProps?.['_sheetDocument'] as SheetDocument | undefined
  const [first] = document?.sheets ?? []
  const words: Words = (key) => resolveInterpreterString(key, currentLang, languages)
  return (
    <div
      data-component-type="spreadsheet"
      data-slot="spreadsheet"
      className={cn('overflow-auto', elementProps['className'] as string | undefined)}
    >
      {document === undefined || first === undefined ? (
        withheld(rawProps?.['_sheetUnreadable'] === true, words)
      ) : (
        <div
          data-island="spreadsheet"
          // The sheet keeps its record as it stands and saves as the reader types: the
          // page's navigation never draws the page again around it (`spa-nav-regions.ts`).
          data-holds-record=""
          data-island-props={JSON.stringify(islandProps(config, document))}
        >
          {servedFrame(first, words)}
        </div>
      )}
    </div>
  )
}
