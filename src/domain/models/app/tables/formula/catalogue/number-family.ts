/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The reference implementations of the number family.
 * Rounding is half away from zero and never `Math.round` on the raw value
 * (half toward +∞); the aggregates read numbers and lists and
 * skip blanks; with nothing left `SUM` and the counts give 0, the others
 * blank.
 */

import { FORMULA_LIMITS } from '../formula-limits'
import { golden, implementation, type CatalogueImplementation } from './catalogue-implementation'
import {
  BLANK,
  error,
  firstError,
  flattened,
  isBlank,
  isError,
  num,
  toNumber,
  tooLong,
  txt,
  wrongType,
  type FormulaValue,
} from './formula-value'

const ERR = error('ERROR()')
const DIVISION_BY_ZERO = error('a division by zero')
const NOT_A_NUMBER = error('a text that is not a number')

/** The arguments as numbers: blank in, blank out; an error passes; anything else is the wrong type. */
const numbers = (args: readonly FormulaValue[]): readonly number[] | FormulaValue => {
  const failed = firstError(args)
  if (failed !== undefined) return failed
  if (args.some(isBlank)) return BLANK
  const read = args.map(toNumber)
  return read.includes(undefined) ? wrongType() : (read as readonly number[])
}

const isNumbers = (read: readonly number[] | FormulaValue): read is readonly number[] =>
  Array.isArray(read)

/** An entry over its arguments as numbers, answering `undefined` for an input it has no value at. */
const numeric =
  (compute: (read: readonly number[]) => number | FormulaValue) =>
  (args: readonly FormulaValue[]): FormulaValue => {
    const read = numbers(args)
    if (!isNumbers(read)) return read
    const result = compute(read)
    return typeof result === 'number' ? num(result) : result
  }

/** The numbers an aggregate reads: lists spread, blanks skipped, texts that are numbers read. */
const aggregated = (args: readonly FormulaValue[]): readonly number[] | FormulaValue => {
  const values = flattened(args)
  const failed = firstError(values)
  if (failed !== undefined) return failed
  return values.flatMap((value) => {
    const number = value.kind === 'number' || value.kind === 'boolean' ? toNumber(value) : undefined
    return number === undefined ? [] : [number]
  })
}

/** An aggregate: `empty` is what it answers over nothing (0 for a sum or a count, blank otherwise). */
const aggregate =
  (compute: (read: readonly number[]) => number, empty: FormulaValue = BLANK) =>
  (args: readonly FormulaValue[]): FormulaValue => {
    const read = aggregated(args)
    if (!isNumbers(read)) return read
    return read.length === 0 ? empty : num(compute(read))
  }

const sum = (read: readonly number[]): number => read.reduce((total, each) => total + each, 0)
const mean = (read: readonly number[]): number => sum(read) / read.length
const variance = (read: readonly number[], sample: boolean): number => {
  const average = mean(read)
  const squares = sum(read.map((each) => (each - average) ** 2))
  return squares / (sample ? read.length - 1 : read.length)
}
const median = (read: readonly number[]): number => {
  const sorted = [...read].toSorted((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 === 1
    ? (sorted[middle] ?? 0)
    : ((sorted[middle - 1] ?? 0) + (sorted[middle] ?? 0)) / 2
}

/** `n` shifted by `digits` decimal places through its text, so 1.005 moves to 100.5 exactly. */
const shift = (n: number, digits: number): number => {
  const [mantissa = '0', exponent = '0'] = String(n).split('e')
  return Number(`${mantissa}e${Number(exponent) + digits}`)
}

/** Rounding to `digits` places by `step` applied to the magnitude, the sign kept. */
const roundWith =
  (step: (magnitude: number) => number) =>
  ([n = 0, digits = 0]: readonly number[]): number =>
    Math.sign(n) * shift(step(shift(Math.abs(n), Math.trunc(digits))), -Math.trunc(digits)) + 0

/** Half away from zero: `ROUND(2.5)` is 3, `ROUND(-2.5)` is -3. */
const roundHalfAway = roundWith((magnitude) => Math.floor(magnitude + 0.5))

/** To a multiple of `step`, toward +∞ or −∞; a step of 0 gives 0. */
const toMultiple =
  (direction: (x: number) => number) =>
  ([n = 0, step = 1]: readonly number[]): number =>
    step === 0 ? 0 : direction(n / step) * step + 0

const even = (n: number): number => {
  const up = Math.sign(n) * Math.ceil(Math.abs(n))
  return up % 2 === 0 ? up : up + Math.sign(n || 1)
}
const odd = (n: number): number => {
  const up = Math.sign(n || 1) * Math.ceil(Math.abs(n))
  return Math.abs(up % 2) === 1 ? up : up + Math.sign(n || 1)
}

/** `a / b`, an error where `b` is 0. */
const divide = ([a = 0, b = 0]: readonly number[]): number | FormulaValue =>
  b === 0 ? DIVISION_BY_ZERO : a / b

/** The remainder with the sign of the dividend (today, both engines). */
const remainder = ([a = 0, b = 0]: readonly number[]): number | FormulaValue =>
  b === 0 ? DIVISION_BY_ZERO : (a % b) + 0

const logarithm = ([n = 0, base = 10]: readonly number[]): number | FormulaValue => {
  if (n <= 0 || base <= 0 || base === 1) return wrongType()
  if (base === 10) return Math.log10(n)
  return base === 2 ? Math.log2(n) : Math.log(n) / Math.log(base)
}

/** `n` written in `radix` (2 to 36), padded to `minDigits`; a width past the text cap is the size error at once. */
const inBase = (args: readonly FormulaValue[]): FormulaValue => {
  const read = numbers(args)
  if (!isNumbers(read)) return read
  const [n = 0, radix = 10, minDigits = 0] = read
  if (radix < 2 || radix > 36 || n < 0 || !Number.isInteger(n)) return wrongType()
  const width = Math.trunc(minDigits)
  if (width > FORMULA_LIMITS.textResultCharacters) return tooLong()
  const digits = n.toString(Math.trunc(radix)).toUpperCase()
  return txt(digits.padStart(width, '0'))
}

/** `VALUE(t)`: a text that is a number is that number; any other text is an error. */
const valueOf = ([argument = BLANK]: readonly FormulaValue[]): FormulaValue => {
  if (isBlank(argument) || isError(argument)) return argument
  const number = toNumber(argument)
  return number === undefined ? NOT_A_NUMBER : num(number)
}

/** `SUMIF(cond, …)`: the sum when the condition holds, else 0. */
const sumIf = ([condition = BLANK, ...rest]: readonly FormulaValue[]): FormulaValue => {
  if (isError(condition)) return condition
  const holds = condition.kind === 'boolean' ? condition.value : (toNumber(condition) ?? 0) !== 0
  return holds ? aggregate(sum, num(0))(rest) : num(0)
}

/** The arguments every aggregate spreads, counted by `counts`. */
const counting =
  (counts: (value: FormulaValue) => boolean) =>
  (args: readonly FormulaValue[]): FormulaValue =>
    num(flattened(args).filter(counts).length)

const isEmpty = (value: FormulaValue): boolean =>
  isBlank(value) || (value.kind === 'text' && value.value === '')

export const NUMBER_FAMILY: readonly CatalogueImplementation[] = [
  implementation('SUM', aggregate(sum, num(0)), [
    golden([7.5, BLANK], 7.5),
    golden([BLANK], 0),
    golden([[1, 2], 3], 6),
    golden([1, ERR], ERR),
  ]),
  implementation('AVERAGE', aggregate(mean), [
    golden([7.5, BLANK], 7.5),
    golden([BLANK], BLANK),
    golden([1, 2], 1.5),
  ]),
  implementation('MEDIAN', aggregate(median), [
    golden([3, 1, 2], 2),
    golden([4, 1, 2, 3], 2.5),
    golden([BLANK], BLANK),
  ]),
  implementation(
    'MIN',
    aggregate((read) => Math.min(...read)),
    [golden([3, BLANK, 1], 1), golden([BLANK], BLANK)]
  ),
  implementation(
    'MAX',
    aggregate((read) => Math.max(...read)),
    [golden([3, BLANK, 1], 3), golden([BLANK], BLANK)]
  ),
  implementation(
    'GREATEST',
    aggregate((read) => Math.max(...read)),
    [golden([0, -2], 0), golden([BLANK], BLANK)]
  ),
  implementation(
    'LEAST',
    aggregate((read) => Math.min(...read)),
    [golden([4, 7], 4), golden([BLANK], BLANK)]
  ),
  implementation(
    'COUNT',
    counting((value) => value.kind === 'number'),
    [golden([7.5, BLANK], 1), golden(['1', 2], 1), golden([BLANK], 0)]
  ),
  implementation(
    'COUNTA',
    counting((value) => !isEmpty(value) && !isError(value)),
    [golden([1, BLANK, 'x', ''], 2), golden([BLANK], 0)]
  ),
  implementation(
    'COUNTALL',
    counting(() => true),
    [golden([1, BLANK], 2), golden([], 0)]
  ),
  implementation('COUNTBLANK', counting(isEmpty), [golden([1, BLANK, ''], 2), golden([1], 0)]),
  implementation('ROUND', numeric(roundHalfAway), [
    golden([2.5], 3),
    golden([-2.5], -3),
    golden([0.125, 2], 0.13),
    golden([1.005, 2], 1.01),
    golden([1234, -2], 1200),
    golden([BLANK, 2], BLANK),
    golden(['abc', 2], wrongType()),
  ]),
  implementation('ROUNDUP', numeric(roundWith(Math.ceil)), [
    golden([1.21, 1], 1.3),
    golden([-1.21, 1], -1.3),
    golden([BLANK], BLANK),
  ]),
  implementation('ROUNDDOWN', numeric(roundWith(Math.floor)), [
    golden([1.29, 1], 1.2),
    golden([-1.29, 1], -1.2),
    golden([BLANK], BLANK),
  ]),
  implementation('CEILING', numeric(toMultiple(Math.ceil)), [
    golden([2.1], 3),
    golden([7, 5], 10),
    golden([BLANK], BLANK),
  ]),
  implementation('FLOOR', numeric(toMultiple(Math.floor)), [
    golden([BLANK], BLANK),
    golden([2.9], 2),
    golden([7, 5], 5),
    golden([-2.1], -3),
  ]),
  implementation(
    'INT',
    numeric(([n = 0]) => Math.floor(n) + 0),
    [golden([-2.5], -3), golden([2.9], 2), golden([BLANK], BLANK)]
  ),
  implementation('TRUNC', numeric(roundWith(Math.floor)), [
    golden([-2.59, 1], -2.5),
    golden([2.59], 2),
    golden([BLANK], BLANK),
  ]),
  implementation(
    'EVEN',
    numeric(([n = 0]) => even(n)),
    [golden([3], 4), golden([-1], -2), golden([2], 2), golden([BLANK], BLANK)]
  ),
  implementation(
    'ODD',
    numeric(([n = 0]) => odd(n)),
    [golden([4], 5), golden([-2], -3), golden([3], 3), golden([BLANK], BLANK)]
  ),
  implementation(
    'ABS',
    numeric(([n = 0]) => Math.abs(n)),
    [golden([-3], 3), golden([BLANK], BLANK)]
  ),
  implementation(
    'SIGN',
    numeric(([n = 0]) => Math.sign(n) + 0),
    [golden([-3], -1), golden([0], 0), golden([BLANK], BLANK)]
  ),
  implementation('MOD', numeric(remainder), [
    golden([BLANK, 3], BLANK),
    golden([-7, 3], -1),
    golden([7, -3], 1),
    golden([1, 0], DIVISION_BY_ZERO),
  ]),
  implementation(
    'POWER',
    numeric(([a = 0, b = 0]) => a ** b),
    [golden([2, 10], 1024), golden([BLANK, 2], BLANK)]
  ),
  implementation(
    'SQRT',
    numeric(([n = 0]) => (n < 0 ? wrongType() : Math.sqrt(n))),
    [golden([16], 4), golden([-1], wrongType()), golden([BLANK], BLANK)]
  ),
  implementation(
    'CBRT',
    numeric(([n = 0]) => Math.cbrt(n)),
    [golden([-27], -3), golden([BLANK], BLANK)]
  ),
  implementation(
    'EXP',
    numeric(([n = 0]) => Math.exp(n)),
    [golden([0], 1), golden([BLANK], BLANK)]
  ),
  implementation(
    'LN',
    numeric(([n = 0]) => logarithm([n, Math.E])),
    [golden([1], 0), golden([0], wrongType()), golden([BLANK], BLANK)]
  ),
  implementation('LOG', numeric(logarithm), [
    golden([BLANK], BLANK),
    golden([1000], 3),
    golden([8, 2], 3),
    golden([0], wrongType()),
  ]),
  implementation(
    'LOG10',
    numeric(([n = 0]) => logarithm([n, 10])),
    [golden([100], 2), golden([-1], wrongType()), golden([BLANK], BLANK)]
  ),
  implementation(
    'LOG2',
    numeric(([n = 0]) => logarithm([n, 2])),
    [golden([8], 3), golden([0], wrongType()), golden([BLANK], BLANK)]
  ),
  implementation('PI', () => num(Math.PI), [golden([], Math.PI)]),
  implementation('E', () => num(Math.E), [golden([], Math.E)]),
  implementation('VALUE', valueOf, [
    golden([' 12.5 '], 12.5),
    golden(['about ten'], NOT_A_NUMBER),
    golden([BLANK], BLANK),
  ]),
  implementation(
    'ADD',
    numeric(([a = 0, b = 0]) => a + b),
    [golden([1, 2], 3), golden([1, BLANK], BLANK)]
  ),
  implementation(
    'SUB',
    numeric(([a = 0, b = 0]) => a - b),
    [golden([1, 2], -1), golden([BLANK, 2], BLANK)]
  ),
  implementation(
    'MUL',
    numeric(([a = 0, b = 0]) => a * b),
    [golden([3, true], 3), golden([3, BLANK], BLANK)]
  ),
  implementation('DIV', numeric(divide), [
    golden([7, 2], 3.5),
    golden([1, 0], DIVISION_BY_ZERO),
    golden([BLANK, 2], BLANK),
  ]),
  implementation('SUMIF', sumIf, [
    golden([BLANK, 1], 0),
    golden([true, 1, 2], 3),
    golden([false, 1, 2], 0),
    golden([ERR, 1], ERR),
  ]),
  implementation('BASE', inBase, [
    golden([BLANK, 2], BLANK),
    golden([255, 16], 'FF'),
    golden([5, 2, 8], '00000101'),
    golden([5, 1], wrongType()),
    golden([255, 16, 8], '000000FF'),
    golden([1, 2, 1e300], tooLong()),
    golden([255, 16, 32_769], tooLong()),
  ]),
  implementation(
    'STDDEV_POP',
    aggregate((read) => Math.sqrt(variance(read, false))),
    [golden([2, 4, 4, 4, 5, 5, 7, 9], 2), golden([BLANK], BLANK)]
  ),
  implementation(
    'STDDEV_SAMPLE',
    aggregate((read) => Math.sqrt(variance(read, true))),
    [golden([1, 3], Math.SQRT2), golden([BLANK], BLANK)]
  ),
  implementation(
    'VARIANCE_POP',
    aggregate((read) => variance(read, false)),
    [golden([2, 4, 4, 4, 5, 5, 7, 9], 4), golden([BLANK], BLANK)]
  ),
  implementation(
    'VARIANCE_SAMPLE',
    aggregate((read) => variance(read, true)),
    [golden([1, 3], 2), golden([BLANK], BLANK)]
  ),
]
