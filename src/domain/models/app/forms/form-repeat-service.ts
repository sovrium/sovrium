/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rows of a repeating group (a `repeat` field), as the server reads them.
 *
 * A JSON client posts a group's rows as a list of objects under its name. A
 * page posts each row's answers one key each, `<group>.<index>.<column>`,
 * which are folded here into that list, in index order, a removed row's gap
 * closed. A key naming a column the group does not ask is dropped, and so is
 * anything a row holds that is not text, a number, a boolean or a list of them.
 *
 * The shapes are structural, like the rest of the forms helpers.
 */

import { REPEAT_DEFAULT_MAX_ROWS, REPEAT_ROWS_CEILING } from './fields/repeat'

/** A repeating group as this reading needs it. */
export interface RepeatGroupShape {
  readonly kind: 'repeat'
  readonly name: string
  readonly label: string
  readonly table: string
  readonly link: string
  readonly fields: ReadonlyArray<{ readonly column: string; readonly required?: boolean }>
  readonly minRows?: number
  readonly maxRows?: number
  readonly required?: boolean
  readonly rowLabel?: string
}

/** The repeating groups of a form, in declaration order. */
export const repeatGroupsOf = (form: {
  readonly fields: ReadonlyArray<{ readonly kind: string }>
}): readonly RepeatGroupShape[] =>
  form.fields.filter((field): field is RepeatGroupShape => field.kind === 'repeat')

/** The fewest rows a group takes: its `minRows`, else 1 when required, else 0. */
export const minRowsOf = (group: Readonly<RepeatGroupShape>): number =>
  group.minRows ?? (group.required === true ? 1 : 0)

/** The most rows a group takes: its `maxRows`, else 10; never above 50. */
export const maxRowsOf = (group: Readonly<RepeatGroupShape>): number =>
  Math.min(group.maxRows ?? REPEAT_DEFAULT_MAX_ROWS, REPEAT_ROWS_CEILING)

/** The rows a page draws: those it is served with, else `minRows`, and at least one. */
export const drawnRowCountOf = (group: Readonly<RepeatGroupShape>, served: number): number =>
  Math.min(Math.max(served, minRowsOf(group), 1), maxRowsOf(group))

/** The name a row's answer is posted under on a page: `<group>.<index>.<column>`. */
export const repeatAnswerName = (group: string, index: number, column: string): string =>
  `${group}.${String(index)}.${column}`

/** A row's answer kept: text, a number, a boolean, or a list of them. */
const keptAnswer = (value: unknown): boolean =>
  typeof value === 'string' ||
  typeof value === 'number' ||
  typeof value === 'boolean' ||
  (Array.isArray(value) &&
    value.every((entry) => typeof entry === 'string' || typeof entry === 'number'))

/** One posted row, less every key the group does not ask and every value it cannot hold. */
const cleanRow = (
  group: Readonly<RepeatGroupShape>,
  row: unknown
): Readonly<Record<string, unknown>> => {
  if (typeof row !== 'object' || row === null || Array.isArray(row)) return {}
  const columns = new Set(group.fields.map((field) => field.column))
  return Object.fromEntries(
    Object.entries(row as Readonly<Record<string, unknown>>).filter(
      ([key, value]) => columns.has(key) && keptAnswer(value)
    )
  )
}

/** The page keys of one group: `<group>.<index>.<column>`, read as index and column. */
const pageKeyOf = (
  group: string,
  key: string
): { readonly index: number; readonly column: string } | undefined => {
  if (!key.startsWith(`${group}.`)) return undefined
  const match = /^(\d{1,4})\.([A-Za-z_][A-Za-z0-9_]*)$/.exec(key.slice(group.length + 1))
  if (match === null) return undefined
  return { index: Number(match[1]), column: match[2]! }
}

/**
 * The rows a page posted for `group`, one per index it names, in index order.
 * More than {@link REPEAT_ROWS_CEILING} past the group's `maxRows` are never built:
 * a page cannot post them, and the count is refused anyway.
 */
const pageRowsOf = (
  group: Readonly<RepeatGroupShape>,
  body: Readonly<Record<string, unknown>>
): readonly Readonly<Record<string, unknown>>[] | undefined => {
  const entries = Object.entries(body).flatMap(([key, value]) => {
    const parsed = pageKeyOf(group.name, key)
    return parsed === undefined ? [] : [{ ...parsed, value }]
  })
  if (entries.length === 0) return undefined
  const indexes = [...new Set(entries.map((entry) => entry.index))]
    .toSorted((a, b) => a - b)
    .slice(0, maxRowsOf(group) + 1)
  return indexes.map((index) =>
    cleanRow(
      group,
      Object.fromEntries(
        entries
          .filter((entry) => entry.index === index)
          .map((entry) => [entry.column, entry.value] as const)
      )
    )
  )
}

/**
 * The body with each group's rows as one list under its name: a list posted
 * as is (each row cleaned, and no more than one past the group's `maxRows`
 * read), or the page keys folded; every page key removed. A group neither
 * posted nor drawn is left out.
 */
export const foldRepeatRows = (
  form: { readonly fields: ReadonlyArray<{ readonly kind: string }> },
  body: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  const groups = repeatGroupsOf(form)
  if (groups.length === 0) return body
  const withoutPageKeys = Object.fromEntries(
    Object.entries(body).filter(
      ([key]) => !groups.some((group) => pageKeyOf(group.name, key) !== undefined)
    )
  )
  return groups.reduce<Readonly<Record<string, unknown>>>((acc, group) => {
    const posted = body[group.name]
    if (Array.isArray(posted)) {
      // Bounded before any row is read: one past the maximum is enough to refuse.
      const rows = posted.slice(0, maxRowsOf(group) + 1).map((row) => cleanRow(group, row))
      return { ...acc, [group.name]: rows }
    }
    const pageRows = pageRowsOf(group, body)
    if (pageRows === undefined) {
      const { [group.name]: _dropped, ...rest } = acc
      return rest
    }
    return { ...acc, [group.name]: pageRows }
  }, withoutPageKeys)
}

/** The rows a body holds for a group: its list, or none. */
export const rowsOf = (value: unknown): readonly Readonly<Record<string, unknown>>[] =>
  Array.isArray(value)
    ? value.filter(
        (row): row is Readonly<Record<string, unknown>> =>
          typeof row === 'object' && row !== null && !Array.isArray(row)
      )
    : []

/** The body without any group's rows: what the form's own record and checks read. */
export const withoutRepeatRows = (
  form: { readonly fields: ReadonlyArray<{ readonly kind: string }> },
  body: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  const names = new Set(repeatGroupsOf(form).map((group) => group.name))
  if (names.size === 0) return body
  return Object.fromEntries(Object.entries(body).filter(([key]) => !names.has(key)))
}

/** A question of a group's row as its rows are listed: the column it answers, and its label. */
export interface RowQuestion {
  readonly name: string
  readonly label: string
}

/**
 * A group's rows as text, one line per row, each « Label: value; Label: value »
 * in the row's question order: what the CSV export, the mailed copy of the
 * answers and the review step list. `textOf` writes one answer (a choice by its
 * label, a CSV value neutralised); an empty answer, and an empty row, are left out.
 */
export const repeatRowLines = <Q extends RowQuestion>(
  questions: ReadonlyArray<Q>,
  value: unknown,
  textOf: (question: Q, answer: unknown) => string
): readonly string[] =>
  rowsOf(value)
    .map((row) =>
      questions
        .flatMap((question) => {
          const text = textOf(question, row[question.name])
          return text === '' ? [] : [`${question.label}: ${text}`]
        })
        .join('; ')
    )
    .filter((line) => line !== '')
