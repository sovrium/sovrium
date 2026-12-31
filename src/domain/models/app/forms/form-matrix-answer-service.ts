/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A matrix question's answer: one object keyed by row value, each row holding
 * the column value chosen, or a list of them when the matrix takes several
 * answers per row. A page posts each row's control under `name[row]`, so the
 * answer is folded back into its object here; a client posting JSON sends the
 * object itself.
 */

/** A `matrix` as the config writes it. */
export interface MatrixConfig {
  readonly rows: ReadonlyArray<{ readonly value: string }>
  readonly columns: ReadonlyArray<{ readonly value: string }>
  readonly multiple?: boolean
}

/** What a matrix question accepts. */
export interface MatrixQuestion {
  readonly kind: 'matrix'
  readonly name: string
  readonly rows: ReadonlyArray<string>
  readonly columns: ReadonlyArray<string>
  readonly multiple: boolean
  readonly required: boolean
}

/** The question a matrix field asks, posted under `name`. */
export const matrixQuestionOf = (
  name: string,
  matrix: MatrixConfig,
  required: boolean
): MatrixQuestion => ({
  kind: 'matrix',
  name,
  rows: matrix.rows.map((row) => row.value),
  columns: matrix.columns.map((column) => column.value),
  multiple: matrix.multiple === true,
  required,
})

/** The row a page key such as `last_visit[speed]` answers, when it is one of `name`'s. */
const rowOfKey = (name: string, key: string): string | undefined =>
  key.startsWith(`${name}[`) && key.endsWith(']') ? key.slice(name.length + 1, -1) : undefined

/** A row's posted answer as the matrix stores it: a list when it takes several. */
const rowAnswer = (value: unknown, multiple: boolean): unknown =>
  multiple && !Array.isArray(value) ? [value] : value

/**
 * The body with a page's `name[row]` keys folded into the matrix's one answer
 * object. A body already holding the answer under `name` is left as it is.
 */
export const foldMatrixAnswer = (
  question: MatrixQuestion,
  body: Readonly<Record<string, unknown>>
): Readonly<Record<string, unknown>> => {
  const posted = Object.entries(body).flatMap(([key, value]) => {
    const row = rowOfKey(question.name, key)
    return row === undefined ? [] : [[key, row, value] as const]
  })
  if (posted.length === 0) return body
  const rest = Object.fromEntries(
    Object.entries(body).filter(([key]) => rowOfKey(question.name, key) === undefined)
  )
  const answer = Object.fromEntries(
    posted.map(([, row, value]) => [row, rowAnswer(value, question.multiple)])
  )
  return Object.hasOwn(body, question.name) ? rest : { ...rest, [question.name]: answer }
}

/** True when a row holds an answer. */
const isAnswered = (value: unknown): boolean =>
  Array.isArray(value) ? value.length > 0 : value !== undefined && value !== null && value !== ''

/** Why a row's answer is one the matrix does not offer, if it is. */
const rowFault = (question: MatrixQuestion, row: string, value: unknown): string | undefined => {
  // A row the matrix does not list is a key the client wrote: never echoed back.
  if (!question.rows.includes(row)) return 'names a row it does not ask'
  if (question.multiple) {
    const listed =
      Array.isArray(value) &&
      new Set(value).size === value.length &&
      value.every((item) => question.columns.includes(item))
    return listed ? undefined : `takes a list of distinct column values for row '${row}'`
  }
  return typeof value === 'string' && question.columns.includes(value)
    ? undefined
    : `takes one of its column values for row '${row}'`
}

/**
 * Why a matrix answer is refused, if it is: it is not an object keyed by row, it
 * names a row or a column the matrix does not list, it sends a list to a matrix
 * taking one answer per row, or a required matrix leaves a row unanswered.
 */
export const matrixFault = (question: MatrixQuestion, value: unknown): string | undefined => {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    return 'takes an object keyed by row'
  const entries = Object.entries(value as Readonly<Record<string, unknown>>)
  const fault = entries.reduce<string | undefined>(
    (acc, [row, answer]) => acc ?? rowFault(question, row, answer),
    undefined
  )
  if (fault !== undefined) return fault
  const answered = new Set(entries.filter(([, answer]) => isAnswered(answer)).map(([row]) => row))
  const missing = question.rows.find((row) => !answered.has(row))
  return question.required && missing !== undefined
    ? `needs every row answered; row '${missing}' is not`
    : undefined
}
