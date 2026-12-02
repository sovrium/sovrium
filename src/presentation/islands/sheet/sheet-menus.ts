/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a header's menu offers: a row header inserts a row above or below it,
 * or deletes it; a column header inserts a column left or right of it, or
 * deletes it. Each item sends its one-operation batch.
 */

import { columnLettersOf } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-address-service'
import { columnBatch, rowBatch, type Batch } from './sheet-edits'
import type { HeaderMenuItem, HeaderMenuState } from './sheet-header-menu'
import type { SheetSelection } from './sheet-navigation'
import type { SheetWords } from './sheet-words'

/** The menu of the header at `at` (row 0 a column header, column 0 a row header), opened at a point. */
export function headerMenuOf(
  at: SheetSelection,
  point: { readonly x: number; readonly y: number },
  context: {
    readonly sheet: string
    readonly words: SheetWords
    readonly submit: (operations: Batch) => boolean
    /** Whether the document holds a formula: the insert and delete items are then shown unavailable, and why. */
    readonly locked?: boolean
    /** The layout items for the line or the run selected, which the lock never holds. */
    readonly layout?: readonly HeaderMenuItem[]
  }
): HeaderMenuState {
  const { sheet, words, submit, locked = false } = context
  const lock = locked ? { disabled: true } : {}
  // The layout items come after the inserts and before the destructive delete, which stays last.
  const menu = (label: string, items: readonly HeaderMenuItem[]): HeaderMenuState => {
    const offered = items.map((item) => ({ ...item, ...lock }))
    const kept = offered.filter((item) => item.variant !== 'destructive')
    const destructive = offered.filter((item) => item.variant === 'destructive')
    return {
      ...point,
      at,
      label,
      items: [...kept, ...(context.layout ?? []), ...destructive],
      ...(locked ? { note: words('spreadsheet.formulaLock') } : {}),
    }
  }
  if (at.row === 0) {
    const run = (action: 'left' | 'right' | 'delete') => () =>
      void submit(columnBatch(sheet, at.column, action))
    return menu(words('spreadsheet.columnMenu', { column: columnLettersOf(at.column) }), [
      { label: words('spreadsheet.insertColumnLeft'), run: run('left') },
      { label: words('spreadsheet.insertColumnRight'), run: run('right') },
      { label: words('spreadsheet.deleteColumn'), run: run('delete'), variant: 'destructive' },
    ])
  }
  const run = (action: 'above' | 'below' | 'delete') => () =>
    void submit(rowBatch(sheet, at.row, action))
  return menu(words('spreadsheet.rowMenu', { row: String(at.row) }), [
    { label: words('spreadsheet.insertRowAbove'), run: run('above') },
    { label: words('spreadsheet.insertRowBelow'), run: run('below') },
    { label: words('spreadsheet.deleteRow'), run: run('delete'), variant: 'destructive' },
  ])
}

/** A point, a box's size, or the window's. */
interface Extent {
  readonly width: number
  readonly height: number
}

/**
 * Where a menu of `size` opened at `point` is drawn so all of it stays inside
 * a window of `viewport`, 8 px from each edge.
 */
export const sheetMenuPlacement = (
  point: { readonly x: number; readonly y: number },
  size: Extent,
  viewport: Extent
): { readonly x: number; readonly y: number } => ({
  x: Math.max(8, Math.min(point.x, viewport.width - size.width - 8)),
  y: Math.max(8, Math.min(point.y, viewport.height - size.height - 8)),
})

/** The four clean-up tools of the Data menu, then goal seek, in its order. */
export const SHEET_TOOLS = ['split', 'dedupe', 'trim', 'randomize', 'goal'] as const

export type SheetTool = (typeof SHEET_TOOLS)[number]

/**
 * The Data menu, opened at a point: the four clean-up tools and goal seek,
 * each opening its dialog, then, under a separator, the Spelling suggestions switch, which
 * says whether the document's suggestions are on and leaves the menu open.
 */
export function dataMenuOf(
  at: SheetSelection,
  point: { readonly x: number; readonly y: number },
  context: {
    readonly words: SheetWords
    readonly spellcheck: boolean
    readonly open: (tool: SheetTool) => void
    readonly toggleSpelling: () => void
  }
): HeaderMenuState {
  const { words } = context
  return {
    ...point,
    at,
    label: words('spreadsheet.data'),
    items: [
      ...SHEET_TOOLS.map((tool) => ({
        label: words(`spreadsheet.data.${tool}`),
        run: () => context.open(tool),
      })),
      {
        label: words('spreadsheet.data.spelling'),
        run: context.toggleSpelling,
        checked: context.spellcheck,
        separated: true,
      },
    ],
  }
}
