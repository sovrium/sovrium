/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A formula is written in the characters of the formula language (S3d).
 *
 * The other load checks read a formula through three readings
 * ({@link formulaTextReadings}) whose names are ASCII, while both engines take
 * any other character as part of a name. So a formula holds, outside quoted
 * text, only ASCII letters, digits, the underscore, the plain space, the tab,
 * the line feed, the carriage return and the formula's operators and
 * punctuation. Quoted text is text between single quotes and a name between
 * double quotes, as each reading delimits them; a character is refused when
 * ANY reading leaves it outside such text. This check runs first, before the
 * readings are trusted with anything.
 */

import { formulaQuotedSpans, type QuotedSpan } from './formula-read-set-service'

/** One character of the formula language, outside quoted text. */
const LANGUAGE_CHARACTER = /^[A-Za-z0-9_ \t\n\r(),.:+\-*/%^|&=<>!~?[\]{}"'`]$/

/** A printable character: a letter, a mark, a number, a punctuation or a symbol. */
const PRINTABLE = /^[\p{L}\p{M}\p{N}\p{P}\p{S}]$/u

/** One character of the formula as written, with where it sits. */
interface Placed {
  readonly character: string
  /** Its first UTF-16 unit, for the readings' spans. */
  readonly offset: number
  /** Its position in characters (code points), from 1. */
  readonly position: number
}

/** Every character of `formula`, a code point each, with its offset and position. */
const placedCharacters = (formula: string): readonly Placed[] =>
  [...formula.matchAll(/[\s\S]/gu)].map((match, index) => ({
    character: match[0],
    offset: match.index,
    position: index + 1,
  }))

/** Whether `offset` sits inside one of `spans`. */
const insideOne = (spans: readonly QuotedSpan[], offset: number): boolean =>
  spans.some(([start, end]) => offset >= start && offset < end)

/** The character as the sentence names it. */
const describedCharacter = (character: string): string =>
  PRINTABLE.test(character)
    ? `the character '${character}'`
    : `a non-printing character (U+${(character.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, '0')})`

/**
 * The first character of `formula` outside the formula language that some
 * reading leaves outside quoted text, with its position; `undefined` when
 * there is none.
 */
export const firstForeignCharacter = (
  formula: string
): { readonly what: string; readonly position: number } | undefined => {
  const readings = formulaQuotedSpans(formula)
  const found = placedCharacters(formula).find(
    ({ character, offset }) =>
      !LANGUAGE_CHARACTER.test(character) && readings.some((spans) => !insideOne(spans, offset))
  )
  return found === undefined
    ? undefined
    : { what: describedCharacter(found.character), position: found.position }
}

/** S3d for one formula of `table`, `undefined` when it keeps to the language's characters. */
export const characterSentence = (
  tableName: string,
  field: string,
  formula: string
): string | undefined => {
  const found = firstForeignCharacter(formula)
  return found === undefined
    ? undefined
    : `Formula field '${field}' of table '${tableName}' holds ${found.what} at position ${found.position}, which a formula cannot use outside text between single quotes: outside it, a formula is written in ASCII letters, digits, underscores, plain spaces, tabs, line breaks and the formula's operators.`
}
