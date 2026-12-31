/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How the aggregate read cuts a number field into ranges — the bars of a
 * histogram.
 *
 * A cut is either a WIDTH, ranges aligned on multiples of it from zero, or a
 * COUNT, that many equal ranges from the smallest to the largest value. The
 * database answers one row per range holding a value (its index), and this
 * module turns the cut into what the statement divides by, then names each
 * range by its lower bound and lists every range from the first to the last,
 * so an empty range is answered at 0 rather than left out.
 *
 * Bounds are rounded to nine decimals, as the statement rounds the quotient:
 * 3 × 0.1 names its range `0.3`, never `0.30000000000000004`.
 */

/** The most ranges a cut by count may ask for: a histogram past it is unreadable. */
export const MAX_BIN_COUNT = 100

/** A cut asked by width or by count. */
export type BinCut = { readonly width: number } | { readonly count: number }

/** What the statement cuts the field by: `floor(round((v - origin) ÷ divisor, 9))`. */
export interface BinPlan {
  /** The lower bound of range 0. */
  readonly origin: number
  /** What the distance from the origin is divided by (1 when every value is equal). */
  readonly divisor: number
  /** A cut by count clamps the largest value into its last range. */
  readonly lastIndex?: number
  /** The width of every range, as answered. */
  readonly width: number
}

/** A bound rounded to nine decimals, never a negative zero. */
export const binNumber = (value: number): number => {
  const rounded = Number(value.toFixed(9))
  return Object.is(rounded, -0) ? 0 : rounded
}

/** A range's name: its lower bound as a plain number string (`"-50"`, `"0.3"`, `"1000"`). */
export const binName = (value: number): string => String(binNumber(value))

/** The plan of a cut by width: aligned on multiples of the width from zero. */
export const widthBinPlan = (width: number): BinPlan => ({ origin: 0, divisor: width, width })

/**
 * The plan of a cut by count over values from `min` to `max`. When every value
 * is equal there is one range, of width 0, at that value.
 */
export const countBinPlan = (count: number, min: number, max: number): BinPlan => {
  const width = (max - min) / count
  return width === 0
    ? { origin: min, divisor: 1, lastIndex: 0, width: 0 }
    : { origin: min, divisor: width, lastIndex: count - 1, width: binNumber(width) }
}

/**
 * The indices answered, first to last: every range of a cut by count, else the
 * ranges from the smallest held index to the largest. `undefined` over no value.
 */
export const binIndexRange = (
  plan: BinPlan,
  held: readonly number[]
): { readonly first: number; readonly last: number } | undefined => {
  if (plan.lastIndex !== undefined) return { first: 0, last: plan.lastIndex }
  if (held.length === 0) return undefined
  return { first: Math.min(...held), last: Math.max(...held) }
}

/** The lower bound of range `index`. */
export const binLowerBound = (plan: BinPlan, index: number): number =>
  binNumber(plan.origin + index * plan.width)

type BinCutReading = BinCut | { readonly refusal: string }

const readWidth = (raw: string): BinCutReading => {
  const value = Number(raw)
  return Number.isFinite(value) && value > 0
    ? { width: value }
    : { refusal: `binWidth must be a number above 0; '${raw}' is not` }
}

const readCount = (raw: string): BinCutReading => {
  const value = Number(raw)
  return Number.isInteger(value) && value >= 1 && value <= MAX_BIN_COUNT
    ? { count: value }
    : {
        refusal: `binCount must be a whole number from 1 to ${String(MAX_BIN_COUNT)}; '${raw}' is not`,
      }
}

/**
 * The cut the two query parameters ask for, a refusal naming what is wrong,
 * or `undefined` when neither was sent.
 */
export const readBinCut = (params: {
  readonly binWidth?: string
  readonly binCount?: string
}): BinCutReading | undefined => {
  const width = params.binWidth?.trim() ?? ''
  const count = params.binCount?.trim() ?? ''
  if (width === '' && count === '') return undefined
  if (width !== '' && count !== '') {
    return { refusal: 'binWidth and binCount cannot be sent together; send one of them' }
  }
  return width === '' ? readCount(count) : readWidth(width)
}
