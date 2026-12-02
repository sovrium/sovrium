/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The values a formula computes with, and the
 * coercions every reference implementation shares: a number, a text, a
 * boolean, a date (a calendar day, `YYYY-MM-DD`), a datetime (an instant in
 * UTC, milliseconds since 1970), a list, a blank, or an error that carries
 * its cause.
 */

import { FORMULA_LIMITS } from '../formula-limits'
import { codePointCount, fitsTextCap } from './formula-text-service'
import type { BlankCause } from '../formula-sentences'

export type FormulaValue =
  | { readonly kind: 'blank' }
  | { readonly kind: 'error'; readonly cause: BlankCause | 'a value of the wrong type' }
  | { readonly kind: 'number'; readonly value: number }
  | { readonly kind: 'text'; readonly value: string }
  | { readonly kind: 'boolean'; readonly value: boolean }
  | { readonly kind: 'date'; readonly value: string }
  | { readonly kind: 'datetime'; readonly value: number }
  | { readonly kind: 'list'; readonly value: readonly FormulaValue[] }

export const BLANK: FormulaValue = { kind: 'blank' }
export const num = (value: number): FormulaValue =>
  Number.isFinite(value) ? { kind: 'number', value } : wrongType()
/** A text over {@link FORMULA_LIMITS.textResultCharacters} code points: the size error. */
export const tooLong = (): FormulaValue => ({
  kind: 'error',
  cause: 'a result over its size limit',
})
/**
 * A computed text, or the size error past the cap: judged on its UTF-16
 * length alone when that settles it (past 65,536 code units it allocates
 * nothing), else by counting its code points in one pass.
 */
export const txt = (value: string): FormulaValue =>
  fitsTextCap(value) ? { kind: 'text', value } : tooLong()
export const bool = (value: boolean): FormulaValue => ({ kind: 'boolean', value })
export const list = (value: readonly FormulaValue[]): FormulaValue =>
  value.length > FORMULA_LIMITS.listElements
    ? { kind: 'error', cause: 'a result over its size limit' }
    : { kind: 'list', value }
export const error = (cause: BlankCause): FormulaValue => ({ kind: 'error', cause })
export const wrongType = (): FormulaValue => ({ kind: 'error', cause: 'a value of the wrong type' })

export const isBlank = (value: FormulaValue): boolean => value.kind === 'blank'
export const isError = (value: FormulaValue): boolean => value.kind === 'error'

/** A text that is a number (`'12'`, `' 4.5 '`), as arithmetic reads it; `undefined` otherwise. */
const numericText = (text: string): number | undefined => {
  const trimmed = text.trim()
  if (trimmed === '') return undefined
  const value = Number(trimmed)
  return Number.isFinite(value) ? value : undefined
}

/**
 * A value as a number: a boolean is 1 or 0, a text that is a
 * number is that number; anything else is `undefined` (an error at run time).
 */
export const toNumber = (value: FormulaValue): number | undefined => {
  if (value.kind === 'number') return value.value
  if (value.kind === 'boolean') return value.value ? 1 : 0
  return value.kind === 'text' ? numericText(value.value) : undefined
}

/** A number written in its shortest round-trip form; `-0` is `0`. */
export const numberText = (value: number): string => (Object.is(value, -0) ? '0' : String(value))

/** The length of an ISO 8601 instant in UTC, as `CONCAT` writes a datetime. */
const DATETIME_TEXT_LENGTH = 24

/**
 * The UTF-16 code units {@link toText} writes for `value`, measured without
 * writing it: a list counts its elements' texts and the commas between them.
 */
export const textUnitsOf = (value: FormulaValue): number => {
  switch (value.kind) {
    case 'blank':
    case 'error':
      return 0
    case 'number':
      return numberText(value.value).length
    case 'text':
    case 'date':
      return value.value.length
    case 'boolean':
      return value.value ? 4 : 5
    case 'datetime':
      return DATETIME_TEXT_LENGTH
    case 'list':
      return value.value.reduce(
        (total, element, index) => total + textUnitsOf(element) + (index === 0 ? 0 : 1),
        0
      )
  }
}

/** The code points {@link toText} writes for `value`, counted without writing it. */
export const textPointsOf = (value: FormulaValue): number => {
  if (value.kind === 'text' || value.kind === 'date') return codePointCount(value.value)
  if (value.kind !== 'list') return textUnitsOf(value)
  return value.value.reduce(
    (total, element, index) => total + textPointsOf(element) + (index === 0 ? 0 : 1),
    0
  )
}

/** A datetime as `CONCAT` writes it: ISO 8601 in UTC. */
const datetimeText = (milliseconds: number): string => new Date(milliseconds).toISOString()

/**
 * A value as text, the way `&` and `CONCAT` write it: a blank as empty text,
 * a number in its shortest form, a boolean as `true`/`false`, a date as
 * `YYYY-MM-DD`, a list joined by commas.
 */
export const toText = (value: FormulaValue): string => {
  switch (value.kind) {
    case 'blank':
    case 'error':
      return ''
    case 'number':
      return numberText(value.value)
    case 'text':
    case 'date':
      return value.value
    case 'boolean':
      return value.value ? 'true' : 'false'
    case 'datetime':
      return datetimeText(value.value)
    case 'list':
      return value.value.map(toText).join(',')
  }
}

/** A value as a condition: a boolean, or a number other than 0; blank is false. */
export const toBoolean = (value: FormulaValue): boolean | undefined => {
  if (value.kind === 'boolean') return value.value
  if (value.kind === 'blank') return false
  const number = toNumber(value)
  return number === undefined ? undefined : number !== 0
}

/** The first error among `values`, if any: an error passes through every entry that reads it. */
export const firstError = (values: readonly FormulaValue[]): FormulaValue | undefined =>
  values.find(isError)

/** The values with every list spread in, as an aggregate reads its arguments. */
export const flattened = (values: readonly FormulaValue[]): readonly FormulaValue[] =>
  values.flatMap((value) => (value.kind === 'list' ? flattened(value.value) : [value]))

/** A code unit's place in code-point order: a surrogate sorts after U+E000 to U+FFFF. */
const pointOrderOf = (unit: number): number =>
  unit >= 0xd8_00 && unit <= 0xdf_ff ? unit + 0x20_00 : unit >= 0xe0_00 ? unit - 0x8_00 : unit

/** The first code unit at which two texts differ, or the shorter one's length. */
const firstDifference = (left: string, right: string): number => {
  const shorter = Math.min(left.length, right.length)
  /* eslint-disable functional/no-let, functional/no-loop-statements, functional/no-expression-statements -- a scan as long as a text, never a recursion that deep */
  let at = 0
  while (at < shorter && left.charCodeAt(at) === right.charCodeAt(at)) at += 1
  /* eslint-enable functional/no-let, functional/no-loop-statements, functional/no-expression-statements -- the scan ends here */
  return at
}

/** Code-point order, as the catalogue compares text: one pass over code units, no array. */
export const compareText = (left: string, right: string): number => {
  const at = firstDifference(left, right)
  if (at === Math.min(left.length, right.length)) {
    return left.length === right.length ? 0 : left.length < right.length ? -1 : 1
  }
  return pointOrderOf(left.charCodeAt(at)) < pointOrderOf(right.charCodeAt(at)) ? -1 : 1
}
