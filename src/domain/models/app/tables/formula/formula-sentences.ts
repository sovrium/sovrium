/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The refusal and notice sentences of a table formula, word for word as
 * the language's rules write them. `<f>` is the field's name, `<t>` the
 * table's. Nothing else in the module spells a refusal.
 */

/** Which field of which table a sentence speaks of. */
export interface FormulaSubject {
  readonly field: string
  readonly table: string
}

const subject = ({ field, table }: FormulaSubject): string =>
  `Formula field '${field}' of table '${table}'`

/** S1: an unknown function, with the nearest catalogue spelling when one is within two edits. */
export const unknownFunctionSentence = (
  at: FormulaSubject,
  written: string,
  nearest?: string | undefined
): string =>
  `${subject(at)} calls ${written}(), which is not a formula function.${nearest === undefined ? '' : ` Did you mean ${nearest}()?`}`

/** S2: a call with the wrong number of arguments. `arity` reads `1`, `1 or 2`, `2 to 4`, `at least 1`. */
export const aritySentence = (
  at: FormulaSubject,
  name: string,
  count: number,
  arity: string
): string => `${subject(at)} calls ${name}() with ${count} arguments; ${name}() takes ${arity}.`

/** S2b: a literal or a fixed-type field of the wrong type. */
export const argumentTypeSentence = (
  at: FormulaSubject,
  name: string,
  found: string,
  expected: string
): string => `${subject(at)} gives ${name}() a ${found} where it takes a ${expected}.`

/** S3: a token outside the closed vocabulary. */
export const closedVocabularySentence = (at: FormulaSubject, token: string): string =>
  `${subject(at)} uses ${token}, which a formula cannot use: a formula reads the fields of its own record and calls formula functions.`

/** S4a, checked before the formula is read. */
export const tooLongSentence = (at: FormulaSubject, length: number, limit: number): string =>
  `${subject(at)} is ${length} characters long; a formula holds at most ${limit}.`

/** S4b: a level is a call or an operator wrapping another; parentheses add none. */
export const tooDeepSentence = (at: FormulaSubject, depth: number, limit: number): string =>
  `${subject(at)} nests ${depth} levels deep; a formula nests at most ${limit}.`

/** S4c. */
export const tooWideSentence = (at: FormulaSubject, count: number, limit: number): string =>
  `${subject(at)} reads ${count} fields; a formula reads at most ${limit}.`

/** S5: the circle starts at its first field in the table's order and follows the references. */
export const circleSentence = (table: string, circle: readonly string[]): string =>
  `Formula fields of table '${table}' read each other in a circle: ${circle.join(' → ')}. Remove one of these references.`

/** What S6 says cannot be read. */
export type UnreadableReason =
  | 'an operator is missing its operand'
  | 'a parenthesis is not closed'
  | 'a text is not closed'
  | 'comparisons do not chain'
  | `unexpected ${string}`

/** S6: the formula cannot be read at a 1-based character position. */
export const unreadableSentence = (
  at: FormulaSubject,
  position: number,
  what: UnreadableReason
): string => `${subject(at)} cannot be read at character ${position}: ${what}.`

/** S7. */
export const patternSentence = (at: FormulaSubject, name: string): string =>
  `${subject(at)} gives ${name}() a pattern a formula cannot run: back-references, look-around and nested quantifiers are not allowed, and a pattern holds at most 256 characters.`

/** S8. */
export const localeSentence = (at: FormulaSubject, locale: string): string =>
  `${subject(at)} asks for the locale '${locale}', which formulas do not know; the locales are de, en, es, fr, it, nl and pt.`

/** S8b. */
export const timeZoneSentence = (at: FormulaSubject, zone: string): string =>
  `${subject(at)} asks for the time zone '${zone}', which is not an IANA time zone.`

/** S9. */
export const emailSentence = (at: FormulaSubject): string =>
  `${subject(at)} calls EMAIL(), which a formula cannot use: a member's address is shown by the user field itself.`

/** S12: a cell reference in a table formula. */
export const cellReferenceSentence = (at: FormulaSubject, reference: string): string =>
  `${subject(at)} reads ${reference}, a cell reference; a table formula reads fields by name.`

/** S12: `current` outside a list function. */
export const currentOutsideListSentence = (at: FormulaSubject): string =>
  `${subject(at)} uses current outside a list function; current is the element a list function reads.`

/** What N1 names as a cause of a blank. */
export type BlankCause =
  | 'a division by zero'
  | 'a text that is not a number'
  | 'a date that does not exist'
  | 'a result over its size limit'
  | 'ERROR()'

/** N1 (notice): a formula that can meet an error and does not guard it. */
export const blankOnErrorNotice = (at: FormulaSubject, causes: readonly BlankCause[]): string =>
  `${subject(at)} answers blank where its formula meets an error (${causes.join(', ')}); IFERROR() gives another value instead.`
