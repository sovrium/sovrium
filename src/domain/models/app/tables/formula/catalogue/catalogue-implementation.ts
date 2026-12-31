/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The reference half of a catalogue entry: a pure,
 * synchronous implementation over {@link FormulaValue}s, and its golden
 * cases (at least one blank, one error and one boundary case each). The
 * lowerings per dialect are held to these cases; a lowering that disagrees is
 * a defect of the lowering.
 */

import { BLANK, bool, list, num, txt, type FormulaValue } from './formula-value'
import type { FormulaMeter } from './formula-text-service'

/** One golden case: what the entry answers for these arguments. */
export interface GoldenCase {
  readonly args: readonly FormulaValue[]
  readonly expected: FormulaValue
}

export interface CatalogueImplementation {
  /** The catalogue entry's own name, as {@link CatalogueSignature.name} writes it. */
  readonly name: string
  /**
   * The entry's value for `args`. A `meter` given, it charges what it produces
   * (a text, a list's elements) before building it, and gives up at once when
   * the meter refuses; without one it counts nothing. It never throws.
   */
  readonly implement: (args: readonly FormulaValue[], meter?: FormulaMeter) => FormulaValue
  readonly golden: readonly GoldenCase[]
}

/** What a golden case is written with: plain values, `BLANK` for blank, arrays for lists. */
export type Plain = number | string | boolean | FormulaValue | readonly Plain[]

const isValue = (plain: object): plain is FormulaValue => 'kind' in plain

/** A plain value as a formula value. */
export const value = (plain: Plain): FormulaValue => {
  if (typeof plain === 'number') return num(plain)
  if (typeof plain === 'string') return txt(plain)
  if (typeof plain === 'boolean') return bool(plain)
  if (Array.isArray(plain)) return list(plain.map(value))
  return isValue(plain as object) ? (plain as FormulaValue) : BLANK
}

/** A golden case from plain values. */
export const golden = (args: readonly Plain[], expected: Plain): GoldenCase => ({
  args: args.map(value),
  expected: value(expected),
})

/** An implementation with its golden cases. */
export const implementation = (
  name: string,
  implement: (args: readonly FormulaValue[], meter?: FormulaMeter) => FormulaValue,
  cases: readonly GoldenCase[]
): CatalogueImplementation => ({ name, implement, golden: cases })
