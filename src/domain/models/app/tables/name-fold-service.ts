/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A name comparison written as a character table, for a database to apply.
 *
 * Two names are compared by one function, `keyOf`, which reads a whole text.
 * A set of names is looked up in SQL, where that function does not exist. So
 * the table is made FROM the function, one character at a time: what the
 * database folds is what the function says of each character, and the two
 * cannot disagree on a letter the table holds.
 *
 * The table holds the letters and signs of the languages written in the Latin
 * alphabet. A name in another script is found by the spellings people give it
 * ({@link nameSpellings}): as written, all lower case, all capitals, and with
 * a capital to each word. Whoever looks a name up compares what comes back
 * with `keyOf` again, so the table only ever decides what is read.
 */

/** Each character the comparison changes, and what it becomes (nothing, for a sign it ignores). */
export type NameFold = readonly (readonly [from: string, to: string])[]

const between = (first: number, last: number): readonly string[] =>
  Array.from({ length: last - first + 1 }, (_, index) => String.fromCodePoint(first + index))

/** The characters the table is made for: ASCII signs, Latin letters, combining marks, typography. */
const FOLDED_CHARACTERS: readonly string[] = [
  ...['\t', '\n', '\r'],
  ...between(0x20, 0x2f),
  ...between(0x3a, 0x40),
  ...between(0x5b, 0x60),
  ...between(0x7b, 0x7e),
  ...between(0xa0, 0x1_7f),
  ...between(0x2_18, 0x2_1b),
  ...between(0x3_00, 0x3_0c),
  ...between(0x3_26, 0x3_28),
  ...between(0x20_09, 0x20_0b),
  ...between(0x20_10, 0x20_27),
  ...between(0x20_2f, 0x20_3a),
  ...between(0x20_ac, 0x20_ac),
]

/** The table of a comparison: every character of {@link FOLDED_CHARACTERS} `keyOf` changes. */
export const nameFoldOf = (keyOf: (text: string) => string): NameFold =>
  FOLDED_CHARACTERS.map((from) => [from, keyOf(from)] as const).filter(([from, to]) => from !== to)

/** `text` as the database folds it: ASCII letters in lower case, then the table. */
export const foldedName = (fold: NameFold, text: string): string => {
  const table = new Map(fold)
  return [...text.replace(/[A-Z]+/g, (letters) => letters.toLowerCase())]
    .map((character) => table.get(character) ?? character)
    .join('')
}

const inTitleCase = (text: string): string =>
  text
    .toLowerCase()
    .replace(/(^|[^\p{L}\p{M}\p{N}])(\p{L})/gu, (_, before: string, letter: string) =>
      [before, letter.toUpperCase()].join('')
    )

/** The folded spellings a record of the same name as `text` may be stored under. */
export const nameSpellings = (
  fold: NameFold,
  keyOf: (text: string) => string,
  text: string
): readonly string[] => {
  const cased = [text, text.toLowerCase(), text.toUpperCase(), inTitleCase(text), keyOf(text)]
  const written = cased.flatMap((each) => [each, each.normalize('NFC'), each.normalize('NFD')])
  return [...new Set(written.map((each) => foldedName(fold, each)))]
}
