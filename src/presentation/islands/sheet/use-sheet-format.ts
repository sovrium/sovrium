/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The Format menu of a writer's grid and the two dialogs the layout opens:
 * the merge warning, shown first when a merge would clear a cell holding
 * something, and the resize dialog a header menu opens. The dialogs are
 * drawn by a lazy chunk (`sheet-format-dialog.tsx`), which receives what this
 * hook holds and does as props. Closing either gives the keyboard back.
 */

import { useRef, useState, type RefObject } from 'react'
import {
  columnLettersOf,
  isInside,
  positionOf,
  rangeOf,
  type SheetRectangle,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-address-service'
import { formatMenuOf, type LineRun, type MergeHow } from './sheet-layout-menus'
import type { Batch, Sheet } from './sheet-edits'
import type { HeaderMenuState } from './sheet-header-menu'
import type { SheetSelection } from './sheet-navigation'
import type { SheetWords } from './sheet-words'

/** The dialog the layout opened: a merge to confirm, or lines to resize. */
export type FormatDialog =
  | { readonly kind: 'merge'; readonly how: MergeHow; readonly range: string }
  | { readonly kind: 'resize'; readonly run: LineRun }

export interface SheetFormat {
  readonly buttonRef: RefObject<HTMLButtonElement | null>
  readonly menu: HeaderMenuState | undefined
  readonly dialog: FormatDialog | undefined
  readonly openMenu: () => void
  readonly closeMenu: () => void
  readonly openResize: (run: LineRun) => void
  readonly closeDialog: () => void
  /** Send the merge the dialog confirmed. */
  readonly confirmMerge: () => void
  /** Send the size the resize dialog read; `null` for the default. */
  readonly resize: (size: number | null) => void
}

export interface SheetFormatInput {
  readonly sheet: Sheet
  readonly at: SheetSelection
  readonly range: SheetRectangle | undefined
  readonly multi: boolean
  readonly merges: readonly SheetRectangle[]
  readonly words: SheetWords
  readonly submit: (operations: Batch) => boolean
  /** Give the keyboard back to the grid. */
  readonly refocus: () => void
}

/** Whether a cell is the top-left cell of its piece of a merge of `range`. */
const isPieceAnchor = (
  at: { readonly row: number; readonly column: number },
  range: SheetRectangle,
  how: MergeHow
): boolean =>
  (how === 'vertically' || at.column === range.left) &&
  (how === 'horizontally' || at.row === range.top)

/** Whether a cell holds a value or a formula. */
const holds = (cell: Sheet['cells'][string]): boolean =>
  cell.f !== undefined || (cell.v !== undefined && cell.v !== null && cell.v !== '')

/** Whether a merge of `range` would clear a cell holding something: any cell of it but each piece's top-left one. */
const clearsSomething = (sheet: Sheet, range: SheetRectangle, how: MergeHow): boolean =>
  Object.entries(sheet.cells).some(([address, cell]) => {
    const at = positionOf(address)
    return (
      at !== undefined &&
      range !== undefined &&
      isInside(at, range) &&
      !isPieceAnchor(at, range, how) &&
      holds(cell)
    )
  })

export function useSheetFormat(input: SheetFormatInput): SheetFormat {
  const { sheet, range, words, submit } = input
  const buttonRef = useRef<HTMLButtonElement | null>(null)
  const [point, setPoint] = useState<{ readonly x: number; readonly y: number } | undefined>()
  const [dialog, setDialog] = useState<FormatDialog | undefined>()
  const mergeNow = (how: MergeHow, at: string) =>
    void submit([{ op: 'mergeCells', sheet: sheet.id, range: at, how }])
  const menu =
    point &&
    formatMenuOf(point, {
      ...{ at: input.at, range, multi: input.multi, merges: input.merges, words },
      merge: (how) => {
        if (range === undefined) return
        const at = rangeOf(range)
        if (clearsSomething(sheet, range, how)) setDialog({ kind: 'merge', how, range: at })
        else mergeNow(how, at)
      },
      unmerge: (at) => void submit([{ op: 'unmergeCells', sheet: sheet.id, range: at }]),
    })
  const closeDialog = () => {
    setDialog(undefined)
    input.refocus()
  }
  return {
    ...{ buttonRef, menu, dialog, closeDialog },
    openMenu: () => {
      const box = buttonRef.current?.getBoundingClientRect()
      setPoint(box === undefined ? { x: 0, y: 0 } : { x: box.left, y: box.bottom })
    },
    closeMenu: () => {
      setPoint(undefined)
      buttonRef.current?.focus()
    },
    openResize: (run) => setDialog({ kind: 'resize', run }),
    confirmMerge: () => {
      if (dialog?.kind === 'merge') mergeNow(dialog.how, dialog.range)
    },
    resize: (size) => {
      if (dialog?.kind !== 'resize') return
      const { run } = dialog
      const at = run.axis === 'rows' ? run.from : columnLettersOf(run.from)
      const op = run.axis === 'rows' ? 'resizeRows' : 'resizeColumns'
      void submit([{ op, sheet: sheet.id, at, count: run.count, size } as Batch[number]])
    },
  }
}
