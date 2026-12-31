/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The text a sheet batch's charges read, measured in one pass over the
 * stored document and the cells the batch writes: T (text values), F
 * (formulas after their `=`), and how many searched values and formulas have
 * each length, so a pattern's charge sums over the distinct lengths
 * (`sheet-batch-service.ts`). Pure, no I/O.
 */

import type { SheetDocument } from './sheet-field-document'
import type { SheetOperation } from './sheet-field-operations'
import type { SheetFindEngine } from './sheet-working-copy-service'

/** The characters of text one unit of work reads. */
export const CHARACTERS_PER_UNIT = 32

/** The text measures a batch's charges read, all from one pass over the document and its writes. */
export interface TextMeasures {
  /** T: the characters of text values outside a formula. */
  readonly text: number
  /** F: the characters of formula text, after the `=`. */
  readonly formulas: number
  /**
   * How many values a pattern reads have each length (a text, a number's or a
   * switch's text), and how many formulas have each length after their `=`:
   * built once, so each pattern's charge sums over the distinct lengths.
   */
  readonly textLengths: ReadonlyMap<number, number>
  readonly formulaLengths: ReadonlyMap<number, number>
}

const NO_LENGTHS: ReadonlyMap<number, number> = new Map()
export const NO_TEXT: TextMeasures = {
  text: 0,
  formulas: 0,
  textLengths: NO_LENGTHS,
  formulaLengths: NO_LENGTHS,
}

/** How many of `lengths` have each length. */
const histogramOf = (lengths: readonly number[]): ReadonlyMap<number, number> =>
  new Map(
    Object.entries(Object.groupBy(lengths, String)).map(([length, all]) => [
      Number(length),
      all?.length ?? 0,
    ])
  )

/** The length of the text a pattern searches a value by: a text's, a number's, TRUE's or FALSE's; none for an empty cell. */
const searchedLength = (value: unknown): number | undefined => {
  if (typeof value === 'string') return value === '' ? undefined : value.length
  if (typeof value === 'number') return String(value).length
  return typeof value === 'boolean' ? (value ? 4 : 5) : undefined
}

const sum = (lengths: readonly number[]): number => lengths.reduce((total, n) => total + n, 0)

/**
 * The text a batch may read: the text values the stored document holds
 * outside a formula and the formulas it holds, plus every text and formula a
 * `setCells` of the batch writes. One pass over the cells.
 */
export const sheetTextMeasures = (
  stored: SheetDocument,
  operations: readonly SheetOperation[]
): TextMeasures => {
  const written = operations.flatMap((op) =>
    op.op === 'setCells'
      ? Object.values(op.cells).map((input) => ({ v: input.value, f: input.formula }))
      : []
  )
  const cells: readonly { readonly v?: unknown; readonly f?: string | undefined }[] = [
    ...stored.sheets.flatMap((sheet) => Object.values(sheet.cells)),
    ...written,
  ]
  const texts = cells.flatMap((cell) =>
    cell.f === undefined && typeof cell.v === 'string' ? [cell.v.length] : []
  )
  const textLengths = cells.flatMap((cell) =>
    cell.f === undefined ? (searchedLength(cell.v) ?? []) : []
  )
  const formulaLengths = cells.flatMap((cell) => (cell.f === undefined ? [] : [cell.f.length - 1]))
  return {
    text: sum(texts),
    formulas: sum(formulaLengths),
    textLengths: histogramOf(textLengths),
    formulaLengths: histogramOf(formulaLengths),
  }
}

/** Σ over the distinct lengths of a histogram: count × ⌈(L + 1) × P / 32⌉. */
const patternUnitsOf = (lengths: ReadonlyMap<number, number>, size: number): number =>
  [...lengths].reduce((total, [length, count]) => total + count * unitsOf((length + 1) * size), 0)

/** Characters in units of work, each started unit counted. */
export const unitsOf = (characters: number): number => Math.ceil(characters / CHARACTERS_PER_UNIT)

/** The text a replace may read (R): T, and F with formulas; for a pattern, each text's (L + 1) × P. */
export const replaceReadOf = (
  op: Extract<SheetOperation, { readonly op: 'findReplace' }>,
  measures: TextMeasures,
  find: SheetFindEngine | undefined
): number => {
  const formulas = op.includeFormulas === true
  if (op.searchByRegex === true) {
    // The linear matcher reads a text of L characters in at most (L + 1) × P steps.
    const size = find?.programSize(op) ?? 0
    const texts = patternUnitsOf(measures.textLengths, size)
    return texts + (formulas ? patternUnitsOf(measures.formulaLengths, size) : 0)
  }
  return unitsOf(measures.text) + (formulas ? unitsOf(measures.formulas) : 0)
}
