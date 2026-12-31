/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The reference implementations of the logical and type-check families.
 * The conditional entries take values already
 * computed: that only the taken branch is evaluated is the evaluator's
 * promise, and it holds here too, since a branch's error is never returned
 * from a branch not taken.
 */

import { golden, implementation, type CatalogueImplementation } from './catalogue-implementation'
import {
  BLANK,
  bool,
  compareText,
  error,
  firstError,
  isBlank,
  isError,
  toBoolean,
  toNumber,
  wrongType,
  type FormulaValue,
} from './formula-value'

const ERR = error('ERROR()')

/** Each argument as a condition, or the first error or wrong type met. */
const conditions = (args: readonly FormulaValue[]): readonly boolean[] | FormulaValue => {
  const failed = firstError(args)
  if (failed !== undefined) return failed
  const read = args.map(toBoolean)
  return read.includes(undefined) ? wrongType() : (read as readonly boolean[])
}

const isConditions = (read: readonly boolean[] | FormulaValue): read is readonly boolean[] =>
  Array.isArray(read)

/** A logical entry over every argument's condition. */
const overConditions =
  (decide: (read: readonly boolean[]) => boolean) =>
  (args: readonly FormulaValue[]): FormulaValue => {
    const read = conditions(args)
    return isConditions(read) ? bool(decide(read)) : read
  }

/** Two values of one kind compared directly: texts and dates by code point, instants by time. */
const compareSameKind = (left: FormulaValue, right: FormulaValue): number | undefined => {
  if (left.kind === 'text' && right.kind === 'text') return compareText(left.value, right.value)
  if (left.kind === 'date' && right.kind === 'date') return compareText(left.value, right.value)
  if (left.kind === 'datetime' && right.kind === 'datetime') {
    return Math.sign(left.value - right.value)
  }
  return undefined
}

/** Two values compared: numbers, texts in code-point order, booleans, dates; `undefined` when the pair cannot be. */
export const compareValues = (left: FormulaValue, right: FormulaValue): number | undefined => {
  const same = compareSameKind(left, right)
  if (same !== undefined) return same
  if (left.kind === 'text' || right.kind === 'text') return undefined
  const a = toNumber(left)
  const b = toNumber(right)
  return a === undefined || b === undefined ? undefined : Math.sign(a - b)
}

/** A comparison entry: blank in, blank out; a pair that cannot be compared is the wrong type. */
const comparison =
  (holds: (order: number) => boolean) =>
  ([left = BLANK, right = BLANK]: readonly FormulaValue[]): FormulaValue => {
    const failed = firstError([left, right])
    if (failed !== undefined) return failed
    if (isBlank(left) || isBlank(right)) return BLANK
    const order = compareValues(left, right)
    return order === undefined ? wrongType() : bool(holds(order))
  }

/** `IF(c, a[, b])`: `b` defaults to blank (today). */
const ifEntry = ([test = BLANK, then = BLANK, otherwise = BLANK]: readonly FormulaValue[]) => {
  if (isError(test)) return test
  const holds = toBoolean(test)
  if (holds === undefined) return wrongType()
  return holds ? then : otherwise
}

/** `IFS(c1, v1, …[, else])`: the value of the first condition that holds. */
const ifsEntry = (args: readonly FormulaValue[]): FormulaValue => {
  const [test, then, ...rest] = args
  if (test === undefined) return BLANK
  if (then === undefined) return test
  if (isError(test)) return test
  return toBoolean(test) === true ? then : ifsEntry(rest)
}

/** `SWITCH(x, p1, r1, …[, default])`. */
const switchEntry = ([subject = BLANK, ...cases]: readonly FormulaValue[]): FormulaValue => {
  const match = (rest: readonly FormulaValue[]): FormulaValue => {
    const [pattern, result, ...more] = rest
    if (pattern === undefined) return BLANK
    if (result === undefined) return pattern
    return compareValues(subject, pattern) === 0 ? result : match(more)
  }
  return isError(subject) ? subject : match(cases)
}

/** Blank, empty text and an empty list are blank (Airtable, Notion). */
const isEmptyValue = (value: FormulaValue): boolean =>
  isBlank(value) ||
  (value.kind === 'text' && value.value === '') ||
  (value.kind === 'list' && value.value.length === 0)

/** A type check: never blank, never an error; a blank argument gives false. */
const check =
  (holds: (value: FormulaValue) => boolean) =>
  ([argument = BLANK]: readonly FormulaValue[]): FormulaValue =>
    bool(!isBlank(argument) && !isError(argument) && holds(argument))

/**
 * An address shaped as the email field accepts one: no white space, one `@`
 * with a character before it, and a dot after it with a character on each
 * side. Judged in one pass over the text, never by a pattern that could
 * backtrack over a long one.
 */
const isEmailShaped = (text: string): boolean => {
  if (/\s/u.test(text)) return false
  const at = text.indexOf('@')
  if (at < 1 || text.includes('@', at + 1)) return false
  const domain = text.slice(at + 1)
  const dot = domain.indexOf('.', 1)
  return dot !== -1 && dot < domain.length - 1
}

/** Days in a month of the proleptic Gregorian calendar. */
const daysInMonth = (year: number, month: number): number => {
  if (month === 2) return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0 ? 29 : 28
  return [4, 6, 9, 11].includes(month) ? 30 : 31
}

/** A text naming a day that exists, `YYYY-MM-DD` (a time after it allowed). */
const isCalendarDay = (text: string): boolean => {
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:[T ].*)?$/.exec(text.trim())
  if (match === null) return false
  const [year, month, day] = [match[1], match[2], match[3]].map(Number) as [number, number, number]
  return month >= 1 && month <= 12 && day >= 1 && day <= daysInMonth(year, month)
}

const integerOf = (value: FormulaValue): number | undefined => {
  const number = toNumber(value)
  return number === undefined ? undefined : Math.trunc(number)
}

export const LOGICAL_FAMILY: readonly CatalogueImplementation[] = [
  implementation('IF', ifEntry, [
    golden([true, 'yes', 'no'], 'yes'),
    golden([false, 'yes'], BLANK),
    golden([BLANK, 1, 2], 2),
    golden([ERR, 1, 2], ERR),
  ]),
  implementation('IFS', ifsEntry, [
    golden([false, 'A', true, 'B', 'C'], 'B'),
    golden([false, 'A', 'C'], 'C'),
    golden([false, 'A'], BLANK),
    golden([BLANK, 'A', 'B'], 'B'),
  ]),
  implementation('SWITCH', switchEntry, [
    golden(['b', 'a', 1, 'b', 2, 0], 2),
    golden(['z', 'a', 1, 0], 0),
    golden(['z', 'a', 1], BLANK),
    golden([BLANK, 'a', 1, 0], 0),
  ]),
  implementation(
    'AND',
    overConditions((read) => read.every(Boolean)),
    [
      golden([true, 1], true),
      golden([true, BLANK], false),
      golden([true, ERR], ERR),
      golden([true, 'x'], wrongType()),
    ]
  ),
  implementation(
    'OR',
    overConditions((read) => read.some(Boolean)),
    [
      golden([BLANK, BLANK], false),
      golden([false, 0], false),
      golden([false, 2], true),
      golden([ERR], ERR),
    ]
  ),
  implementation(
    'NOT',
    overConditions((read) => !read[0]),
    [golden([true], false), golden([BLANK], true), golden([ERR], ERR)]
  ),
  implementation(
    'XOR',
    overConditions((read) => read.filter(Boolean).length % 2 === 1),
    [
      golden([true, BLANK], true),
      golden([true, true, true], true),
      golden([true, true], false),
      golden([ERR], ERR),
    ]
  ),
  implementation('TRUE', () => bool(true), [golden([], true)]),
  implementation('FALSE', () => bool(false), [golden([], false)]),
  implementation('BLANK', () => BLANK, [golden([], BLANK)]),
  implementation('ERROR', () => ERR, [golden([], ERR)]),
  implementation('ISERROR', ([argument = BLANK]) => bool(isError(argument)), [
    golden([ERR], true),
    golden([BLANK], false),
    golden([1], false),
  ]),
  implementation('ERROR_TO_NULL', ([argument = BLANK]) => (isError(argument) ? BLANK : argument), [
    golden([ERR], BLANK),
    golden([3], 3),
    golden([BLANK], BLANK),
  ]),
  implementation(
    'IFERROR',
    ([argument = BLANK, fallback = BLANK]) => (isError(argument) ? fallback : argument),
    [golden([ERR, 0], 0), golden([0.15, 0], 0.15), golden([BLANK, 0], BLANK)]
  ),
  implementation('ISBLANK', ([argument = BLANK]) => bool(isEmptyValue(argument)), [
    golden([BLANK], true),
    golden([''], true),
    golden([[]], true),
    golden([0], false),
    golden([ERR], false),
  ]),
  implementation(
    'WHEN_EMPTY',
    ([argument = BLANK, fallback = BLANK]) => (isEmptyValue(argument) ? fallback : argument),
    [golden([BLANK, 'none'], 'none'), golden(['', 'none'], 'none'), golden(['x', 'none'], 'x')]
  ),
  implementation('COALESCE', (args) => args.find((each) => !isBlank(each)) ?? BLANK, [
    golden([BLANK, 'draft'], 'draft'),
    golden([BLANK, BLANK], BLANK),
    golden(['', 'draft'], ''),
  ]),
  implementation(
    'NULLIF',
    ([left = BLANK, right = BLANK]) => (compareValues(left, right) === 0 ? BLANK : left),
    [golden([1, 1], BLANK), golden([1, 2], 1), golden([BLANK, 1], BLANK)]
  ),
  implementation(
    'EQUAL',
    comparison((order) => order === 0),
    [
      golden([2, 2], true),
      golden(['a', 'A'], false),
      golden([BLANK, 1], BLANK),
      golden(['a', 1], wrongType()),
    ]
  ),
  implementation(
    'NOT_EQUAL',
    comparison((order) => order !== 0),
    [golden([2, 3], true), golden([BLANK, 1], BLANK)]
  ),
  implementation(
    'LESS_THAN',
    comparison((order) => order < 0),
    [golden([1, 2], true), golden(['b', 'a'], false), golden([BLANK, 1], BLANK)]
  ),
  implementation(
    'LESS_THAN_OR_EQUAL',
    comparison((order) => order <= 0),
    [golden([2, 2], true), golden([BLANK, 1], BLANK)]
  ),
  implementation(
    'GREATER_THAN',
    comparison((order) => order > 0),
    [golden([3, 2], true), golden([BLANK, 1], BLANK)]
  ),
  implementation(
    'GREATER_THAN_OR_EQUAL',
    comparison((order) => order >= 0),
    [golden([2, 3], false), golden([BLANK, 1], BLANK)]
  ),

  implementation(
    'ISTEXT',
    check((value) => value.kind === 'text'),
    [golden(['a'], true), golden([1], false), golden([BLANK], false)]
  ),
  implementation(
    'ISNUMBER',
    check((value) => value.kind === 'number'),
    [golden([1], true), golden(['1'], false), golden([BLANK], false)]
  ),
  implementation(
    'ISBOOL',
    check((value) => value.kind === 'boolean'),
    [golden([false], true), golden([0], false), golden([BLANK], false)]
  ),
  implementation(
    'ISDATE',
    check(
      (value) =>
        value.kind === 'date' ||
        value.kind === 'datetime' ||
        (value.kind === 'text' && isCalendarDay(value.value))
    ),
    [
      golden(['2026-02-30'], false),
      golden(['2028-02-29'], true),
      golden(['2026-02-03'], true),
      golden([BLANK], false),
    ]
  ),
  implementation(
    'ISEMAIL',
    check((value) => value.kind === 'text' && isEmailShaped(value.value)),
    [golden(['ana@example.com'], true), golden(['ana@example'], false), golden([BLANK], false)]
  ),
  implementation(
    'ISEVEN',
    check((value) => integerOf(value) !== undefined && (integerOf(value) ?? 1) % 2 === 0),
    [golden([4], true), golden([3.9], false), golden([BLANK], false)]
  ),
  implementation(
    'ISODD',
    check((value) => Math.abs((integerOf(value) ?? 0) % 2) === 1),
    [golden([-3], true), golden([2], false), golden([BLANK], false)]
  ),
]
