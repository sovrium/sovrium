/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The answers of a form's colour questions, as the server reads, checks and
 * stores them: a standalone `inputType: color` and a table field bound to a
 * `color` column. A colour is `#rrggbb`, six hexadecimal digits after a `#`,
 * stored in lower case; an empty answer is no answer. Anything else (a colour
 * name, a three-digit hex, an `rgb()` call, a padded value) is refused, on
 * every road: the page's picker, a JSON client, a post without JavaScript, a
 * resumed draft and an edit all go through here.
 */

/** A colour as stored: `#` and six hexadecimal digits. */
const COLOUR = /^#[0-9a-f]{6}$/i

/** The parts of a form field this reading needs. */
export interface ColourField {
  readonly kind: string
  readonly name?: string | undefined
  readonly column?: string | undefined
  readonly inputType?: string | undefined
}

/** A column of the table a form writes, as far as its type goes. */
export interface ColourColumn {
  readonly name: string
  readonly type?: string | undefined
}

/** The names the colour questions of a form are posted under. */
export const colourQuestionsOf = (
  fields: readonly ColourField[],
  columns: readonly ColourColumn[] = []
): readonly string[] =>
  fields.flatMap((field) => {
    if (field.kind === 'standalone' && field.inputType === 'color' && field.name !== undefined) {
      return [field.name]
    }
    if (field.kind !== 'table-field' || field.column === undefined) return []
    const type = columns.find((column) => column.name === field.column)?.type
    return type === 'color' ? [field.column] : []
  })

/** Whether `value` is no answer: absent, null or empty. */
const isUnanswered = (value: unknown): boolean =>
  value === undefined || value === null || value === ''

/**
 * A colour answer as stored: `#rrggbb` in lower case, `undefined` for no
 * answer, or `false` for a value that is not a colour.
 */
export const normalisedColour = (value: unknown): string | undefined | false => {
  if (isUnanswered(value)) return undefined
  return typeof value === 'string' && COLOUR.test(value) ? value.toLowerCase() : false
}

/** The colour questions whose answer is not a colour, in the form's order. */
export const colourRefusalsOf = (
  questions: readonly string[],
  values: Readonly<Record<string, unknown>>
): readonly string[] => questions.filter((name) => normalisedColour(values[name]) === false)

/**
 * The answers with each colour written `#rrggbb` in lower case and an empty
 * colour left out, so an untouched colour stores nothing; every other answer
 * as it was.
 */
export const withNormalisedColours = (
  questions: readonly string[],
  values: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  const asked = new Set(questions)
  return Object.fromEntries(
    Object.entries(values).flatMap(([name, value]) => {
      if (!asked.has(name)) return [[name, value] as const]
      const colour = normalisedColour(value)
      if (colour === undefined) return []
      return [[name, typeof colour === 'string' ? colour : value] as const]
    })
  )
}

/** The column types a colour answer is written into. */
const COLOUR_COLUMN_TYPES: ReadonlySet<string> = new Set(['single-line-text', 'color'])

/**
 * The columns a standalone colour question named after a column writes into: a
 * `single-line-text` or `color` column of the form's table carrying its name,
 * as an address is written into the column it is named after.
 */
export const colourColumnsOf = (
  form: { readonly fields: readonly ColourField[] },
  columns: readonly ColourColumn[]
): readonly string[] =>
  form.fields.flatMap((field) =>
    field.kind === 'standalone' &&
    field.inputType === 'color' &&
    field.name !== undefined &&
    columns.some(
      (column) => column.name === field.name && COLOUR_COLUMN_TYPES.has(column.type ?? '')
    )
      ? [field.name]
      : []
  )
