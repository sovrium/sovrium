/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a sheet's evaluator charges a call or an operator before it runs, from
 * what the work is known to need beforehand:
 *
 * - **Text.** A text of `n` UTF-16 code units costs ⌈n / 32⌉ steps, counted
 *   for every text a function or an operator examines: an argument, or a text
 *   element of a list argument. A text it only skips or counts as present is
 *   not examined: an aggregate of the number family skips the texts of a
 *   range (`SUM` over a header), and the counts and type checks only look at
 *   a value's kind. What a function produces it charges itself, through its
 *   meter, before building it.
 * - **Lists.** A list's elements were counted when the range or the function
 *   producing it ran, so a function passing over it once counts nothing more
 *   for them than its texts; `sort` and `MEDIAN` count ⌈log₂(n + 1)⌉ passes,
 *   each pass its elements and their texts.
 *
 * Pure: a measure of values already computed.
 */

import { textStepsOf } from './catalogue/formula-text-service'
import { flattened, textUnitsOf, type FormulaValue } from './catalogue/formula-value'
import type { CatalogueFamily } from './catalogue/catalogue-signature'

/** The entries that only look at a value's kind, count it, or pass it on: no text of theirs is examined. */
const NOT_EXAMINING: ReadonlySet<string> = new Set([
  'ISBLANK',
  'ISERROR',
  'ISTEXT',
  'ISNUMBER',
  'ISBOOL',
  'ERROR_TO_NULL',
  'IFERROR',
  'COALESCE',
  'WHEN_EMPTY',
  'COUNT',
  'COUNTA',
  'COUNTALL',
  'COUNTBLANK',
  'COUNTCHOICE',
  'FILE_COUNT',
  'T',
  'at',
  'INDEX',
  'first',
  'last',
  'slice',
  'ARRAYSLICE',
  'reverse',
  'ARRAYCOMPACT',
  'ARRAYFLATTEN',
])

/** The entries that sort their list: ⌈log₂(n + 1)⌉ passes over it. */
const SORTING: ReadonlySet<string> = new Set(['sort', 'MEDIAN'])

/** The steps of a text value examined: ⌈n / 32⌉ for a text, nothing for any other kind. */
export const textValueSteps = (value: FormulaValue): number =>
  value.kind === 'text' ? textStepsOf(value.value.length) : 0

/** The steps of every text of `values` and of their lists' elements. */
const everyTextSteps = (values: readonly FormulaValue[]): number =>
  flattened(values).reduce((total, value) => total + textValueSteps(value), 0)

/** The steps of the texts given directly, a list's elements skipped. */
const directTextSteps = (values: readonly FormulaValue[]): number =>
  values.reduce((total, value) => total + textValueSteps(value), 0)

/** One pass over a sorted list: its elements, and the texts the entry examines. */
const sortingSteps = (name: string, values: readonly FormulaValue[], examined: number): number => {
  const count = flattened(values).length
  const pass = count + (name === 'MEDIAN' ? 0 : examined)
  return Math.ceil(Math.log2(count + 1)) * pass
}

/**
 * The steps a call of the entry `name`, of the family `family`, costs over
 * its computed arguments `values` before it runs (what it produces is charged
 * by the entry, on its meter).
 */
export const callSteps = (
  name: string,
  family: CatalogueFamily,
  values: readonly FormulaValue[]
): number => {
  if (NOT_EXAMINING.has(name)) return 0
  const examined = family === 'number' ? directTextSteps(values) : everyTextSteps(values)
  return SORTING.has(name) ? sortingSteps(name, values, examined) : examined
}

/**
 * The steps `left & right` costs before it is built: both operands, as the
 * text each writes, and the text it produces.
 */
export const joinSteps = (left: FormulaValue, right: FormulaValue): number => {
  const a = textUnitsOf(left)
  const b = textUnitsOf(right)
  return textStepsOf(a) + textStepsOf(b) + textStepsOf(a + b)
}

/** The steps an arithmetic or comparison operator costs: the texts it reads. */
export const operandSteps = (left: FormulaValue, right: FormulaValue): number =>
  textValueSteps(left) + textValueSteps(right)
