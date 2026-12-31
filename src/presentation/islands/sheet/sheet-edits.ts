/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a person's gesture on the grid becomes: the batch of operations it
 * sends, and the document it shows before the server has answered.
 *
 * A batch is applied locally with the server's own module and ceilings
 * (`applySheetBatch`), so a batch the server would refuse is refused here,
 * before anything is sent and before the tab spends the work. Typed text is a
 * value, or a formula when it begins with `=`; it is never markup.
 */

import {
  columnLettersOf,
  positionOf,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-address-service'
import {
  applySheetBatch,
  isStructuralOperation,
  keepFormulasAsStored,
  type SheetBatchRefusal,
  type SheetLimits,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-batch-service'
import { sheetCellText } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-document-service'
import { sheetNameKey } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-name-validation'
import type * as SheetEngineChunk from './sheet-engine'
import type {
  SheetCell,
  SheetDocument,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-field-document'
import type { SheetOperation } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-field-operations'

export type Sheet = SheetDocument['sheets'][number]
export type Batch = readonly SheetOperation[]

/** A batch applied locally: the document shown, or the refusal the server would answer. */
export type LocalOutcome =
  { readonly kind: 'applied'; readonly document: SheetDocument } | SheetBatchRefusal

/** The engine chunk's engines: the layout engine and the find kit. */
export type SheetEngine = (typeof SheetEngineChunk)['SHEET_ENGINE']

/** The engine chunk's engines once loaded; none before, and a batch that needs them waits. */
let engine: SheetEngine | undefined
/** The engine chunk's load in flight, kept so every caller shares it; forgotten when it fails. */
let loading: Promise<SheetEngine> | undefined

/** The engines, when the engine chunk has loaded. */
export const engineNow = (): SheetEngine | undefined => engine

/**
 * Loads the engine chunk once: every caller shares the load in flight, and a
 * failed load is forgotten, so the next caller tries again.
 */
export const loadSheetEngine = (): Promise<SheetEngine> => {
  loading ??= import('./sheet-engine').then(
    (chunk) => {
      engine = chunk.SHEET_ENGINE
      return engine
    },
    (error: unknown) => {
      loading = undefined
      throw error
    }
  )
  return loading
}

/** `operations` applied on `document` with the server's module and ceilings. */
export const applyLocally = (
  document: SheetDocument,
  operations: Batch,
  limits: SheetLimits
): LocalOutcome => {
  const result = applySheetBatch(
    { ...document, edits: [] },
    operations,
    limits,
    keepFormulasAsStored,
    { find: engine?.find, layout: engine?.layout }
  )
  if (result.kind !== 'applied') return result
  const { version, sheets, settings } = result.document
  return {
    kind: 'applied',
    document: { version, sheets, ...(settings === undefined ? {} : { settings }) },
  }
}

/**
 * Whether the browser's spell checker marks what is typed: while the
 * document's spelling suggestions are on, and never in a formula.
 */
export const spellcheckOf = (document: SheetDocument, text: string): boolean =>
  document.settings?.spellcheck !== false && !text.startsWith('=')

/**
 * The range a clean-up dialog proposes for the selection: a column header's
 * column from row 1 to its last row holding a cell, a row header's row from
 * column A to its last column holding a cell, a cell the sheet's cells in use
 * (A1 to its last row and column holding a cell), an empty sheet A1.
 */
export const rangePrefillOf = (
  sheet: Sheet,
  at: { readonly row: number; readonly column: number }
): string => {
  const used = Object.keys(sheet.cells).flatMap((address) => positionOf(address) ?? [])
  const header = at.row === 0 ? 'column' : at.column === 0 ? 'row' : undefined
  const line = used.filter((place) =>
    header === 'column' ? place.column === at.column : header !== 'row' || place.row === at.row
  )
  const row = line.reduce((most, place) => Math.max(most, place.row), 1)
  const column = line.reduce((most, place) => Math.max(most, place.column), 1)
  const start = header === 'column' ? columnLettersOf(at.column) : 'A'
  const top = header === 'row' ? at.row : 1
  const end = `${header === 'column' ? start : columnLettersOf(column)}${header === 'row' ? top : row}`
  return `${start}${top}` === end ? end : `${start}${top}:${end}`
}

/**
 * Whether the document holds a formula: any sheet with a cell carrying its
 * own `f` key. While it does, rows, columns and cells cannot be moved nor
 * sheets renamed or deleted, so the editor shows that before it is met.
 */
export const holdsFormula = (document: SheetDocument): boolean =>
  document.sheets.some((sheet) =>
    Object.values(sheet.cells).some((cell) => Object.hasOwn(cell, 'f'))
  )

/** The largest row and the largest column holding a cell, from the sheet's own keys; none when empty. */
export const lastUsedOf = (
  sheet: Sheet
): { readonly row: number; readonly column: number } | undefined => {
  const used = Object.keys(sheet.cells).flatMap((address) => positionOf(address) ?? [])
  if (used.length === 0) return undefined
  return {
    row: Math.max(...used.map((place) => place.row)),
    column: Math.max(...used.map((place) => place.column)),
  }
}

/** Whether a batch only writes or clears cells, which a 409 lets the editor send again as it was. */
export const isContentOnly = (operations: Batch): boolean => !operations.some(isStructuralOperation)

/** What a cell shows in the formula bar: its formula as typed, otherwise its value. */
export const contentOf = (cell: SheetCell | undefined): string => {
  if (cell?.f !== undefined) return cell.f
  const value = cell?.v
  return value === undefined || value === null ? '' : String(value)
}

/** What a cell shows in the grid: its value as text, or its formula as typed when it holds no value. */
export const valueTextOf = (cell: SheetCell | undefined): string => sheetCellText(cell)

const NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)(e[+-]?\d+)?$/i

/** The batch writing typed `text` into one cell: a formula, a number, text, or emptied. */
export const typedCellBatch = (sheet: string, address: string, text: string): Batch => {
  if (text === '') return [{ op: 'clearRange', sheet, range: address }]
  const number = NUMBER.test(text.trim()) ? Number(text) : Number.NaN
  const input =
    text.startsWith('=') && text.length > 1
      ? { formula: text }
      : { value: Number.isFinite(number) ? number : text }
  return [{ op: 'setCells', sheet, cells: { [address]: input } }]
}

/** What a row header's menu offers, as the batch each sends. */
export const rowBatch = (
  sheet: string,
  row: number,
  action: 'above' | 'below' | 'delete'
): Batch => {
  if (action === 'delete') return [{ op: 'deleteRows', sheet, at: row, count: 1 }]
  return [{ op: 'insertRows', sheet, at: action === 'above' ? row : row + 1, count: 1 }]
}

/** What a column header's menu offers, as the batch each sends. */
export const columnBatch = (
  sheet: string,
  column: number,
  action: 'left' | 'right' | 'delete'
): Batch => {
  const at = columnLettersOf(action === 'right' ? column + 1 : column)
  if (action === 'delete') return [{ op: 'deleteColumns', sheet, at, count: 1 }]
  return [{ op: 'insertColumns', sheet, at, count: 1 }]
}

/** The next free `sheet<n>` id and `Sheet<n>` name, counting from the sheets the document holds. */
export const nextSheetOf = (
  document: SheetDocument
): { readonly id: string; readonly name: string } => {
  const ids = new Set(document.sheets.map((sheet) => sheet.id))
  const names = new Set(document.sheets.map((sheet) => sheetNameKey(sheet.name)))
  const free = (n: number): number =>
    ids.has(`sheet${n}`) || names.has(sheetNameKey(`Sheet${n}`)) ? free(n + 1) : n
  const n = free(document.sheets.length + 1)
  return { id: `sheet${n}`, name: `Sheet${n}` }
}

/** The document as stored after a batch the server took: the local result, overlaid with what it computed. */
export const storedAfter = (
  applied: SheetDocument,
  version: number,
  cells: Readonly<Record<string, Readonly<Record<string, SheetCell | null>>>>
): SheetDocument => ({
  ...applied,
  version,
  sheets: applied.sheets.map((sheet) => {
    if (!Object.hasOwn(cells, sheet.id)) return sheet
    const reached = cells[sheet.id] ?? {}
    const kept = Object.entries(sheet.cells).filter(([address]) => !Object.hasOwn(reached, address))
    const written = Object.entries(reached).filter(
      (entry): entry is [string, SheetCell] => entry[1] !== null
    )
    return { ...sheet, cells: Object.fromEntries([...kept, ...written]) }
  }),
})
