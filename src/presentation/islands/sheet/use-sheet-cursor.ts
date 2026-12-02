/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where the reader is on a sheet and what she is typing: the selected place,
 * the text of a cell being edited (in the cell or in the Formula bar), and
 * the turn that hands the keyboard back to the grid.
 *
 * Saving typed text is the island's: this hook only says what was typed where.
 */

import { useCallback, useState } from 'react'
import { flushSync } from 'react-dom'
import { columnLettersOf } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-address-service'
import { withinSheet, type SheetBounds, type SheetSelection } from './sheet-navigation'

/** Text being typed into the selected cell, and where it is typed. */
export interface CellDraft {
  readonly text: string
  readonly origin: 'cell' | 'bar'
}

/** What the Name box shows for a place: a cell's address, a column's letters, a row's number. */
export const placeName = ({ row, column }: SheetSelection): string => {
  if (row === 0) return columnLettersOf(column)
  if (column === 0) return String(row)
  return `${columnLettersOf(column)}${row}`
}

export interface SheetCursor {
  readonly selection: SheetSelection
  readonly draft: CellDraft | undefined
  readonly focusTurn: number
  /** Select a place; `focus` hands it the keyboard too. */
  readonly select: (to: SheetSelection, focus?: boolean) => void
  /** Start typing into the selected cell, in the cell (synchronously, so the next key lands) or the bar. */
  readonly begin: (text: string, origin: CellDraft['origin']) => void
  readonly setDraft: (draft: CellDraft | undefined) => void
  /** Give the keyboard back to the selected place. */
  readonly refocus: () => void
}

export function useSheetCursor(bounds: SheetBounds): SheetCursor {
  const [selection, setSelection] = useState<SheetSelection>({ row: 1, column: 1 })
  const [draft, setDraft] = useState<CellDraft | undefined>(undefined)
  const [focusTurn, setFocusTurn] = useState(0)

  const select = useCallback(
    (to: SheetSelection, focus = false) => {
      setSelection(withinSheet(to, bounds))
      setDraft(undefined)
      if (focus) setFocusTurn((turn) => turn + 1)
    },
    [bounds]
  )

  const begin = useCallback((text: string, origin: CellDraft['origin']) => {
    if (origin === 'cell') flushSync(() => setDraft({ text, origin }))
    else setDraft({ text, origin })
  }, [])

  const refocus = useCallback(() => setFocusTurn((turn) => turn + 1), [])

  return { selection, draft, focusTurn, select, begin, setDraft, refocus }
}
