/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How a formula measures and walks text without building more than it was
 * charged for: counting code points in one pass with no array, finding the
 * code unit a code point starts at, and judging a text's size against the cap
 * before it is built. A text a formula computes holds at most
 * {@link TEXT_CAP} code points; a text over twice as many UTF-16 code units
 * holds more, whatever it holds, so it is judged without being read.
 *
 * The {@link FormulaMeter} is what an implementation charges its work on
 * before doing it: one step for every 32 code units of a text it examines or
 * produces, one for every element of a list it produces. Unmetered (golden
 * cases, a table's reference) it counts nothing.
 */

import { FORMULA_LIMITS } from '../formula-limits'

/** The most code points a text a formula computes may hold. */
export const TEXT_CAP = FORMULA_LIMITS.textResultCharacters

/** Past this many UTF-16 code units, a text holds more code points than the cap. */
const UNITS_PAST_CAP = TEXT_CAP * 2

/** Code units of text one step pays for. */
const UNITS_PER_STEP = 32

/** What an implementation charges its work on: `take` answers false, and counts nothing, past the ceiling. */
export interface FormulaMeter {
  readonly take: (steps: number) => boolean
}

/** A meter that counts nothing: golden cases and every caller outside a sheet's recalculation. */
export const UNMETERED: FormulaMeter = { take: () => true }

/** The steps a text of `units` UTF-16 code units costs: ⌈units / 32⌉. */
export const textStepsOf = (units: number): number => Math.ceil(units / UNITS_PER_STEP)

const isHigh = (unit: number): boolean => unit >= 0xd8_00 && unit <= 0xdb_ff
const isLow = (unit: number): boolean => unit >= 0xdc_00 && unit <= 0xdf_ff

/* eslint-disable functional/no-let, functional/immutable-data, functional/no-expression-statements, functional/no-loop-statements, functional/prefer-immutable-types, no-restricted-syntax -- one pass over a text's code units, counting as it goes: no array of code points is ever built */

/** The code units the code point starting at `at` spans: 2 for a surrogate pair, else 1. */
const widthAt = (text: string, at: number): number =>
  isHigh(text.charCodeAt(at)) && at + 1 < text.length && isLow(text.charCodeAt(at + 1)) ? 2 : 1

/** The code points of `text[from, to)`, in one pass. */
export const codePointsIn = (text: string, from = 0, to = text.length): number => {
  let count = 0
  for (let at = from; at < to; at += widthAt(text, at)) count += 1
  return count
}

/** The code unit where the code point `points` code points after `from` starts, at most the text's end. */
export const unitAfterPoints = (text: string, points: number, from = 0): number => {
  let at = from
  for (let taken = 0; taken < points && at < text.length; taken += 1) at += widthAt(text, at)
  return Math.min(at, text.length)
}

/** The width, in code units, of the code point ending at `at` (exclusive). */
const widthBefore = (text: string, at: number): number =>
  at >= 2 && isLow(text.charCodeAt(at - 1)) && isHigh(text.charCodeAt(at - 2)) ? 2 : 1

/** The code unit where the last `points` code points of `text` start, walking from its end. */
export const unitOfLastPoints = (text: string, points: number): number => {
  let at = text.length
  for (let taken = 0; taken < points && at > 0; taken += 1) at -= widthBefore(text, at)
  return at
}

/** The code points of `text` in reverse order, in one pass. */
export const reversedText = (text: string): string => {
  const parts: string[] = []
  for (let at = text.length; at > 0; at -= widthBefore(text, at)) {
    parts.push(text.slice(at - widthBefore(text, at), at))
  }
  return parts.join('')
}

/** The non-overlapping occurrences of a non-empty `part` in `text`, found left to right in one pass. */
export const occurrencesOf = (text: string, part: string): number => {
  if (part === '') return 0
  let found = 0
  for (let at = text.indexOf(part); at !== -1; at = text.indexOf(part, at + part.length)) {
    found += 1
  }
  return found
}

/* eslint-enable functional/no-let, functional/immutable-data, functional/no-expression-statements, functional/no-loop-statements, functional/prefer-immutable-types, no-restricted-syntax -- the passes end here */

/** The code points of `text`, in one pass with no array. */
export const codePointCount = (text: string): number => codePointsIn(text)

/** Whether a text of `points` code points is within the cap. */
export const withinTextCap = (points: number): boolean => points <= TEXT_CAP

/**
 * Whether `text` holds at most {@link TEXT_CAP} code points: judged on its
 * length alone when that settles it, else counted in one pass.
 */
export const fitsTextCap = (text: string): boolean => {
  if (text.length <= TEXT_CAP) return true
  return text.length <= UNITS_PAST_CAP && codePointCount(text) <= TEXT_CAP
}

/** The code points `text[0, units)` holds: the 1-based position of a match at `units`, less one. */
export const pointsBefore = (text: string, units: number): number => codePointsIn(text, 0, units)

/** The code points of `text` from the 0-based code point `start`, `count` of them at most. */
export const slicePoints = (text: string, start: number, count: number): string => {
  const from = unitAfterPoints(text, start)
  return text.slice(from, unitAfterPoints(text, count, from))
}
