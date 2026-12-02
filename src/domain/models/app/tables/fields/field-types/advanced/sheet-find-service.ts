/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Find and replace in a sheet document: which text a cell is searched by,
 * how it searches (`sheet-find-pattern-service.ts`), the matches it finds, and the
 * `findReplace` operation applied to a batch's working copy.
 *
 * A pattern is judged by the one shape check every author's pattern goes
 * through (no back-reference, no look-around, at most 256
 * characters) before it is compiled, and refused when it matches an empty
 * text. The replace is charged before it runs for what it reads
 * (`sheet-batch-service.ts`), and for what it writes as it writes it: one
 * unit for every 32 characters appended to a text it builds, taken before
 * the characters are appended, so no text grows past the units that paid for
 * it. The editor in the browser finds with {@link sheetMatchesOf} over the
 * document it holds, so the count it shows is the count a replace reaches.
 * Pure for its callers: no I/O, no Effect.
 */

import {
  isInside,
  positionOf,
  type SheetPosition,
  type SheetRectangle,
} from './sheet-address-service'
import { typedPieceOf } from './sheet-clean-up-service'
import {
  searchBudgetOf,
  searcherOf,
  sheetFindRefusalOf,
  sheetPatternProgramSize,
  type SheetFindQuery,
  type SheetFound,
  type SheetSearcher,
} from './sheet-find-pattern-service'
import {
  addressOfKey,
  cellsOf,
  isRefusal,
  keysInside,
  reach,
  rectangleOn,
  refuse,
  workingSheetOf,
  type SheetBatchRefusal,
  type SheetFindEngine,
  type WorkingCopy,
  type WorkingSheet,
} from './sheet-working-copy-service'
import type { SheetCell, SheetDocument } from './sheet-field-document'
import type { SheetOperation } from './sheet-field-operations'

/* eslint-disable functional/immutable-data, functional/no-expression-statements, functional/no-let, functional/no-loop-statements, functional/prefer-immutable-types, no-restricted-syntax -- matches are walked once with the expression's own index, and a replace changes the batch's one working copy in place (see sheet-working-copy-service.ts) */

type FindReplace = Extract<SheetOperation, { readonly op: 'findReplace' }>

/** The characters of text a unit of a replace's work writes. */
const CHARACTERS_PER_UNIT = 32

/** How a cell is searched: by its text, by a number's or a switch's text, by its formula, or by a formula's value. */
type Searched =
  | { readonly kind: 'text' | 'typed' | 'formula'; readonly text: string }
  | { readonly kind: 'value'; readonly text: string }

/**
 * The text a cell is searched by: a text value; a number's plain text, a
 * boolean as TRUE or FALSE; a formula's text after its `=` when formulas are
 * searched, its value otherwise (found, never replaced); none for an empty cell.
 */
const searchedOf = (cell: SheetCell, includeFormulas: boolean): Searched | undefined => {
  if (cell.f !== undefined && includeFormulas) return { kind: 'formula', text: cell.f.slice(1) }
  const value = cell.v
  if (value === undefined || value === null || value === '') return undefined
  const kind = cell.f === undefined ? (typeof value === 'string' ? 'text' : 'typed') : 'value'
  const text = typeof value === 'boolean' ? (value ? 'TRUE' : 'FALSE') : String(value)
  return { kind, text }
}

export { sheetFindRefusalOf, type SheetFindQuery }

/** The most steps one find in the editor takes over every text it searches: what a Replace all could spend. */
export const SHEET_FIND_MOST_STEPS = 500_000 * CHARACTERS_PER_UNIT

/** The matches of a search in `text`, its steps taken from the find's one budget; `over` once it is spent. */
const countIn = (
  searcher: SheetSearcher,
  text: string,
  take: (steps: number) => boolean
): number | 'over' => {
  const found = searcher.find(text, take)
  return found === 'over' ? 'over' : found.length
}

/** A budget of `steps`, each take drawn from it, refused once it would run out. */
const budgetOf = (steps: number): ((taken: number) => boolean) => {
  let left = steps
  return (taken) => {
    if (taken > left) return false
    left -= taken
    return true
  }
}

/** One cell a search found: its sheet, its address, how many matches, and whether a replace changes it. */
export interface SheetMatch {
  readonly sheet: string
  readonly address: string
  readonly row: number
  readonly column: number
  readonly count: number
  readonly replaceable: boolean
}

/** Where a search looks: every sheet, one sheet, or a range of it. */
export type SheetFindScope =
  | { readonly allSheets: true }
  | { readonly sheet: string; readonly range?: SheetRectangle | undefined }

type Sheet = SheetDocument['sheets'][number]

const inside = (position: SheetPosition, box: SheetRectangle | undefined): boolean =>
  box === undefined || isInside(position, box)

const matchesOnSheet = (
  sheet: Sheet,
  query: SheetFindQuery,
  search: { readonly searcher: SheetSearcher; readonly take: (steps: number) => boolean },
  box: SheetRectangle | undefined
): SheetMatch[] | 'over' => {
  const found: SheetMatch[] = []
  for (const [address, cell] of Object.entries(sheet.cells)) {
    const position = positionOf(address)
    if (position === undefined || !inside(position, box)) continue
    const searched = searchedOf(cell, query.includeFormulas === true)
    const count = searched === undefined ? 0 : countIn(search.searcher, searched.text, search.take)
    if (count === 'over') return 'over'
    if (count === 0) continue
    found.push({
      ...{ sheet: sheet.id, address, row: position.row, column: position.column, count },
      replaceable: searched?.kind !== 'value',
    })
  }
  return found.toSorted((left, right) => left.row - right.row || left.column - right.column)
}

/**
 * Every cell a search finds in a document, sheet by sheet in tab order, row
 * by row, left to right: what the editor's find counts and marks, read from
 * the document it already holds. None for a pattern that cannot be run;
 * `over` when the search would take more than {@link SHEET_FIND_MOST_STEPS}
 * steps, never a count it did not finish.
 */
export const sheetMatchesOf = (
  document: SheetDocument,
  query: SheetFindQuery,
  scope: SheetFindScope
): readonly SheetMatch[] | 'over' => {
  const searcher = searcherOf(query)
  if (searcher === undefined) return []
  const sheets =
    'allSheets' in scope
      ? document.sheets
      : document.sheets.filter((sheet) => sheet.id === scope.sheet)
  const box = 'allSheets' in scope ? undefined : scope.range
  const search = { searcher, take: budgetOf(SHEET_FIND_MOST_STEPS) }
  const found: SheetMatch[] = []
  for (const sheet of sheets) {
    const onSheet = matchesOnSheet(sheet, query, search, box)
    if (onSheet === 'over') return 'over'
    found.push(...onSheet)
  }
  return found
}

/**
 * What a replace changes in a document, as the status line says it: the
 * occurrences replaced and the cells they are in. A formula found by its
 * value is never counted, since it is never replaced.
 */
export const replacementsOf = (
  document: SheetDocument,
  query: SheetFindQuery,
  scope: SheetFindScope
): { readonly occurrences: number; readonly cells: number } | 'over' => {
  const found = sheetMatchesOf(document, query, scope)
  if (found === 'over') return 'over'
  return found
    .filter((match) => match.replaceable)
    .reduce(
      (total, match) => ({
        occurrences: total.occurrences + match.count,
        cells: total.cells + 1,
      }),
      { occurrences: 0, cells: 0 }
    )
}

// ─── The replacement ────────────────────────────────────────────────────────

/** A replacement read once: literal pieces, and the capture groups it names. */
export type ReplacementPart =
  | string
  | { readonly group: number | string }
  | { readonly whole: true }
  | { readonly before: true }
  | { readonly after: true }

/** One `$` token of a replacement at `at`, read as JavaScript's `replace` reads it; none when it names nothing. */
const tokenAt = (
  text: string,
  at: number,
  groups: number,
  named: boolean
): { readonly part: ReplacementPart; readonly length: number } | undefined => {
  const next = text[at + 1] ?? ''
  const fixed = FIXED_TOKENS[next]
  if (fixed !== undefined) return { part: fixed, length: 2 }
  const end = next === '<' && named ? text.indexOf('>', at + 2) : -1
  if (end !== -1) return { part: { group: text.slice(at + 2, end) }, length: end - at + 1 }
  return numberedGroupAt(text, at, groups)
}

/** The `$` tokens that name no group: `$$`, `$&`, a match's text before it and after it. */
const FIXED_TOKENS: Readonly<Record<string, ReplacementPart>> = {
  $: '$',
  '&': { whole: true },
  '`': { before: true },
  "'": { after: true },
}

/** `$1` to `$99` at `at`, two digits when that group exists, else one; none when no group is named. */
const numberedGroupAt = (
  text: string,
  at: number,
  groups: number
): { readonly part: ReplacementPart; readonly length: number } | undefined => {
  const digits = /^\d{1,2}/.exec(text.slice(at + 1, at + 3))?.[0] ?? ''
  const two = Number(digits)
  if (digits.length === 2 && two >= 1 && two <= groups) return { part: { group: two }, length: 3 }
  const one = Number(digits.slice(0, 1))
  return digits !== '' && one >= 1 && one <= groups
    ? { part: { group: one }, length: 2 }
    : undefined
}

/** A replacement read into its parts: literal text, or with a pattern the groups it names. */
export const replacementPartsOf = (
  replacement: string,
  searcher: SheetSearcher,
  pattern: boolean
): readonly ReplacementPart[] => {
  if (!pattern) return [replacement]
  const { groups, named } = searcher
  const parts: ReplacementPart[] = []
  let literal = ''
  for (let at = 0; at < replacement.length;) {
    const token = replacement[at] === '$' ? tokenAt(replacement, at, groups, named) : undefined
    if (token === undefined) {
      literal += replacement[at]
      at += 1
      continue
    }
    if (literal !== '') parts.push(literal)
    literal = ''
    parts.push(token.part)
    at += token.length
  }
  if (literal !== '') parts.push(literal)
  return parts
}

/** One part of a replacement, for one match of `text`. */
const partText = (part: ReplacementPart, match: SheetFound, text: string): string => {
  if (typeof part === 'string') return part
  if ('whole' in part) return text.slice(match.index, match.end)
  if ('before' in part) return text.slice(0, match.index)
  if ('after' in part) return text.slice(match.end)
  return typeof part.group === 'number'
    ? (match.captures[part.group] ?? '')
    : (match.named[part.group] ?? '')
}

/** A text being built, charged as it grows: `take` answers whether `units` more may be spent. */
interface ChargedText {
  readonly parts: string[]
  length: number
  units: number
}

/** Appends `piece` when the units it needs could be taken, before it is appended. */
const appended = (built: ChargedText, piece: string, take: (units: number) => boolean): boolean => {
  if (piece.length === 0) return true
  const length = built.length + piece.length
  const units = Math.ceil(length / CHARACTERS_PER_UNIT) - built.units
  if (units > 0 && !take(units)) return false
  built.units += units
  built.length = length
  built.parts.push(piece)
  return true
}

/** What replacing in one text gives: nothing found, the new text, or the units ran out. */
export type ReplacedText =
  | { readonly kind: 'none' }
  | { readonly kind: 'replaced'; readonly text: string; readonly count: number }
  | { readonly kind: 'over' }

/**
 * Every match of `expression` in `text` replaced, left to right, without
 * overlap; each piece of the text built is charged before it is appended
 * (`take`), and the build stops at the first piece the units cannot pay for.
 * `seen`, when given, records the longest text built.
 */
export const replacedTextOf = (
  text: string,
  matches: readonly SheetFound[],
  parts: readonly ReplacementPart[],
  charge: { readonly take: (units: number) => boolean; readonly seen?: { longest: number } }
): ReplacedText => {
  const { take, seen } = charge
  const built: ChargedText = { parts: [], length: 0, units: 0 }
  let last = 0
  for (const match of matches) {
    if (!appended(built, text.slice(last, match.index), take)) return { kind: 'over' }
    for (const part of parts) {
      if (!appended(built, partText(part, match, text), take)) return { kind: 'over' }
    }
    last = match.end
    if (seen !== undefined) seen.longest = Math.max(seen.longest, built.length)
  }
  const count = matches.length
  if (count === 0) return { kind: 'none' }
  if (!appended(built, text.slice(last), take)) return { kind: 'over' }
  if (seen !== undefined) seen.longest = Math.max(seen.longest, built.length)
  return { kind: 'replaced', text: built.parts.join(''), count }
}

/** The cell a replaced text becomes: a text still a text, a number or a switch typed again, a formula rewritten. */
const replacedCellOf = (kind: Searched['kind'], text: string): SheetCell | undefined => {
  if (kind === 'formula') return { f: `=${text}` }
  if (text === '') return undefined
  return { v: kind === 'typed' ? typedPieceOf(text) : text }
}

/** The sheets a replace searches, in tab order, or the refusal of a sheet the document lacks. */
const sheetsOf = (
  copy: WorkingCopy,
  op: FindReplace
): readonly WorkingSheet[] | SheetBatchRefusal => {
  if (op.sheet === undefined) return copy.sheets
  const sheet = workingSheetOf(copy, op.sheet)
  return sheet === undefined
    ? refuse(`The document has no sheet with the id "${op.sheet}"`, 'sheet-not-found')
    : [sheet]
}

/** The refusal of a replace whose texts would pass what a batch may reach, at the cell named. */
const overRefusal = (sheet: WorkingSheet, key: number): SheetBatchRefusal =>
  refuse(
    `A batch may reach at most 500000 cells; the replacements of this one would pass it at cell ${sheet.id}!${addressOfKey(key)}, each ${CHARACTERS_PER_UNIT} characters written counting one`,
    'sheet-max-work'
  )

/** The refusal of searches whose passes after a text's first would pass what a batch may reach, at the cell named. */
const searchOverRefusal = (sheet: WorkingSheet, key: number): SheetBatchRefusal =>
  refuse(
    `A batch may reach at most 500000 cells; the searches of this one would pass it at cell ${sheet.id}!${addressOfKey(key)}, each ${CHARACTERS_PER_UNIT} steps of a search past its first pass over a text counting one`,
    'sheet-max-work'
  )

/**
 * The steps of one text's search: its first pass, `(L + 1) × P`, paid by the
 * precheck; every step past it drawn, 32 to a unit, from what is left of the
 * batch's work (the budget the writes draw from), each unit taken before its
 * steps are spent.
 */
const searchTakeOf = (
  copy: WorkingCopy,
  searcher: SheetSearcher,
  text: string
): ((steps: number) => boolean) => {
  const firstPass = searchBudgetOf(searcher, text)
  let credit = 0
  return (steps) => {
    if (credit === 0 && firstPass(steps)) return true
    if (credit < steps) {
      const units = Math.ceil((steps - credit) / CHARACTERS_PER_UNIT)
      if (units > copy.replaceUnits) return false
      copy.replaceUnits -= units
      credit += units * CHARACTERS_PER_UNIT
    }
    credit -= steps
    return true
  }
}

/** A replace over one sheet: the cells of its scope, row by row, never its empty area. */
const replaceOnSheet = (
  copy: WorkingCopy,
  sheet: WorkingSheet,
  search: {
    readonly op: FindReplace
    readonly searcher: SheetSearcher
    readonly parts: readonly ReplacementPart[]
  },
  box: SheetRectangle | undefined
): SheetBatchRefusal | undefined => {
  const cells = cellsOf(sheet)
  const keys = (box === undefined ? [...cells.keys()] : keysInside(cells, box)).toSorted(
    (left, right) => left - right
  )
  const take = (units: number) => {
    if (units > copy.replaceUnits) return false
    copy.replaceUnits -= units
    return true
  }
  const written: number[] = []
  for (const key of keys) {
    const searched = searchedOf(cells.get(key)!, search.op.includeFormulas === true)
    if (searched === undefined || searched.kind === 'value') continue
    const found = search.searcher.find(
      searched.text,
      searchTakeOf(copy, search.searcher, searched.text)
    )
    if (found === 'over') return searchOverRefusal(sheet, key)
    const replaced = replacedTextOf(searched.text, found, search.parts, { take })
    if (replaced.kind === 'over') return overRefusal(sheet, key)
    if (replaced.kind === 'none' || replaced.text === searched.text) continue
    copy.grown += Math.max(0, replaced.text.length - searched.text.length)
    const cell = replacedCellOf(searched.kind, replaced.text)
    if (cell === undefined) cells.delete(key)
    else cells.set(key, cell)
    written.push(key)
  }
  reach(copy, sheet.id, written)
  return undefined
}

/**
 * A `findReplace` applied to the batch's working copy: every match in its
 * scope replaced. A text stays a text, a number or a boolean matched is typed
 * again from its new text, a formula is rewritten when formulas are searched
 * and computed again with the batch; a formula found by its value is never
 * replaced.
 */
export const applyFindReplace = (
  copy: WorkingCopy,
  op: FindReplace
): SheetBatchRefusal | undefined => {
  const refused = sheetFindRefusalOf(op)
  if (refused !== undefined) return refused
  const searcher = searcherOf(op)!
  const sheets = sheetsOf(copy, op)
  if (isRefusal(sheets)) return sheets
  const box =
    op.range === undefined || sheets[0] === undefined ? undefined : rectangleOn(sheets[0], op.range)
  if (box !== undefined && isRefusal(box)) return box
  const parts = replacementPartsOf(op.replacement, searcher, op.searchByRegex === true)
  for (const sheet of sheets) {
    const done = replaceOnSheet(copy, sheet, { op, searcher, parts }, box)
    if (done !== undefined) return done
  }
  return undefined
}

/** The find engine the server passes to every batch: the matcher's refusal, size and replace. */
export const SHEET_FIND_ENGINE: SheetFindEngine = {
  refusalOf: sheetFindRefusalOf,
  programSize: sheetPatternProgramSize,
  replace: applyFindReplace,
}

/** What the editor's find chunk hands the island: the engine, and the find's own counts. */
export const SHEET_FIND_KIT = { ...SHEET_FIND_ENGINE, matchesOf: sheetMatchesOf, replacementsOf }
