/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The workbook around the grid: which sheet is shown and how it is laid out,
 * the range selected, the header menu open, the tab being renamed, find and
 * the Format menu, and the context every gesture runs in
 * (`sheet-commands.ts`): showing a sheet, adding one, renaming one, going to
 * the address or the range typed in the Name box, collapsing a group (for a
 * reader who may not write, for her visit only) and showing hidden lines.
 */

import { useMemo, useState } from 'react'
import {
  columnLettersOf,
  positionOf,
  rangeOf,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-address-service'
import { headerHandlersOf, isCellPlace, type SheetCommandContext } from './sheet-commands'
import {
  contentOf,
  holdsFormula,
  lastUsedOf,
  nextSheetOf,
  type Batch,
  type Sheet,
} from './sheet-edits'
import { gridLayoutOf, groupKeyOf, layoutKeyOf, type GridLayout } from './sheet-grid-layout'
import { layoutItemsOf, type LineRun } from './sheet-layout-menus'
import { headerMenuOf } from './sheet-menus'
import { readTypedRange } from './sheet-range'
import { placeName, useSheetCursor } from './use-sheet-cursor'
import { useSheetFind, type SheetFindOpen } from './use-sheet-find'
import { useSheetFormat, type SheetFormat } from './use-sheet-format'
import { useSheetRange, type SheetRange } from './use-sheet-range'
import type { HeaderMenuState } from './sheet-header-menu'
import type { SheetBounds, SheetSelection } from './sheet-navigation'
import type { SheetWords } from './sheet-words'
import type { SheetCursor } from './use-sheet-cursor'
import type { SheetDocument } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-field-document'
import type { LineSpan } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-layout-copy-service'

export interface SheetWorkbookInput {
  readonly document: SheetDocument
  readonly writable: boolean
  readonly words: SheetWords
  readonly submit: (operations: Batch, saying?: string) => boolean
  /** Say something in the alert, or clear it (`undefined`). */
  readonly announce: (notice: string | undefined) => void
}

export interface SheetWorkbook {
  readonly context: SheetCommandContext | undefined
  readonly menu: HeaderMenuState | undefined
  readonly closeMenu: () => void
  readonly renaming: string | undefined
  readonly setRenaming: (id: string | undefined) => void
  readonly setPageRows: (rows: number) => void
  readonly show: (id: string) => void
  readonly add: () => void
  readonly rename: (id: string, name: string) => void
  readonly go: (address: string) => void
  /** What the Name box shows: the range selected, or the active place. */
  readonly name: string
  readonly find: SheetFindOpen
  readonly format: SheetFormat
  /** Collapse or expand a group from the gutter. */
  readonly toggleGroup: (
    axis: LineRun['axis'],
    group: LineSpan & { readonly collapsed: boolean }
  ) => void
  /** Show a hidden run again (a writer's button on the edge between headers). */
  readonly showLines: (axis: LineRun['axis'], span: LineSpan) => void
}

/** The content of the selected cell as stored: empty for a header or an empty cell. */
const storedAt = (sheet: Sheet | undefined, selection: SheetSelection, address: string): string =>
  sheet !== undefined && isCellPlace(selection) && Object.hasOwn(sheet.cells, address)
    ? contentOf(sheet.cells[address])
    : ''

/** The shown sheet's bounds, its last filled place computed once per sheet drawn. */
function useSheetBounds(sheet: Sheet | undefined, pageRows: number): SheetBounds {
  const { rowCount: rows, columnCount: columns } = sheet ?? { rowCount: 1, columnCount: 1 }
  const lastUsed = useMemo(() => (sheet === undefined ? undefined : lastUsedOf(sheet)), [sheet])
  return useMemo(() => ({ rows, columns, pageRows, lastUsed }), [rows, columns, pageRows, lastUsed])
}

/** The run of lines a header menu at `at` acts on: the run selected when it holds `at`, else that line. */
const runAt = (at: SheetSelection, range: SheetRange): LineRun => {
  const axis = at.row === 0 ? 'columns' : 'rows'
  const line = axis === 'rows' ? at.row : at.column
  const box = range.extended ? range.range : undefined
  const [first, last] =
    box === undefined
      ? [line, line]
      : axis === 'rows'
        ? [box.top, box.bottom]
        : [box.left, box.right]
  return line >= first && line <= last
    ? { axis, from: first, count: last - first + 1 }
    : { axis, from: line, count: 1 }
}

/** A reader's own collapse of the groups, for her visit. */
function useLocalCollapse(sheet: Sheet | undefined) {
  const [local, setLocal] = useState<ReadonlyMap<string, boolean>>(new Map())
  // Rebuilt when the layout changes, not when a cell does: the grid re-measures its axes on a new layout.
  const key = sheet === undefined ? undefined : layoutKeyOf(sheet)
  const layout = useMemo<GridLayout | undefined>(
    () => (sheet === undefined ? undefined : gridLayoutOf(sheet, local)),
    // The layout keys stand for the sheet: a cell edit makes a new sheet object with the same layout.
    [key, local]
  )
  const flip = (key: string, collapsed: boolean) => setLocal(new Map([...local, [key, collapsed]]))
  return { layout, flip }
}

/** The address or the range typed in the Name box, selected; a text that names neither, nothing. */
const goTo = (
  name: string,
  at: { readonly bounds: SheetBounds; readonly range: SheetRange; readonly cursor: SheetCursor }
): void => {
  const typed = readTypedRange(name, at.bounds)
  if (typed !== undefined) return at.range.selectRange(typed)
  const position = positionOf(name)
  if (position !== undefined) at.cursor.select({ ...position }, true)
}

/** What the grid's edges do: a writer collapses a group or shows hidden lines with a change, a reader collapses for herself. */
const layoutActionsOf = (context: {
  readonly writable: boolean
  readonly flip: (key: string, collapsed: boolean) => void
  readonly submit: (operations: Batch) => boolean
  readonly sheet: string
}): Pick<SheetWorkbook, 'toggleGroup' | 'showLines'> => ({
  toggleGroup: (axis, group) => {
    if (!context.writable) return context.flip(groupKeyOf(axis, group), !group.collapsed)
    const at = axis === 'rows' ? group.from : columnLettersOf(group.from)
    const change = { at, count: group.count, collapsed: !group.collapsed }
    void context.submit([
      { op: 'setGroupCollapsed', sheet: context.sheet, dimension: axis, ...change },
    ])
  },
  showLines: (axis, span) => {
    const op = axis === 'rows' ? 'showRows' : 'showColumns'
    const at = axis === 'rows' ? span.from : columnLettersOf(span.from)
    void context.submit([{ op, sheet: context.sheet, at, count: span.count } as Batch[number]])
  },
})

/** What the workbook draws before its document holds a sheet: nothing. */
const NO_SHEET: Sheet = { id: '', name: '', rowCount: 1, columnCount: 1, cells: {} }

/** The layout drawn while no sheet is shown, built once. */
const NO_LAYOUT: GridLayout = gridLayoutOf(NO_SHEET)

/** What the Name box shows: the range extended, or the active place. */
const nameOf = (range: SheetRange, address: string): string =>
  range.extended && range.range !== undefined ? rangeOf(range.range) : address

/** How a header's menu opens under it: its insert and delete items, then the layout items of its run. */
const menuOpenerOf =
  (context: {
    readonly sheet: Sheet
    readonly cursor: SheetCursor
    readonly announce: (notice: string | undefined) => void
    readonly range: SheetRange
    readonly layout: GridLayout
    readonly words: SheetWords
    readonly submit: (operations: Batch) => boolean
    readonly locked: boolean
    readonly setMenu: (menu: HeaderMenuState) => void
    readonly openResize: (run: LineRun) => void
  }) =>
  (element: HTMLElement, at: SheetSelection = context.cursor.selection): void => {
    const { sheet, words, submit } = context
    const box = element.getBoundingClientRect()
    context.announce(undefined)
    const items = layoutItemsOf(runAt(at, context.range), {
      ...{ sheet, layout: context.layout, words, submit, openResize: context.openResize },
    })
    const point = { x: box.left, y: box.bottom }
    context.setMenu(
      headerMenuOf(at, point, {
        sheet: sheet.id,
        words,
        submit,
        locked: context.locked,
        layout: items,
      })
    )
  }

/** The tabs' and the menu's actions: rename (never while a formula holds it), add, and close the menu. */
const tabActionsOf = (
  context: {
    readonly document: SheetDocument
    readonly locked: boolean
    readonly announce: (notice: string | undefined) => void
    readonly words: SheetWords
    readonly submit: (operations: Batch) => boolean
    readonly show: (id: string) => void
    readonly cursor: SheetCursor
  },
  state: {
    readonly setRenaming: (id: string | undefined) => void
    readonly setMenu: (menu: HeaderMenuState | undefined) => void
  }
): Pick<SheetWorkbook, 'setRenaming' | 'closeMenu' | 'add' | 'rename'> => ({
  // While the document holds a formula a sheet cannot be renamed: say so, open no box.
  setRenaming: (id) => {
    if (id !== undefined && context.locked) {
      context.announce(context.words('spreadsheet.refused.sheet-formula-references'))
    } else state.setRenaming(id)
  },
  closeMenu: () => {
    state.setMenu(undefined)
    context.cursor.refocus()
  },
  add: () => {
    const next = nextSheetOf(context.document)
    if (context.submit([{ op: 'addSheet', ...next }])) context.show(next.id)
  },
  // A name the batch refuses (characters, spaces, taken) is announced by its code, never sent.
  rename: (id, name) => void context.submit([{ op: 'renameSheet', sheet: id, name }]),
})

/** The sheet shown, its bounds and layout, the cursor and the range on it, and how to show another. */
function useShownSheet(document: SheetDocument, announce: (notice: string | undefined) => void) {
  const [activeId, setActiveId] = useState(document.sheets[0]?.id ?? '')
  const [pageRows, setPageRows] = useState(10)
  const sheet = document.sheets.find((one) => one.id === activeId) ?? document.sheets[0]
  const bounds = useSheetBounds(sheet, pageRows)
  const cursor = useSheetCursor(bounds)
  const { layout, flip } = useLocalCollapse(sheet)
  const range = useSheetRange(cursor, bounds, layout?.merges ?? [])
  const shown = sheet ?? NO_SHEET
  const show = (id: string) => {
    if (id !== sheet?.id) announce(undefined)
    setActiveId(id)
    cursor.select({ row: 1, column: 1 })
  }
  const drawn = layout ?? NO_LAYOUT
  return { sheet, shown, bounds, cursor, drawn, flip, range, show, setPageRows }
}

export function useSheetWorkbook(input: SheetWorkbookInput): SheetWorkbook {
  const { document, writable, words, submit, announce } = input
  const locked = useMemo(() => holdsFormula(document), [document])
  const [menu, setMenu] = useState<HeaderMenuState | undefined>(undefined)
  const [renaming, setRenaming] = useState<string | undefined>(undefined)
  const { sheet, shown, bounds, cursor, drawn, flip, range, show, setPageRows } = useShownSheet(
    document,
    announce
  )
  const address = placeName(cursor.selection)
  const stored = storedAt(sheet, cursor.selection, address)
  const find = useSheetFind({
    document,
    sheet: shown,
    layout: drawn,
    cursor,
    writable,
    words,
    show,
    submit,
  })
  const format = useSheetFormat({
    ...{ sheet: shown, at: cursor.selection, range: range.range, multi: range.multi },
    ...{ merges: drawn.merges, words, submit, refocus: cursor.refocus },
  })
  const context: SheetCommandContext | undefined = sheet && {
    ...{ sheet, address, stored, cursor, writable, bounds, submit, announce, range, layout: drawn },
    openFind: find.openFind,
    openReplace: find.openReplace,
    openMenuAt: menuOpenerOf({
      ...{ sheet, cursor, announce, range, layout: drawn, words, submit, locked, setMenu },
      openResize: format.openResize,
    }),
  }
  return {
    ...{ context, menu, renaming, setPageRows, show, find, format },
    name: nameOf(range, address),
    ...tabActionsOf(
      { document, locked, announce, words, submit, show, cursor },
      {
        setRenaming,
        setMenu,
      }
    ),
    go: (name) => goTo(name, { bounds, range, cursor }),
    ...layoutActionsOf({ writable, flip, submit, sheet: shown.id }),
  }
}

/** What the grid draws from: the layout, the selection and its range, the find marks, the edges and headers. */
export const gridDrawOf = (
  context: SheetCommandContext,
  workbook: SheetWorkbook,
  words: SheetWords
) => ({
  layout: context.layout,
  active: context.cursor.selection,
  range: context.range.range,
  extended: context.range.extended,
  marks: workbook.find.marks,
  edges: {
    ...{ words, onToggle: workbook.toggleGroup },
    onShowLines: context.writable ? workbook.showLines : undefined,
  },
  headersOf: headerHandlersOf(context, workbook.menu?.at),
})
