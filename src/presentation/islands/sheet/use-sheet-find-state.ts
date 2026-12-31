/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Find and replace on the grid, run in the find chunk: the matches of what
 * is typed, how the find bar walks them, and the dialog's Find, Replace and
 * Replace all. Find runs over the document the reader already holds, with the
 * matcher the server's replace runs (`sheetMatchesOf`), so the count the bar
 * says is the count a Replace all reaches, and nothing is sent until a
 * replace. The matcher and the address helpers arrive in the kit
 * (`SheetFindOpen.kit`, from the engine chunk); this file imports no value the
 * island loads when it mounts. The open state and the marks the grid draws
 * stay in `use-sheet-find.ts`.
 */

import { useCallback, useEffect, useMemo, useState } from 'react'
import type { Batch } from './sheet-edits'
import type { SheetCursor } from './use-sheet-cursor'
import type { SheetFindKit, SheetFindOpen } from './use-sheet-find'
import type { SheetDocument } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-field-document'
import type {
  SheetFindQuery,
  SheetFindScope,
  SheetMatch,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-find-service'

/** Where the dialog searches: every sheet, the sheet shown, or a range of it. */
export type ReplaceScope = 'all' | 'sheet' | 'range'

/** What the dialog asks for: the query, the replacement, and where. */
export interface ReplaceRequest {
  readonly query: SheetFindQuery
  readonly replacement: string
  readonly scope: ReplaceScope
  readonly range: string
}

/** What a dialog action did: done, nothing to do, or a search too long to finish (nothing sent). */
export type Outcome = boolean | 'tooLong'

/** What the find bar and the dialog are handed. */
export interface SheetFind {
  readonly open: boolean
  /** Whether the reader may write: only then is there a Replace. */
  readonly writable: boolean
  readonly replacing: boolean
  readonly text: string
  /** The matches drawn, in reading order, and the one selected (from 0). */
  readonly shown: readonly SheetMatch[]
  readonly current: number
  /** The matches in hidden rows or columns, counted apart. */
  readonly hidden: number
  /** Whether the search took too long to finish: then it says so, never a count. */
  readonly tooLong: boolean
  readonly setText: (text: string) => void
  readonly step: (by: 1 | -1) => void
  /** Whether the engine chunk has loaded: until then the bar shows no count and finds nothing. */
  readonly ready: boolean
  readonly openFind: () => void
  readonly close: () => void
  readonly openReplace: () => void
  readonly closeReplace: () => void
  /** Whether a query's pattern may be run (`sheetBatchPrecheck` would take it). */
  readonly runnable: (query: SheetFindQuery) => boolean
  /** Select the next match after the active cell (at it, for the dialog's first Find); false when there is none. */
  readonly findNext: (request: ReplaceRequest, fromHere?: boolean) => Outcome
  /** Replace the match in the active cell; false when the active cell is no match. */
  readonly replaceOne: (request: ReplaceRequest) => Outcome
  /** Replace every match; false when there is none, and nothing is sent. */
  readonly replaceAll: (request: ReplaceRequest) => Outcome
}

/** What the find state reads: the open state's input, and the kit once the engine chunk is in. */
type SheetFindInput = SheetFindOpen['input'] & { readonly kit: SheetFindKit | undefined }

const isDrawn = (layout: SheetFindInput['layout'], match: SheetMatch): boolean =>
  layout.rows.indexOf(match.row) !== undefined && layout.columns.indexOf(match.column) !== undefined

/** A request's scope as a search names it, on the sheet shown. */
const scopeOf = (
  kit: Pick<SheetFindKit, 'rectangleOf'>,
  request: ReplaceRequest,
  sheet: string
): SheetFindScope | undefined => {
  if (request.scope === 'all') return { allSheets: true }
  if (request.scope === 'sheet') return { sheet }
  const range = kit.rectangleOf(request.range.trim().toUpperCase())
  return range === undefined ? undefined : { sheet, range }
}

/** The `findReplace` a request sends over `scope`. */
const replaceOperation = (request: ReplaceRequest, where: Record<string, unknown>): Batch => [
  {
    op: 'findReplace',
    ...where,
    find: request.query.find,
    replacement: request.replacement,
    ...(request.query.matchCase === true ? { matchCase: true } : {}),
    ...(request.query.matchEntireCell === true ? { matchEntireCell: true } : {}),
    ...(request.query.searchByRegex === true ? { searchByRegex: true } : {}),
    ...(request.query.includeFormulas === true ? { includeFormulas: true } : {}),
  } as Batch[number],
]

const whereOf = (request: ReplaceRequest, sheet: string): Record<string, unknown> => {
  if (request.scope === 'all') return { allSheets: true }
  if (request.scope === 'sheet') return { sheet }
  return { sheet, range: request.range.trim().toUpperCase() }
}

/** The kit before the engine chunk loads: nothing found, nothing refused, no range read. */
const NO_KIT: Pick<
  SheetFindKit,
  'matchesOf' | 'replacementsOf' | 'refusalOf' | 'addressOf' | 'rectangleOf'
> = {
  matchesOf: () => [],
  replacementsOf: () => ({ occurrences: 0, cells: 0 }),
  refusalOf: () => undefined,
  addressOf: () => '',
  rectangleOf: () => undefined,
}

const kitOf = (input: SheetFindInput): typeof NO_KIT => input.kit ?? NO_KIT

/** The matches the find bar walks, the hidden ones counted apart. */
function useFoundMatches(input: SheetFindInput, open: boolean, text: string) {
  const { document, sheet, layout } = input
  return useMemo(() => {
    if (!open || text === '') return { shown: [] as SheetMatch[], hidden: 0, tooLong: false }
    const all = kitOf(input).matchesOf(document, { find: text }, { sheet: sheet.id })
    if (all === 'over') return { shown: [] as SheetMatch[], hidden: 0, tooLong: true }
    const shown = all.filter((match) => isDrawn(layout, match))
    return { shown, hidden: all.length - shown.length, tooLong: false }
  }, [document, sheet.id, layout, open, text, input.kit])
}

/** Where a match sits in reading order across the document: its sheet's place, its row, its column. */
const orderOf = (document: SheetDocument, sheet: string, row: number, column: number) =>
  [document.sheets.findIndex((one) => one.id === sheet), row, column] as const

/** The first match after a place in reading order, wrapping to the first; none when there is none. */
const nextMatchAfter = (
  document: SheetDocument,
  found: readonly SheetMatch[],
  here: { readonly sheet: string; readonly row: number; readonly column: number },
  fromHere: boolean
): SheetMatch | undefined => {
  const [a, b, c] = orderOf(document, here.sheet, here.row, here.column)
  const after = (match: SheetMatch) => {
    const [x, y, z] = orderOf(document, match.sheet, match.row, match.column)
    return x > a || (x === a && (y > b || (y === b && (z > c || (fromHere && z === c)))))
  }
  return found.find(after) ?? found[0]
}

/** The dialog's Find, Replace and Replace all, over the document held. */
function useReplaceActions(
  input: SheetFindInput,
  selectMatch: (match: SheetMatch | undefined) => void
): Pick<SheetFind, 'findNext' | 'replaceOne' | 'replaceAll'> {
  const { document, sheet, cursor, words, submit } = input
  const replaceIn = (
    request: ReplaceRequest,
    where: Record<string, unknown>,
    scope: SheetFindScope
  ) => {
    const counts = kitOf(input).replacementsOf(document, request.query, scope)
    if (counts === 'over') return 'tooLong'
    if (counts.cells === 0) return false
    const saying = words('spreadsheet.replace.saved', {
      count: String(counts.occurrences),
      cells: String(counts.cells),
    })
    return submit(replaceOperation(request, where), saying)
  }
  return {
    findNext: (request, fromHere = false) => {
      const scope = scopeOf(kitOf(input), request, sheet.id)
      if (scope === undefined) return false
      const found = kitOf(input).matchesOf(document, request.query, scope)
      if (found === 'over') return 'tooLong'
      const here = { sheet: sheet.id, ...cursor.selection }
      const next = nextMatchAfter(document, found, here, fromHere)
      if (next === undefined) return false
      if (next.sheet !== sheet.id) input.show(next.sheet)
      selectMatch(next)
      return true
    },
    replaceOne: (request) => {
      const { row, column } = cursor.selection
      if (row === 0 || column === 0) return false
      const range = kitOf(input).addressOf({ row, column })
      const box = { top: row, bottom: row, left: column, right: column }
      return replaceIn(request, { sheet: sheet.id, range }, { sheet: sheet.id, range: box })
    },
    replaceAll: (request) => {
      const scope = scopeOf(kitOf(input), request, sheet.id)
      return scope !== undefined && replaceIn(request, whereOf(request, sheet.id), scope)
    },
  }
}

/** The first drawn match at or after the active cell, the find bar's first selection. */
const firstMatchFrom = (
  input: SheetFindInput,
  text: string
): { readonly index: number; readonly match: SheetMatch | undefined } => {
  const found =
    text === ''
      ? []
      : kitOf(input).matchesOf(input.document, { find: text }, { sheet: input.sheet.id })
  if (found === 'over') return { index: 0, match: undefined }
  const drawn = found.filter((match) => isDrawn(input.layout, match))
  const { row, column } = input.cursor.selection
  const at = drawn.findIndex(
    (match) => match.row > row || (match.row === row && match.column >= column)
  )
  const index = at === -1 ? 0 : at
  return { index, match: drawn[index] }
}

/** Selects a match's cell, the keyboard staying where it is. */
function useMatchSelection(cursor: SheetCursor) {
  const { select } = cursor
  return useCallback(
    (match: SheetMatch | undefined) => {
      if (match !== undefined) select({ row: match.row, column: match.column })
    },
    [select]
  )
}

/** The find bar's and the dialog's state, over the open state the island holds. */
export function useSheetFindState(base: SheetFindOpen): SheetFind {
  const input: SheetFindInput = { ...base.input, kit: base.kit }
  const { cursor } = input
  const [text, setTyped] = useState('')
  const [current, setCurrent] = useState(0)
  const { shown, hidden, tooLong } = useFoundMatches(input, base.open, text)
  const { setMarks } = base
  useEffect(() => setMarks(new Set(shown.map((match) => match.address))), [shown, setMarks])
  const selectMatch = useMatchSelection(cursor)
  const setText = (next: string) => {
    setTyped(next)
    const first = firstMatchFrom(input, next)
    setCurrent(first.index)
    selectMatch(first.match)
  }
  const step = (by: 1 | -1) => {
    if (shown.length === 0) return
    const next = (current + by + shown.length) % shown.length
    setCurrent(next)
    selectMatch(shown[next])
  }
  return {
    ...{ open: base.open, replacing: base.replacing, text, shown, current, hidden, tooLong },
    ...{ setText, step, writable: input.writable, ready: base.kit !== undefined },
    ...{ openFind: base.openFind, close: base.close, openReplace: base.openReplace },
    closeReplace: base.closeReplace,
    runnable: (query) =>
      kitOf(input).refusalOf({ op: 'findReplace', replacement: '', ...query }) === undefined,
    ...useReplaceActions(input, selectMatch),
  }
}
