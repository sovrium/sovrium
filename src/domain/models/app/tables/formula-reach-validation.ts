/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A formula reads the fields of its own record, never another table.
 *
 * Today's translator hands a formula's text to the database, so a sub-query
 * or a quoted name of another table would be computed by it. Two refusals keep
 * a formula to its own record, on both engines, whatever reading of the text
 * an engine takes ({@link formulaTextReadings}):
 *
 * - the word `SELECT` outside single-quoted text, except the one legacy
 *   spelling of a list's unique values, `ARRAY(SELECT DISTINCT unnest FROM
 *   unnest(<x>))`, recognised exactly, `<x>` holding no `SELECT` of its own;
 * - the words `TABLE` and `VALUES` outside single-quoted text and quoted
 *   names, each a whole word in any letter case: `TABLE` always, `VALUES`
 *   unless it reads a field of the table named `values`, and never before an
 *   opening parenthesis;
 * - a quoted name that is not a field of the formula's own table, compared in
 *   any letter case.
 *
 * A third keeps a formula to the formula language: a call to a name the
 * language does not list, even under the name of one of the table's fields,
 * and any call qualified with a dot.
 */

import { characterSentence } from './formula-character-validation'
import { FORMULA_KEYWORDS } from './formula-keywords'
import { formulaTextReadings } from './formula-read-set-service'
import { SPECIAL_FIELDS, validateFormulaFields } from './table-formula-validation'

/** The slice of a field these checks read. */
interface FieldLike {
  readonly name: string
  readonly type: string
  readonly formula?: unknown
}

type ValidationError = { readonly message: string; readonly path: ReadonlyArray<string> }

/** The opening of the legacy unique-values form, up to the parenthesis that opens `<x>`. */
const UNIQUE_VALUES_OPENING =
  /(?<![\w$])ARRAY\s*\(\s*SELECT\s+DISTINCT\s+unnest\s+FROM\s+unnest\s*\(/gi

/** The word SELECT, in any letter case. */
const SELECT_WORD = /(?<![A-Za-z0-9_])select(?![A-Za-z0-9_])/i

/** A double-quoted name, a quote inside it doubled. */
const QUOTED_NAME = /"((?:[^"]|"")*)"/g

/** The word TABLE, whole, in any letter case. */
const TABLE_WORD = /(?<![\p{L}\p{N}_$])table(?![\p{L}\p{N}_$])/iu

/** The word VALUES, whole, in any letter case, with the parenthesis that may follow it. */
const VALUES_WORD = /(?<![\p{L}\p{N}_$])values(?![\p{L}\p{N}_$])(\s*\()?/giu

/**
 * The position just past the parenthesis closing the one opened before
 * `start`, a double-quoted name read as one token; `undefined` when it is
 * never closed.
 */
const closingParenthesis = (text: string, start: number): number | undefined =>
  [...text.slice(start).matchAll(/"(?:[^"]|"")*"?|[()]/g)].reduce<{
    readonly depth: number
    readonly end: number | undefined
  }>(
    (state, token) => {
      if (state.end !== undefined || token[0].startsWith('"')) return state
      const depth = token[0] === '(' ? state.depth + 1 : state.depth - 1
      return { depth, end: depth === 0 ? start + token.index + 1 : undefined }
    },
    { depth: 1, end: undefined }
  ).end

/**
 * `reading` with every exact legacy unique-values form replaced by its `(<x>)`.
 * A form whose `<x>` is never closed, or followed by anything but the
 * parenthesis closing `ARRAY(`, is left as written, so its SELECT is refused.
 */
const withoutUniqueValuesForms = (reading: string): string => {
  const opening = [...reading.matchAll(UNIQUE_VALUES_OPENING)].at(0)
  if (opening === undefined) return reading
  const bodyStart = opening.index + opening[0].length
  const bodyEnd = closingParenthesis(reading, bodyStart)
  const tail = bodyEnd === undefined ? undefined : /^\s*\)/.exec(reading.slice(bodyEnd))
  if (bodyEnd === undefined || tail === null || tail === undefined) {
    // Not the exact form: keep this SELECT, and read on past it for another.
    const rest = reading.slice(bodyStart)
    return `${reading.slice(0, bodyStart)}${withoutUniqueValuesForms(rest)}`
  }
  const body = reading.slice(bodyStart, bodyEnd - 1)
  const rest = reading.slice(bodyEnd + tail[0].length)
  return `${reading.slice(0, opening.index)}(${body})${withoutUniqueValuesForms(rest)}`
}

/** Whether `reading` holds a SELECT outside the legacy unique-values form. */
const holdsSelect = (reading: string): boolean =>
  SELECT_WORD.test(withoutUniqueValuesForms(reading))

/**
 * The SQL word `reading` uses outside its quoted names that a formula cannot:
 * `TABLE`, or `VALUES` where it reads no field (the table has none of that
 * name, or the word opens a parenthesis).
 */
const foreignWord = (reading: string, hasValuesField: boolean): string | undefined => {
  const code = reading.replace(QUOTED_NAME, '""')
  if (TABLE_WORD.test(code)) return 'TABLE'
  return [...code.matchAll(VALUES_WORD)].some((match) => !hasValuesField || match[1] !== undefined)
    ? 'VALUES'
    : undefined
}

/** The first SQL word a formula cannot use, SELECT first, in any of `readings`. */
const reachingWord = (readings: readonly string[], hasValuesField: boolean): string | undefined =>
  readings.some(holdsSelect)
    ? 'SELECT'
    : readings
        .map((reading) => foreignWord(reading, hasValuesField))
        .find((word) => word !== undefined)

/**
 * The first SQL word a condition written in the formula language cannot use
 * (`SELECT`, `TABLE`, `VALUES`), in any reading of it; read for a condition
 * that names no field called `values`.
 */
export const firstReachingWord = (formula: string): string | undefined =>
  reachingWord(formulaTextReadings(formula), false)

/** The first quoted name of `reading` that is no field of the table, compared in any case. */
const foreignQuotedName = (reading: string, ownNames: ReadonlySet<string>): string | undefined =>
  [...reading.matchAll(QUOTED_NAME)]
    .map((match) => (match[1] ?? '').replace(/""/g, '"'))
    .find((name) => !ownNames.has(name.toLowerCase()))

/** How a formula may quote a name: as written in it, as a sentence prints it, and in words. */
const QUOTE_STYLES = [
  {
    written: (name: string) => `"${name.replace(/"/g, '""')}"`,
    printed: (name: string) => `"${name}"`,
    how: 'in double quotes',
  },
  {
    written: (name: string) => `\`${name.replace(/`/g, '``')}\``,
    printed: (name: string) => `\`${name}\``,
    how: 'between backticks',
  },
  {
    written: (name: string) => `[${name}]`,
    printed: (name: string) => `[${name}]`,
    how: 'between square brackets',
  },
] as const

/**
 * `name` with the quotes the formula wrote it in, and their name: the spelling
 * met first in the formula's text, double quotes when none is met as written.
 */
const quotedAsWritten = (formula: string, name: string): string => {
  const style =
    QUOTE_STYLES.map((each) => ({ each, at: formula.indexOf(each.written(name)) }))
      .filter(({ at }) => at >= 0)
      .toSorted((left, right) => left.at - right.at)
      .at(0)?.each ?? QUOTE_STYLES[0]
  return `${style.printed(name)} ${style.how}`
}

/** S3 (SELECT, TABLE, VALUES) or S3b for one formula, `undefined` when it keeps to its own record. */
const reachSentence = (
  tableName: string,
  field: string,
  formula: string,
  ownNames: ReadonlySet<string>
): string | undefined => {
  const readings = formulaTextReadings(formula)
  const subject = `Formula field '${field}' of table '${tableName}'`
  const word = reachingWord(readings, ownNames.has('values'))
  if (word !== undefined) {
    return `${subject} uses ${word}, which a formula cannot use: a formula reads the fields of its own record and calls formula functions.`
  }
  const foreign = readings
    .map((reading) => foreignQuotedName(reading, ownNames))
    .find((name) => name !== undefined)
  return foreign === undefined
    ? undefined
    : `${subject} names ${quotedAsWritten(formula, foreign)}, which is not a field of table '${tableName}'; write text between single quotes.`
}

/** The first sentence `sentenceOf` gives a formula of `table`, with the formula's path. */
const firstFormulaSentence = (
  table: { readonly fields: ReadonlyArray<FieldLike> },
  sentenceOf: (field: string, formula: string) => string | undefined
): ValidationError | undefined =>
  table.fields
    .map((field, index) => ({ field, index }))
    .flatMap(({ field, index }) => {
      if (field.type !== 'formula' || typeof field.formula !== 'string') return []
      const message = sentenceOf(field.name, field.formula)
      return message === undefined ? [] : [{ message, path: ['fields', String(index), 'formula'] }]
    })
    .at(0)

/**
 * The first formula of `table` that reaches past its own record: a `SELECT`,
 * a `TABLE` or a `VALUES` that reads no field (S3), or a quoted name that is
 * no field of the table (S3b). `undefined` when every formula keeps to its own
 * record.
 */
export const validateFormulaReach = (table: {
  readonly name: string
  readonly fields: ReadonlyArray<FieldLike>
}): ValidationError | undefined => {
  const ownNames: ReadonlySet<string> = new Set([
    ...table.fields.map((field) => field.name.toLowerCase()),
    ...SPECIAL_FIELDS,
  ])
  return firstFormulaSentence(table, (field, formula) =>
    reachSentence(table.name, field, formula, ownNames)
  )
}

/** One part of a called name: double-quoted (a quote inside it doubled) or bare. */
const NAME_PART = String.raw`(?:"(?:[^"]|"")*"|[\p{L}_][\p{L}\p{N}_$]*)`

/**
 * A number (consumed whole, so its exponent is never a name), or a name
 * qualified with dots or not (a dot before it included), followed or not by
 * the parenthesis that makes it a call. White space of any kind may sit around a dot and before the
 * parenthesis; a comment there is already a space in the readings that strip it.
 */
const NAME_OR_CALL = new RegExp(
  String.raw`\p{N}[\p{L}\p{N}_.]*|(\.\s*)?(${NAME_PART}(?:\s*\.\s*${NAME_PART})*)(\s*\()?`,
  'gu'
)

/** A called name as a sentence prints it: quotes removed, lower case, dots kept. */
const printedCallName = (name: string): string =>
  [...name.matchAll(new RegExp(NAME_PART, 'gu'))]
    .map((part) => (part[0].startsWith('"') ? part[0].slice(1, -1).replace(/""/g, '"') : part[0]))
    .join('.')
    .toLowerCase()

/**
 * The first name `reading` calls that is no formula function: a qualified
 * call (dots, or a dot before it) whatever its last part, or an unqualified
 * name outside the formula vocabulary, compared in any letter case.
 */
const foreignCall = (reading: string): string | undefined =>
  [...reading.matchAll(NAME_OR_CALL)]
    .filter((match) => match[2] !== undefined && match[3] !== undefined)
    .map((match) => ({ name: printedCallName(match[2] ?? ''), qualified: match[1] !== undefined }))
    .find(({ name, qualified }) => qualified || name.includes('.') || !FORMULA_KEYWORDS.has(name))
    ?.name

/** The first name a condition written in the formula language calls that is no formula function. */
export const firstForeignCall = (formula: string): string | undefined =>
  formulaTextReadings(formula)
    .map(foreignCall)
    .find((name) => name !== undefined)

/**
 * The first formula of `table` that calls a function outside the formula
 * language (S3c). It runs after the sentences that tell a refused function
 * and an unknown field, so what it meets is a call under a field's name, or a
 * qualified one. `undefined` when every formula calls formula functions only.
 */
export const validateFormulaCalls = (table: {
  readonly name: string
  readonly fields: ReadonlyArray<FieldLike>
}): ValidationError | undefined =>
  firstFormulaSentence(table, (field, formula) => {
    const called = formulaTextReadings(formula)
      .map(foreignCall)
      .find((name) => name !== undefined)
    return called === undefined
      ? undefined
      : `Formula field '${field}' of table '${table.name}' calls ${called}(), which is not a formula function: a formula reads the fields of its own record and calls formula functions.`
  })

/**
 * The first formula of `table` holding, outside quoted text, a character
 * outside the formula language (S3d). `undefined` when every formula keeps to
 * the language's characters.
 */
export const validateFormulaCharacters = (table: {
  readonly name: string
  readonly fields: ReadonlyArray<FieldLike>
}): ValidationError | undefined =>
  firstFormulaSentence(table, (field, formula) => characterSentence(table.name, field, formula))

/**
 * Every load check of a table's formulas, the first refusal winning: a formula
 * is written in the language's characters (S3d), keeps to its own record (S3,
 * S3b), then its syntax, a refused function, an unknown field and a circle are
 * told as before, then a call outside the formula language (S3c).
 */
export const validateFormulaLanguage = (table: {
  readonly name: string
  readonly fields: ReadonlyArray<{
    readonly name: string
    readonly type: string
    readonly formula?: string
  }>
}): ValidationError | undefined =>
  validateFormulaCharacters(table) ??
  validateFormulaReach(table) ??
  validateFormulaFields(table.fields) ??
  validateFormulaCalls(table)
