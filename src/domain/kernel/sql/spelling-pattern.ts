/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { spellingClassOf } from '../matching/letter-spellings'
import { plainLetters } from '../matching/plain-letters'
import { escapeRegExp } from '../sanitize/escape-regexp'
import { likePatternOf } from './like-pattern'

/**
 * The patterns a database searches a term with, whatever the accents and the
 * capitals of the term or of the text: one character class per letter,
 * `[EeÈ-Ëè-ë…]`, and every other character as written. Each is bound as one
 * parameter.
 *
 * The longest class takes 54 bytes, so a term of 500 letters, the longest a
 * search accepts, makes a pattern of about 28,000 bytes at most: under the
 * 50,000 SQLite allows a `GLOB`.
 */

const patternsOf = (term: string, asWritten: (character: string) => string): readonly string[] =>
  Array.from(plainLetters(term), (character) => {
    const spellings = spellingClassOf(character)
    return spellings === undefined ? asWritten(character) : `[${spellings}]`
  })

/** The SQLite `GLOB` pattern of a text holding `term`; `*`, `?` and `[` match themselves. */
export const spellingGlobOf = (term: string): string =>
  `*${patternsOf(term, (character) => (/[*?[]/.test(character) ? `[${character}]` : character)).join('')}*`

/** The PostgreSQL regular expression (`~`) of a text holding `term`. */
export const spellingRegexOf = (term: string): string => patternsOf(term, escapeRegExp).join('')

/**
 * The letters PostgreSQL searches for at little cost: a little past them, a text
 * costs about six times more to read, and about fifteen times more at 500 letters.
 */
const OPENING_LETTERS = 32

/**
 * The regular expression of the opening letters of a long `term`, which every
 * text holding the whole of it holds; `undefined` for a term short enough to be
 * searched for as it is.
 */
export const spellingOpeningRegexOf = (term: string): string | undefined => {
  const patterns = patternsOf(term, escapeRegExp)
  return patterns.length > OPENING_LETTERS ? patterns.slice(0, OPENING_LETTERS).join('') : undefined
}

/** The `LIKE` pattern of a lower-cased text holding `term` written without accents. */
export const plainLikePatternOf = (term: string): string =>
  likePatternOf('contains', plainLetters(term))
