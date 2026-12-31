/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { plainLetters } from './plain-letters'

/**
 * The spellings of a letter: itself with any accent and in either case, one
 * character each. A database has no function that sets accents aside, so a
 * search there lists the spellings it accepts, and the list is made FROM
 * {@link plainLetters}: the two cannot disagree on a letter of the table.
 */

/** Latin (Basic, Latin-1, Extended-A, -B, Additional), Greek (and its Extended block), Cyrillic. */
const BLOCKS = [
  [0x41, 0x5a],
  [0x61, 0x7a],
  [0xc0, 0x2_4f],
  [0x3_70, 0x3_ff],
  [0x4_00, 0x5_2f],
  [0x1e_00, 0x1f_ff],
] as const

/** A run of letters whose code points follow one another, first and last. */
type Run = readonly [first: number, last: number]

const lettersOfBlocks = (): readonly number[] =>
  BLOCKS.flatMap(([first, last]) =>
    Array.from({ length: last - first + 1 }, (_, index) => first + index)
  ).filter((code) => /\p{L}/u.test(String.fromCodePoint(code)))

/** Ascending code points as runs: `à á â` is one. */
const runsOf = (codes: readonly number[]): readonly Run[] =>
  codes.reduce<readonly Run[]>((runs, code) => {
    const last = runs.at(-1)
    return last !== undefined && last[1] === code - 1
      ? [...runs.slice(0, -1), [last[0], code]]
      : [...runs, [code, code]]
  }, [])

/** A run inside a character class: `à-â` for three letters or more, the letters otherwise. */
const runText = ([first, last]: Run): string => {
  const [from, to] = [String.fromCodePoint(first), String.fromCodePoint(last)]
  if (last === first) return from
  return last - first === 1 ? `${from}${to}` : `${from}-${to}`
}

const classText = (codes: readonly number[]): string => runsOf(codes).map(runText).join('')

const spellingTable = (): ReadonlyMap<string, string> =>
  new Map(
    [...Map.groupBy(lettersOfBlocks(), (code) => plainLetters(String.fromCodePoint(code)))].map(
      ([letter, codes]) => [letter, classText(codes)] as const
    )
  )

/** The table once worked out, by the first search that asks for it. */
const kept = new Map<'table', ReadonlyMap<string, string>>()

const spellings = (): ReadonlyMap<string, string> => {
  const table = kept.get('table') ?? spellingTable()
  // eslint-disable-next-line functional/no-expression-statements, functional/immutable-data -- memoization of a constant table
  kept.set('table', table)
  return table
}

/**
 * The body of a character class (`[…]`) holding every spelling of `letter`, a
 * character of a text {@link plainLetters} returned: letters and ranges of
 * letters only, never a sign a pattern gives a meaning to. A letter of an
 * alphabet outside the table is spelled in its two cases. `undefined` for a
 * character that is no letter.
 */
export const spellingClassOf = (letter: string): string | undefined => {
  if (!/^\p{L}$/u.test(letter)) return undefined
  const listed = spellings().get(letter)
  if (listed !== undefined) return listed
  const cases = [letter, letter.toUpperCase()].filter((each) => [...each].length === 1)
  return [...new Set(cases)].join('')
}
