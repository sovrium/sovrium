/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The characters the linear matcher's syntax (`linear-pattern-syntax.ts`)
 * tests: a character's {@link Position} (its upper case and folded form,
 * mapped once), the class escapes, and the sorted range tables a class is
 * searched in by halves, each comparison counted. Pure, no I/O.
 */

/* eslint-disable functional/immutable-data, functional/no-expression-statements, functional/no-let, functional/no-loop-statements, functional/prefer-immutable-types, no-restricted-syntax -- a range table built and searched by halves in one call; the search counts its comparisons for the run that asked */

/** A character as a test reads it: its code point, its upper case and its folded form. */
export interface Position {
  readonly cp: number
  readonly upper: number
  readonly fold: number
}

/** What a run counts of the tests it makes: the comparisons a class's search takes. */
export interface TestCounter {
  comparisons: number
}

export type Plain = (cp: number) => boolean

export const LINE_BREAKS: ReadonlySet<number> = new Set([10, 13, 0x20_28, 0x20_29])
const SPACE = /\s/u
const isDigit: Plain = (cp) => cp >= 48 && cp <= 57
export const isWord: Plain = (cp) =>
  isDigit(cp) || (cp >= 65 && cp <= 90) || (cp >= 97 && cp <= 122) || cp === 95
const isSpace: Plain = (cp) => SPACE.test(String.fromCodePoint(cp))
const not =
  (plain: Plain): Plain =>
  (cp) =>
    !plain(cp)

/** One code point's case mapping, kept only when it is one code point. */
const mapped = (cp: number, map: (text: string) => string): number => {
  const text = map(String.fromCodePoint(cp))
  return [...text].length === 1 ? (text.codePointAt(0) ?? cp) : cp
}

/** The dotless ı, which keeps its own case: Turkish and Azerbaijani text keeps ı and i apart. */
const DOTLESS_I = 0x01_31

/** A code point's upper case, and its folded form: upper case, then lower case; the dotless ı maps to itself. */
export const caseOf = (cp: number): Position => {
  if (cp === DOTLESS_I) return { cp, upper: cp, fold: cp }
  const upper = mapped(cp, (text) => text.toUpperCase())
  return { cp, upper, fold: mapped(upper, (text) => text.toLowerCase()) }
}

export const CLASS_ESCAPES: Readonly<Record<string, Plain>> = {
  d: isDigit,
  D: not(isDigit),
  w: isWord,
  W: not(isWord),
  s: isSpace,
  S: not(isSpace),
}

/** Whether `cp` lies in a sorted table of disjoint ranges, each comparison counted. */
export const inTable = (ranges: Int32Array, cp: number, counter: TestCounter): boolean => {
  let low = 0
  let high = ranges.length / 2
  while (low < high) {
    counter.comparisons += 1
    const middle = (low + high) >> 1
    if (ranges[middle * 2 + 1]! < cp) low = middle + 1
    else high = middle
  }
  return low < ranges.length / 2 && ranges[low * 2]! <= cp
}

/** Ranges sorted and joined into a table. */
export const tableOf = (ranges: readonly (readonly [number, number])[]): Int32Array => {
  const joined: [number, number][] = []
  for (const [low, high] of ranges.toSorted((a, b) => a[0] - b[0])) {
    const last = joined.at(-1)
    if (last !== undefined && low <= last[1] + 1) last[1] = Math.max(last[1], high)
    else joined.push([low, high])
  }
  return Int32Array.from(joined.flat())
}
