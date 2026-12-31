/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Where a key moves the selection on the grid. Row 0 is the row of column
 * headers and column 0 the column of row headers, so the arrows reach the
 * headers, whose menus open from the keyboard; the corner between them is
 * never selected.
 */

/** The selected place: a cell (row and column from 1), or a header (0 on the other axis). */
export interface SheetSelection {
  readonly row: number
  readonly column: number
}

/** The sheet's size, how many rows a page of the grid shows, and its last filled place. */
export interface SheetBounds {
  readonly rows: number
  readonly columns: number
  readonly pageRows: number
  /** The largest row and the largest column holding a cell; none on an empty sheet. */
  readonly lastUsed?: SheetSelection | undefined
}

const clamp = (value: number, low: number, high: number): number =>
  Math.min(Math.max(value, low), high)

/** `selection` held inside the sheet, off the corner. */
export const withinSheet = (selection: SheetSelection, bounds: SheetBounds): SheetSelection => {
  const row = clamp(selection.row, 0, bounds.rows)
  const column = clamp(selection.column, 0, bounds.columns)
  return row === 0 && column === 0 ? { row: 0, column: 1 } : { row, column }
}

/**
 * Where `key` moves `selection`, or `undefined` when it is not a key that
 * moves: the arrows, Home and End (with Ctrl or ⌘, the sheet's first cell and
 * its last filled one), PageUp and PageDown.
 */
export function movedBy(
  key: string,
  selection: SheetSelection,
  bounds: SheetBounds,
  toEdge: boolean
): SheetSelection | undefined {
  const { row, column } = selection
  const moves: Readonly<Record<string, SheetSelection>> = {
    ArrowUp: { row: toEdge ? 1 : row - 1, column },
    ArrowDown: { row: toEdge ? bounds.rows : row + 1, column },
    ArrowLeft: { row, column: toEdge ? 1 : column - 1 },
    ArrowRight: { row, column: toEdge ? bounds.columns : column + 1 },
    Home: toEdge ? { row: 1, column: 1 } : { row, column: 1 },
    End: toEdge ? (bounds.lastUsed ?? { row: 1, column: 1 }) : { row, column: bounds.columns },
    PageUp: { row: Math.max(row - bounds.pageRows, 1), column },
    PageDown: { row: row + bounds.pageRows, column },
  }
  const moved = Object.hasOwn(moves, key) ? moves[key] : undefined
  return moved === undefined ? undefined : withinSheet(moved, bounds)
}

/** Whether a key press types a character into a cell: one printable character, no shortcut. */
export const typesCharacter = (event: {
  readonly key: string
  readonly ctrlKey: boolean
  readonly metaKey: boolean
  readonly altKey: boolean
}): boolean => event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey

/** The modifier keys and the key of one press, as a keyboard event carries them. */
export interface KeyPress {
  readonly key: string
  readonly shiftKey: boolean
  readonly ctrlKey: boolean
  readonly metaKey: boolean
  readonly altKey: boolean
}

/** What a key on the grid does: open a header's menu, move, start editing, or empty the cell. */
export type SheetKeyAction =
  | { readonly kind: 'menu' }
  | { readonly kind: 'move'; readonly to: SheetSelection }
  | { readonly kind: 'extend'; readonly to: SheetSelection }
  | { readonly kind: 'edit'; readonly text: string }
  | { readonly kind: 'clear' }
  | { readonly kind: 'all' }
  | { readonly kind: 'find' }
  | { readonly kind: 'replace' }
  | { readonly kind: 'collapse' }

/** What the grid knows when a key is pressed: where, how big, and whether its reader writes. */
export interface KeyContext {
  readonly selection: SheetSelection
  readonly bounds: SheetBounds
  readonly writable: boolean
  /** The selected cell's content, which Enter and F2 start editing from. */
  readonly stored: string
  /** Where the selected range ends, which Shift and an arrow extend from; the selection when nothing is extended. */
  readonly focus?: SheetSelection
}

/** Ctrl (⌘ on macOS) with A, F or H: the whole sheet, find, and a writer's find and replace. */
const shortcutAction = (press: KeyPress, writable: boolean): SheetKeyAction | undefined => {
  if (!(press.ctrlKey || press.metaKey) || press.altKey) return undefined
  const key = press.key.toLowerCase()
  if (key === 'a' && !press.shiftKey) return { kind: 'all' }
  if (key === 'f' && !press.shiftKey) return { kind: 'find' }
  return key === 'h' && writable ? { kind: 'replace' } : undefined
}

/** Shift with an arrow extends the range from its focus; with Ctrl or ⌘, to the sheet's edge. */
const extendAction = (press: KeyPress, context: KeyContext): SheetKeyAction | undefined => {
  if (!press.shiftKey || !press.key.startsWith('Arrow')) return undefined
  const from = context.focus ?? context.selection
  const to = movedBy(press.key, from, context.bounds, press.ctrlKey || press.metaKey)
  return to === undefined || to.row === 0 || to.column === 0 ? undefined : { kind: 'extend', to }
}

const MENU_KEYS: ReadonlySet<string> = new Set(['Enter', ' ', 'ArrowDown', 'ContextMenu'])

/** On a header, a writer's Enter, Space, ArrowDown, Shift+F10 or menu key opens its menu. */
const headerAction = (press: KeyPress, context: KeyContext): SheetKeyAction | undefined =>
  context.writable && (MENU_KEYS.has(press.key) || (press.key === 'F10' && press.shiftKey))
    ? { kind: 'menu' }
    : undefined

/** On a cell: a reader's Enter goes down; a writer's Enter or F2 edits, Delete empties, a character replaces. */
function cellAction(press: KeyPress, context: KeyContext): SheetKeyAction | undefined {
  const { selection, bounds, writable, stored } = context
  if (!writable) {
    if (press.key !== 'Enter') return undefined
    return { kind: 'move', to: withinSheet({ ...selection, row: selection.row + 1 }, bounds) }
  }
  if (press.key === 'Enter' || press.key === 'F2') return { kind: 'edit', text: stored }
  if (press.key === 'Delete' || press.key === 'Backspace') return { kind: 'clear' }
  return typesCharacter(press) ? { kind: 'edit', text: press.key } : undefined
}

/** What `press` does on the grid, or `undefined` when the grid leaves it to the browser (Tab). */
export function keyActionOf(press: KeyPress, context: KeyContext): SheetKeyAction | undefined {
  const { selection, bounds } = context
  const shortcut = shortcutAction(press, context.writable) ?? extendAction(press, context)
  if (shortcut !== undefined) return shortcut
  if (press.key === 'Escape') return { kind: 'collapse' }
  const onHeader = selection.row === 0 || selection.column === 0
  const menu = onHeader ? headerAction(press, context) : undefined
  if (menu !== undefined) return menu
  const to = movedBy(press.key, selection, bounds, press.ctrlKey || press.metaKey)
  if (to !== undefined) return { kind: 'move', to }
  return onHeader ? undefined : cellAction(press, context)
}

/** What a key does in a cell's editor: save and move (Enter down, Tab right, Shift back), or cancel. */
export type EditorKeyAction =
  | { readonly kind: 'save'; readonly down: number; readonly right: number }
  | { readonly kind: 'cancel' }

export function editorActionOf(press: KeyPress): EditorKeyAction | undefined {
  const back = press.shiftKey ? -1 : 1
  if (press.key === 'Enter') return { kind: 'save', down: back, right: 0 }
  if (press.key === 'Tab') return { kind: 'save', down: 0, right: back }
  return press.key === 'Escape' ? { kind: 'cancel' } : undefined
}

/**
 * The item a key moves the focus to, from the item at `at` of `count`: the
 * arrows move one and wrap, Home and End go to either end; `undefined` for a
 * key that moves nothing.
 */
export function menuItemAfter(key: string, at: number, count: number): number | undefined {
  const last = count - 1
  if (key === 'ArrowDown') return at >= last ? 0 : at + 1
  if (key === 'ArrowUp') return at <= 0 ? last : at - 1
  if (key === 'Home') return 0
  return key === 'End' ? last : undefined
}
