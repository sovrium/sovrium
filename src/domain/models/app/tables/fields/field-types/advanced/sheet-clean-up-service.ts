/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The clean-up operations of a batch, applied to its working copy in place
 * (`sheet-working-copy-service.ts`): a text split at a separator into the
 * cells to its right, duplicate rows removed, whitespace trimmed, rows put in
 * the order a seed decides; and the document's settings changed.
 *
 * Each operation is charged before the batch starts (`sheet-batch-service.ts`),
 * and walks only the cells its range holds, never its empty area (the shuffle
 * walks every row of its range, which its charge counts). Text is read in one
 * pass, never by a pattern that could backtrack; a separator is cut at as a
 * literal string. Every check is made before the first cell is written, so a
 * refused operation leaves the working copy as it found it.
 *
 * The editor in the browser applies batches with this module too, and reads
 * from it what the status line says after a clean-up ({@link duplicateRowsOf},
 * {@link trimmedCellsOf}) and how many columns a split needs
 * ({@link splitColumnsOf}). Pure for its callers: no I/O, no Effect.
 */

import {
  columnLettersOf,
  columnNumberOf,
  rectangleOf,
  type SheetRectangle,
} from './sheet-address-service'
import { rangeHoldsMergeRefusal } from './sheet-layout-reading-service'
import {
  addressOfKey,
  cellsOf,
  columnOfKey,
  holdsFormula,
  holdsSomething,
  isRefusal,
  keyOf,
  keysInside,
  openWorkingCopy,
  reach,
  rectangleOn,
  refuse,
  rowOfKey,
  SHEET_LAST_COLUMN,
  workingSheetOf,
  type SheetBatchRefusal,
  type WorkingCopy,
  type WorkingSheet,
} from './sheet-working-copy-service'
import type { SheetCell, SheetDocument } from './sheet-field-document'
import type { SheetOperation } from './sheet-field-operations'

/* eslint-disable functional/immutable-data, functional/no-expression-statements, functional/no-let, functional/no-loop-statements, functional/prefer-immutable-types, no-restricted-syntax -- each operation changes the batch's one working copy in place (see sheet-working-copy-service.ts), and text and the shuffle are read in one bounded pass */

type Op<T extends SheetOperation['op']> = Extract<SheetOperation, { readonly op: T }>

/** The operations that clean the cells of a range. */
export type SheetCleanUpOperation = Op<
  'splitText' | 'removeDuplicates' | 'trimWhitespace' | 'randomizeRange'
>

/** What one operation answers: nothing when it applied, the batch's refusal otherwise. */
type Applied = SheetBatchRefusal | undefined

type Cells = Map<number, SheetCell>

/** The keys of the cells a range holds, top to bottom and left to right. */
const sortedKeysIn = (cells: Cells, box: SheetRectangle): readonly number[] =>
  keysInside(cells, box).toSorted((left, right) => left - right)

/** The cells of a range holding text, not a formula, in order. */
const textsIn = (cells: Cells, box: SheetRectangle): readonly (readonly [number, string])[] =>
  sortedKeysIn(cells, box).flatMap((key) => {
    const cell = cells.get(key)
    return cell !== undefined && !holdsFormula(cell) && typeof cell.v === 'string'
      ? [[key, cell.v] as const]
      : []
  })

/** One cell written with `value`, or emptied when `value` is absent; a formula it held is gone. */
const writeCell = (
  copy: WorkingCopy,
  sheet: WorkingSheet,
  key: number,
  value: SheetCell['v'] | undefined
): void => {
  const cells = cellsOf(sheet)
  if (holdsFormula(cells.get(key))) copy.formulas -= 1
  if (value === undefined) cells.delete(key)
  else cells.set(key, { v: value })
  reach(copy, sheet.id, [key])
}

/** Cells moved within one sheet, each to its key or nowhere (`undefined`), all at once. */
const moveCells = (
  copy: WorkingCopy,
  sheet: WorkingSheet,
  moves: readonly (readonly [number, number | undefined])[]
): void => {
  const cells = cellsOf(sheet)
  const arriving = moves.flatMap(([from, to]) => {
    const cell = cells.get(from)
    return to === undefined || cell === undefined ? [] : [[to, cell] as const]
  })
  moves.forEach(([from]) => cells.delete(from))
  arriving.forEach(([to, cell]) => cells.set(to, cell))
  reach(
    copy,
    sheet.id,
    moves.map(([from]) => from)
  )
  reach(
    copy,
    sheet.id,
    arriving.map(([to]) => to)
  )
}

/** The refusal of a range holding a formula, for an operation that would move its cells. */
const formulaInside = (
  cells: Cells,
  keys: readonly number[],
  range: string
): SheetBatchRefusal | undefined => {
  const formula = keys.find((key) => holdsFormula(cells.get(key)))
  return formula === undefined
    ? undefined
    : refuse(
        `Range ${range} holds a formula (${addressOfKey(formula)}): its rows cannot be removed or shuffled while it does`,
        'sheet-range-holds-formula'
      )
}

// ─── Split text to columns ──────────────────────────────────────────────────

/** The most columns a split names. */
const SPLIT_MOST_COLUMNS = 1000

const NAMED_SEPARATORS = { comma: ',', semicolon: ';', period: '.', space: ' ' } as const

/** The separators `detect` chooses among, ties going in this order. */
const DETECTED_SEPARATORS = [',', ';', '\t', ' '] as const

const isDigit = (code: number): boolean => code >= 48 && code <= 57

/** The end of the run of digits starting at `from`. */
const digitsFrom = (text: string, from: number): number => {
  let at = from
  while (at < text.length && isDigit(text.charCodeAt(at))) at += 1
  return at
}

/** The most significant digits a piece may hold and still be stored as a number. */
const MOST_SIGNIFICANT_DIGITS = 15

/** How many significant digits `digits` hold: all of them, but the leading zeros. */
const significantDigitsOf = (digits: string): number => {
  let first = 0
  while (first < digits.length && digits.charCodeAt(first) === 48) first += 1
  return digits.length - first
}

/**
 * The digits of a piece written `-?(0|[1-9][0-9]*)(\.[0-9]+)?`, read in one
 * pass, and whether it is negative; none for any other piece.
 */
const plainDecimalOf = (
  text: string
): { readonly negative: boolean; readonly digits: string } | undefined => {
  const start = text.startsWith('-') ? 1 : 0
  const whole = digitsFrom(text, start)
  if (whole === start || (text.charCodeAt(start) === 48 && whole - start > 1)) return undefined
  if (whole === text.length) return { negative: start === 1, digits: text.slice(start) }
  const fraction = digitsFrom(text, whole + 1)
  if (text.charCodeAt(whole) !== 46 || fraction === whole + 1 || fraction !== text.length) {
    return undefined
  }
  return { negative: start === 1, digits: text.slice(start, whole) + text.slice(whole + 1) }
}

/**
 * Whether a piece is stored as a number without losing anything: 15
 * significant digits, no negative zero, and the number written back is the
 * piece itself (no trailing zero after the point).
 */
const isLosslessNumber = (text: string): boolean => {
  const decimal = plainDecimalOf(text)
  if (decimal === undefined) return false
  const significant = significantDigitsOf(decimal.digits)
  if (significant > MOST_SIGNIFICANT_DIGITS || (decimal.negative && significant === 0)) return false
  return String(Number(text)) === text
}

/**
 * A piece as it is stored when nothing of it is lost: a number in plain
 * decimals, `true` or `false` for exactly `TRUE` or `FALSE`, text otherwise.
 */
export const typedPieceOf = (piece: string): string | number | boolean => {
  if (isLosslessNumber(piece)) return Number(piece)
  if (piece === 'TRUE' || piece === 'FALSE') return piece === 'TRUE'
  return piece
}

/** The separators of {@link DETECTED_SEPARATORS} a text holds, as bits, in one pass over it. */
const separatorsHeldBy = (text: string): number => {
  let held = 0
  for (let at = 0; at < text.length && held !== 0b1111; at += 1) {
    const found = DETECTED_SEPARATORS.indexOf(text[at] as (typeof DETECTED_SEPARATORS)[number])
    if (found !== -1) held |= 1 << found
  }
  return held
}

/**
 * The separator `detect` chooses: of comma, semicolon, tab and space, the one
 * held by the most texts, ties going in that order; none when no text holds
 * one. Each text is read once.
 */
export const detectedSeparatorOf = (texts: Iterable<string>): string | undefined => {
  const counts = [0, 0, 0, 0]
  for (const text of texts) {
    const held = separatorsHeldBy(text)
    counts.forEach((_count, index) => {
      if ((held & (1 << index)) !== 0) counts[index] = (counts[index] ?? 0) + 1
    })
  }
  const best = counts.reduce(
    (most, count, index) => (count > (counts[most] ?? 0) ? index : most),
    0
  )
  return (counts[best] ?? 0) === 0 ? undefined : DETECTED_SEPARATORS[best]
}

/** The separator a split cuts at; none when `detect` finds none in the range's texts. */
const separatorOf = (
  op: Op<'splitText'>,
  texts: readonly (readonly [number, string])[]
): string | undefined => {
  if (op.separator === 'custom') return op.custom
  if (op.separator !== 'detect') return NAMED_SEPARATORS[op.separator]
  return detectedSeparatorOf(texts.map(([, text]) => text))
}

/**
 * The texts of a split's range that the separator cuts, with their pieces:
 * at most `columns + 1` of them, enough to know a text gives too many.
 */
const piecesIn = (
  cells: Cells,
  box: SheetRectangle,
  op: Op<'splitText'>
): readonly (readonly [number, readonly string[]])[] => {
  const texts = textsIn(cells, box)
  const separator = separatorOf(op, texts)
  if (separator === undefined) return []
  return texts
    .map(([key, text]) => [key, text.split(separator, op.columns + 1)] as const)
    .filter(([, pieces]) => pieces.length > 1)
}

/**
 * The refusal of a split its request alone rules out, judged before any work
 * is charged: a range wider than one column, or columns reaching past XFD.
 */
export const splitShapeRefusal = (op: Op<'splitText'>): SheetBatchRefusal | undefined => {
  const box = rectangleOf(op.range)
  if (box === undefined) return undefined
  const width = box.right - box.left + 1
  if (width > 1) {
    return refuse(
      `Text is split one column at a time; ${op.range} spans ${width} columns`,
      'sheet-split-one-column'
    )
  }
  return box.left + op.columns - 1 > SHEET_LAST_COLUMN
    ? refuse(
        `The ${op.columns} columns from column ${columnLettersOf(box.left)} reach past the last column a sheet may have (XFD)`,
        'sheet-outside'
      )
    : undefined
}

/** The cells to the right of a split row its pieces land in, after its own. */
const landingKeysOf = (key: number, pieces: readonly string[]): readonly number[] => {
  const room = SHEET_LAST_COLUMN - columnOfKey(key)
  return pieces.slice(1, room + 1).map((_piece, offset) => key + offset + 1)
}

/**
 * The refusal of a split its cells rule out, judged row by row before any
 * piece is written: a text giving more pieces than its columns, or a piece
 * landing on a formula.
 */
const splitRefusalOf = (
  cells: Cells,
  split: readonly (readonly [number, readonly string[]])[],
  op: Op<'splitText'>
): SheetBatchRefusal | undefined =>
  split.reduce<SheetBatchRefusal | undefined>((refusal, [key, pieces]) => {
    if (refusal !== undefined) return refusal
    if (pieces.length > op.columns) {
      return refuse(
        `Cell ${addressOfKey(key)} splits into more than ${op.columns} pieces, the columns the operation names`,
        'sheet-split-columns'
      )
    }
    const formula = landingKeysOf(key, pieces).find((landing) => holdsFormula(cells.get(landing)))
    return formula === undefined
      ? undefined
      : refuse(
          `Cell ${addressOfKey(formula)} holds a formula, which the pieces of ${addressOfKey(key)} would replace`,
          'sheet-split-over-formula'
        )
  }, undefined)

const splitText = (copy: WorkingCopy, sheet: WorkingSheet, op: Op<'splitText'>): Applied => {
  const box = rectangleOn(sheet, op.range)
  if (isRefusal(box)) return box
  const split = piecesIn(cellsOf(sheet), box, op)
  const refused =
    splitRefusalOf(cellsOf(sheet), split, op) ??
    copy.layoutEngine?.coveredCellRefusal(
      sheet,
      split.flatMap(([key, pieces]) => landingKeysOf(key, pieces)),
      addressOfKey
    )
  if (refused !== undefined) return refused
  split.forEach(([key, pieces]) => {
    const row = rowOfKey(key)
    pieces.forEach((piece, offset) =>
      writeCell(
        copy,
        sheet,
        keyOf(row, box.left + offset),
        piece === '' ? undefined : op.asText === true ? piece : typedPieceOf(piece)
      )
    )
    // The pieces past the source cell are texts a later search of the batch reads.
    copy.added += pieces.slice(1).filter((piece) => piece !== '').length
    sheet.columnCount = Math.max(sheet.columnCount, box.left + pieces.length - 1)
  })
  return undefined
}

// ─── Remove duplicates ──────────────────────────────────────────────────────

/**
 * A text as two cells compare it: without letter case, letter for letter, and
 * without how an accent is encoded (NFC), the same in every language. Plain
 * lower-casing keeps apart what case folding would merge: `ß` and `ss`, `ﬁ`
 * and `fi`, the dotless `ı` and `i`.
 */
const caseKeyOf = (text: string): string => text.normalize('NFC').toLowerCase()

/** A value as two cells compare it: of one kind, text without letter case. */
const comparedValueOf = (cell: SheetCell | undefined): string => {
  if (cell === undefined || !holdsSomething(cell)) return 'e'
  const { v } = cell
  if (typeof v === 'number') return `n${v}`
  if (typeof v === 'boolean') return v ? 't' : 'f'
  return `s${caseKeyOf(String(v))}`
}

/** The columns a removal compares, or the refusal of a letter outside its range. */
const comparedColumnsOf = (
  op: Op<'removeDuplicates'>,
  box: SheetRectangle
): readonly number[] | SheetBatchRefusal => {
  if (op.columns === undefined) {
    return Array.from({ length: box.right - box.left + 1 }, (_column, c) => box.left + c)
  }
  const numbers = op.columns.map((letters) => columnNumberOf(letters))
  const stray = numbers.findIndex((column) => column < box.left || column > box.right)
  return stray === -1
    ? numbers
    : refuse(`Column ${op.columns[stray] ?? ''} is outside the range ${op.range}`, 'sheet-outside')
}

/** The rows of a range repeating a row above them in the compared columns, top to bottom. */
const duplicateRowsIn = (
  cells: Cells,
  keys: readonly number[],
  compared: readonly number[],
  skipped: number | undefined
): readonly number[] => {
  const columns = new Set(compared)
  const rows = new Map<number, Map<number, SheetCell>>()
  keys.forEach((key) => {
    const cell = cells.get(key)
    const row = rowOfKey(key)
    if (cell === undefined || row === skipped || !holdsSomething(cell)) return
    if (!columns.has(columnOfKey(key))) return
    const line = rows.get(row) ?? new Map<number, SheetCell>()
    line.set(columnOfKey(key), cell)
    rows.set(row, line)
  })
  const seen = new Set<string>()
  return [...rows.keys()]
    .toSorted((left, right) => left - right)
    .filter((row) => {
      const line = rows.get(row)
      const value = compared
        .map((column) => {
          const part = comparedValueOf(line?.get(column))
          return `${part.length}:${part}`
        })
        .join('')
      if (seen.has(value)) return true
      seen.add(value)
      return false
    })
}

/** How many of the sorted `rows` are above `row`. */
const countAbove = (rows: readonly number[], row: number): number => {
  let low = 0
  let high = rows.length
  while (low < high) {
    const middle = (low + high) >> 1
    if ((rows[middle] ?? 0) < row) low = middle + 1
    else high = middle
  }
  return low
}

/** A removal judged on a sheet's cells: the refusal, or the rows it removes and the range's cells. */
const judgedRemoval = (
  cells: Cells,
  sheet: WorkingSheet,
  op: Op<'removeDuplicates'>
):
  | SheetBatchRefusal
  | {
      readonly box: SheetRectangle
      readonly keys: readonly number[]
      readonly removed: readonly number[]
    } => {
  const box = rectangleOn(sheet, op.range)
  if (isRefusal(box)) return box
  const merged = rangeHoldsMergeRefusal(sheet, box, op.range)
  if (merged !== undefined) return merged
  const compared = comparedColumnsOf(op, box)
  if (isRefusal(compared)) return compared
  const keys = sortedKeysIn(cells, box)
  const formula = formulaInside(cells, keys, op.range)
  if (formula !== undefined) return formula
  const removed = duplicateRowsIn(cells, keys, compared, op.header === true ? box.top : undefined)
  return { box, keys, removed }
}

const removeDuplicates = (
  copy: WorkingCopy,
  sheet: WorkingSheet,
  op: Op<'removeDuplicates'>
): Applied => {
  const judged = judgedRemoval(cellsOf(sheet), sheet, op)
  if (isRefusal(judged)) return judged
  const { keys, removed } = judged
  const gone = new Set(removed)
  moveCells(
    copy,
    sheet,
    keys.map((key) => {
      const row = rowOfKey(key)
      return [
        key,
        gone.has(row) ? undefined : keyOf(row - countAbove(removed, row), columnOfKey(key)),
      ] as const
    })
  )
  return undefined
}

// ─── Trim whitespace ────────────────────────────────────────────────────────

/** The `White_Space` characters outside the two runs {@link isWhiteSpace} tests. */
const LONE_WHITE_SPACE: ReadonlySet<number> = new Set([
  32, 0x85, 0xa0, 0x16_80, 0x20_28, 0x20_29, 0x20_2f, 0x20_5f, 0x30_00,
])

/** Whether a UTF-16 unit is a `White_Space` character (every one of them is in the BMP). */
const isWhiteSpace = (code: number): boolean =>
  (code >= 9 && code <= 13) || (code >= 0x20_00 && code <= 0x20_0a) || LONE_WHITE_SPACE.has(code)

const isLineBreak = (code: number): boolean =>
  code === 10 || code === 13 || code === 0x20_28 || code === 0x20_29

/** The end of the run of whitespace starting at `from`, and whether it holds a line break. */
const spaceRunFrom = (
  text: string,
  from: number
): { readonly end: number; readonly lineBreak: boolean } => {
  let at = from
  let lineBreak = false
  while (at < text.length && isWhiteSpace(text.charCodeAt(at))) {
    lineBreak = lineBreak || isLineBreak(text.charCodeAt(at))
    at += 1
  }
  return { end: at, lineBreak }
}

/** The end of the run of other characters starting at `from`. */
const wordEndFrom = (text: string, from: number): number => {
  let at = from
  while (at < text.length && !isWhiteSpace(text.charCodeAt(at))) at += 1
  return at
}

/** The zero-width characters a trim removes at the ends of a text, never inside it. */
const ZERO_WIDTH_AT_ENDS: ReadonlySet<number> = new Set([0x20_0b, 0x20_60, 0xfe_ff])

/** Whether a trim removes a character found at an end of a text. */
const isEndSpace = (code: number): boolean => isWhiteSpace(code) || ZERO_WIDTH_AT_ENDS.has(code)

/**
 * Whether a trim changes a text: whitespace or a zero-width character at an
 * end, whitespace inside other than one space, or two in a row.
 */
const needsTrim = (text: string): boolean => {
  if (text.length === 0) return false
  if (isEndSpace(text.charCodeAt(0)) || isEndSpace(text.charCodeAt(text.length - 1))) return true
  for (let at = 1; at < text.length - 1; at += 1) {
    const code = text.charCodeAt(at)
    if (isWhiteSpace(code) && (code !== 32 || isWhiteSpace(text.charCodeAt(at + 1)))) return true
  }
  return false
}

/**
 * A text without the whitespace and the zero-width spaces, word joiners and
 * byte order marks at either end, each run of whitespace inside it one space,
 * or one line feed when the run holds a line break. One pass.
 */
export const trimmedTextOf = (text: string): string => {
  if (!needsTrim(text)) return text
  let first = 0
  let last = text.length
  while (first < last && isEndSpace(text.charCodeAt(first))) first += 1
  while (last > first && isEndSpace(text.charCodeAt(last - 1))) last -= 1
  const inner = text.slice(first, last)
  const parts: string[] = []
  let at = 0
  while (at < inner.length) {
    const end = wordEndFrom(inner, at)
    parts.push(inner.slice(at, end))
    const run = spaceRunFrom(inner, end)
    if (run.end < inner.length) parts.push(run.lineBreak ? '\n' : ' ')
    at = run.end
  }
  return parts.join('')
}

/** The texts of a range that a trim changes, with what they become. */
const trimsIn = (cells: Cells, box: SheetRectangle): readonly (readonly [number, string])[] =>
  textsIn(cells, box).flatMap(([key, text]) => {
    const trimmed = trimmedTextOf(text)
    return trimmed === text ? [] : [[key, trimmed] as const]
  })

const trimWhitespace = (
  copy: WorkingCopy,
  sheet: WorkingSheet,
  op: Op<'trimWhitespace'>
): Applied => {
  const box = rectangleOn(sheet, op.range)
  if (isRefusal(box)) return box
  trimsIn(cellsOf(sheet), box).forEach(([key, trimmed]) =>
    writeCell(copy, sheet, key, trimmed === '' ? undefined : trimmed)
  )
  return undefined
}

// ─── Randomize range ────────────────────────────────────────────────────────

/** The draw a seed decides: mulberry32, each call the next number in [0, 1). */
export const mulberry32 = (seed: number): (() => number) => {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d_2b_79_f5) >>> 0
    let t = Math.imul(state ^ (state >>> 15), state | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296
  }
}

/**
 * The order `count` rows take under `seed`: at each place, the index (from 0)
 * of the row that comes there. Fisher and Yates, from the last row down to
 * the second, on {@link mulberry32}.
 */
export const shuffledOrderOf = (seed: number, count: number): Uint32Array => {
  const draw = mulberry32(seed)
  const order = Uint32Array.from({ length: count }, (_row, index) => index)
  for (let at = count - 1; at >= 1; at -= 1) {
    const other = Math.floor(draw() * (at + 1))
    const held = order[at] ?? 0
    order[at] = order[other] ?? 0
    order[other] = held
  }
  return order
}

const randomizeRange = (
  copy: WorkingCopy,
  sheet: WorkingSheet,
  op: Op<'randomizeRange'>
): Applied => {
  const box = rectangleOn(sheet, op.range)
  if (isRefusal(box)) return box
  const merged = rangeHoldsMergeRefusal(sheet, box, op.range)
  if (merged !== undefined) return merged
  const cells = cellsOf(sheet)
  const keys = sortedKeysIn(cells, box)
  const formula = formulaInside(cells, keys, op.range)
  if (formula !== undefined) return formula
  const order = shuffledOrderOf(op.seed, box.bottom - box.top + 1)
  const placeOf = new Uint32Array(order.length)
  order.forEach((source, place) => {
    placeOf[source] = place
  })
  moveCells(
    copy,
    sheet,
    keys.map((key) => {
      const place = placeOf[rowOfKey(key) - box.top] ?? 0
      return [key, keyOf(box.top + place, columnOfKey(key))] as const
    })
  )
  return undefined
}

// ─── Applying ───────────────────────────────────────────────────────────────

const CLEAN_UP: ReadonlySet<SheetOperation['op']> = new Set([
  'splitText',
  'removeDuplicates',
  'trimWhitespace',
  'randomizeRange',
])

/** Whether an operation cleans the cells of a range. */
export const isCleanUpOperation = (op: SheetOperation): op is SheetCleanUpOperation =>
  CLEAN_UP.has(op.op)

/** One clean-up operation on a sheet the batch named, which exists. */
export const applyCleanUp = (
  copy: WorkingCopy,
  sheet: WorkingSheet,
  op: SheetCleanUpOperation
): Applied => {
  switch (op.op) {
    case 'splitText':
      return splitText(copy, sheet, op)
    case 'removeDuplicates':
      return removeDuplicates(copy, sheet, op)
    case 'trimWhitespace':
      return trimWhitespace(copy, sheet, op)
    case 'randomizeRange':
      return randomizeRange(copy, sheet, op)
  }
}

/** The document's settings changed: the keys given replace theirs, the others are kept. */
export const applySettings = (copy: WorkingCopy, op: Op<'setSettings'>): Applied => {
  copy.settings = { ...copy.settings, ...op.settings }
  return undefined
}

// ─── What the editor reads ──────────────────────────────────────────────────

/** The working sheet `id` of a document, with its cells; none when it has no such sheet. */
const sheetOfDocument = (document: SheetDocument, id: string) => {
  const sheet = workingSheetOf(openWorkingCopy(document.sheets), id)
  return sheet === undefined ? undefined : { sheet, cells: cellsOf(sheet) }
}

/**
 * What a removal of duplicates does to a document, as the status line says
 * it: the rows it removes, and the rows of its range left (its header row
 * aside). None when the removal is refused.
 */
export const duplicateRowsOf = (
  document: SheetDocument,
  op: Op<'removeDuplicates'>
): { readonly removed: number; readonly remaining: number } | undefined => {
  const found = sheetOfDocument(document, op.sheet)
  if (found === undefined) return undefined
  const judged = judgedRemoval(found.cells, found.sheet, op)
  if (isRefusal(judged)) return undefined
  const rows = judged.box.bottom - judged.box.top + 1 - (op.header === true ? 1 : 0)
  return { removed: judged.removed.length, remaining: rows - judged.removed.length }
}

/** How many cells a trim changes in a document, as the status line says it; none when refused. */
export const trimmedCellsOf = (
  document: SheetDocument,
  op: Op<'trimWhitespace'>
): number | undefined => {
  const found = sheetOfDocument(document, op.sheet)
  if (found === undefined) return undefined
  const box = rectangleOn(found.sheet, op.range)
  return isRefusal(box) ? undefined : trimsIn(found.cells, box).length
}

/**
 * How many columns a split of `range` needs in a document: the most pieces
 * one of its texts gives, at least 2. The editor sends it as the split's
 * `columns`, so the request states its reach before the server reads a cell.
 */
export const splitColumnsOf = (
  document: SheetDocument,
  op: Omit<Op<'splitText'>, 'columns'>
): number => {
  const found = sheetOfDocument(document, op.sheet)
  const box = found === undefined ? undefined : rectangleOn(found.sheet, op.range)
  if (found === undefined || box === undefined || isRefusal(box)) return 2
  const split = piecesIn(found.cells, box, { ...op, columns: SPLIT_MOST_COLUMNS })
  return split.reduce((most, [, pieces]) => Math.max(most, pieces.length), 2)
}

/**
 * How many cells to the right of a split's texts already hold something and
 * would be replaced by its pieces, as the Split dialog says before it is
 * sent; 0 when the range does not read on the sheet.
 */
export const splitReplacesOf = (
  document: SheetDocument,
  op: Omit<Op<'splitText'>, 'columns'>
): number => {
  const found = sheetOfDocument(document, op.sheet)
  const box = found === undefined ? undefined : rectangleOn(found.sheet, op.range)
  if (found === undefined || box === undefined || isRefusal(box)) return 0
  const split = piecesIn(found.cells, box, { ...op, columns: SPLIT_MOST_COLUMNS })
  return split.reduce((total, [key, pieces]) => {
    const held = landingKeysOf(key, pieces).filter((landing) => {
      const cell = found.cells.get(landing)
      return cell !== undefined && holdsSomething(cell)
    })
    return total + held.length
  }, 0)
}
