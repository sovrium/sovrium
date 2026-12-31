/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the island does with a gesture once it knows what it means: save the
 * typed text into the selected cell (when it changed) and move on, put the
 * cell back, select another place, or run what a key on the grid asked for.
 */

import { rangeOf } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-address-service'
import { typedCellBatch, type Batch, type Sheet } from './sheet-edits'
import { placeAfterMove, type GridLayout } from './sheet-grid-layout'
import {
  editorActionOf,
  keyActionOf,
  type SheetBounds,
  type SheetKeyAction,
  type SheetSelection,
} from './sheet-navigation'
import type { SheetCursor } from './use-sheet-cursor'
import type { SheetRange } from './use-sheet-range'
import type { KeyboardEvent } from 'react'

/** The island at the moment of a gesture. */
export interface SheetCommandContext {
  readonly sheet: Sheet
  readonly address: string
  /** The selected cell's content as stored (empty for a header). */
  readonly stored: string
  readonly cursor: SheetCursor
  readonly writable: boolean
  readonly bounds: SheetBounds
  readonly submit: (operations: Batch) => boolean
  /** Say something in the alert, or clear it (`undefined`). */
  readonly announce: (notice: string | undefined) => void
  /** Open a header's menu (the selected one's by default) under the element that holds it. */
  readonly openMenuAt: (element: HTMLElement, at?: SheetSelection) => void
  /** The range selected, anchored at the cursor's selection. */
  readonly range: SheetRange
  /** The sheet's layout as the grid draws it. */
  readonly layout: GridLayout
  /** Open the find bar; for a writer, the find and replace dialog. */
  readonly openFind: () => void
  readonly openReplace: () => void
}

export const isCellPlace = ({ row, column }: SheetSelection): boolean => row > 0 && column > 0

/** The place `down` rows and `right` columns from the selection, never onto a header. */
const stepFrom = (
  { row, column }: SheetSelection,
  down: number,
  right: number
): SheetSelection => ({
  row: Math.max(row + down, 1),
  column: Math.max(column + right, 1),
})

/** Save what was typed into the selected cell, when it changed; then select `then`, or stay. */
export function saveDraft(context: SheetCommandContext, then: SheetSelection | undefined): void {
  const { cursor, sheet, address, stored } = context
  const { draft, selection } = cursor
  if (isCellPlace(selection) && draft !== undefined && draft.text !== stored) {
    context.submit(typedCellBatch(sheet.id, address, draft.text))
  }
  if (then === undefined) cursor.setDraft(undefined)
  else cursor.select(then, true)
}

/** Save and go down: Enter in the Formula bar. */
export const saveDown = (context: SheetCommandContext): void =>
  saveDraft(context, stepFrom(context.cursor.selection, 1, 0))

/** Put the cell back as it was, and give the keyboard back to it. */
export function cancelDraft({ cursor }: SheetCommandContext): void {
  cursor.setDraft(undefined)
  cursor.refocus()
}

/** A key in a cell's editor: Enter and Tab save and move, Escape cancels. */
export function runEditorKey(
  context: SheetCommandContext,
  event: KeyboardEvent<HTMLInputElement>
): void {
  event.stopPropagation()
  const action = editorActionOf(event)
  if (action === undefined) return
  event.preventDefault()
  if (action.kind === 'cancel') cancelDraft(context)
  else saveDraft(context, stepFrom(context.cursor.selection, action.down, action.right))
}

/** A key on the grid, outside a cell's editor. */
export function runGridKey(context: SheetCommandContext, event: KeyboardEvent<HTMLElement>): void {
  const { cursor, writable, bounds, range } = context
  if (cursor.draft?.origin === 'cell') return
  const action = keyActionOf(event, {
    ...{ selection: cursor.selection, bounds, writable, stored: context.stored },
    focus: range.focus,
  })
  if (action === undefined) return
  event.preventDefault()
  const run = GRID_ACTIONS[action.kind] as (
    context: SheetCommandContext,
    action: never,
    event: KeyboardEvent<HTMLElement>
  ) => void
  run(context, action as never, event)
}

/** Empty the selected range in one change, or the selected cell. */
const clearSelection = (context: SheetCommandContext): void => {
  const { sheet, address, stored, range } = context
  if (range.multi && range.range !== undefined) {
    context.submit([{ op: 'clearRange', sheet: sheet.id, range: rangeOf(range.range) }])
  } else if (stored !== '') context.submit(typedCellBatch(sheet.id, address, ''))
}

type Action<K extends SheetKeyAction['kind']> = Extract<SheetKeyAction, { readonly kind: K }>

/** What each key action does on the grid. */
const GRID_ACTIONS: {
  readonly [K in SheetKeyAction['kind']]: (
    context: SheetCommandContext,
    action: Action<K>,
    event: KeyboardEvent<HTMLElement>
  ) => void
} = {
  menu: (context, _action, event) => context.openMenuAt(event.target as HTMLElement),
  move: (context, action) => {
    // The reader moves on: the alert clears.
    context.announce(undefined)
    context.cursor.select(placeAfterMove(context.layout, context.cursor.selection, action.to), true)
  },
  extend: (context, action) =>
    context.range.extend(placeAfterMove(context.layout, context.range.focus, action.to)),
  edit: (context, action) => context.cursor.begin(action.text, 'cell'),
  clear: clearSelection,
  all: (context) => context.range.selectAll(),
  find: (context) => context.openFind(),
  replace: (context) => context.openReplace(),
  collapse: (context) => context.range.collapse(),
}

/** A press on another place: what was typed is saved first. */
export function selectPlace(context: SheetCommandContext, to: SheetSelection): void {
  const { selection } = context.cursor
  context.range.collapse()
  if (to.row === selection.row && to.column === selection.column) return
  saveDraft(context, undefined)
  context.announce(undefined)
  context.cursor.select(to)
}

/** Whether a header lies in the run selected from a header. */
const inSelectedRun = (context: SheetCommandContext, at: SheetSelection): boolean => {
  const { range } = context
  const box = range.range
  if (!range.extended || box === undefined) return false
  return at.row === 0
    ? at.column >= box.left && at.column <= box.right
    : at.row >= box.top && at.row <= box.bottom
}

/**
 * What a header does: a press selects it, Shift with a press extends the run
 * selected to it, and a right press inside the run keeps the run, so its menu
 * acts on all of it.
 */
export const headerHandlersOf =
  (context: SheetCommandContext, menuAt: SheetSelection | undefined) => (at: SheetSelection) => ({
    onSelect: (event: { readonly button: number; readonly shiftKey: boolean }) => {
      if (event.button === 2 && inSelectedRun(context, at)) return
      if (event.shiftKey) context.range.extend(at)
      else selectPlace(context, at)
    },
    onMenu: context.writable
      ? (element: HTMLElement) => context.openMenuAt(element, at)
      : undefined,
    expanded: menuAt?.row === at.row && menuAt.column === at.column,
  })

/** A press on a cell: select it, or extend the range to it (Shift, or a drag). */
export function pressCell(context: SheetCommandContext, to: SheetSelection, extend: boolean): void {
  if (extend) context.range.extend(to)
  else selectPlace(context, to)
}
