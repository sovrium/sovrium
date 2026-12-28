/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which column of its table a form's question fills, and what that column says
 * of the files it takes.
 *
 * A question fills the column `submitTo.mapping` sends it to, whatever the
 * question is called, else the column a table-bound question names. A form is
 * held to that column alike on both roads: the bucket its files go to
 * (`resolveFormBucket`), the types, the size and the number it takes, and the
 * right to name a stored file.
 *
 * The shapes are structural, like the rest of the forms helpers.
 */

import { fileFieldNames } from './form-access-link-service'

/** The column types that hold files. */
const FILE_COLUMN_TYPES: ReadonlySet<string> = new Set([
  'single-attachment',
  'multiple-attachments',
])

/** The part of a form these helpers read. */
export interface FiledFormShape {
  readonly fields: ReadonlyArray<{
    readonly kind: string
    readonly column?: string
    readonly name?: string
    readonly inputType?: string
  }>
  readonly submitTo: {
    readonly table?: string | undefined
    readonly mapping?: Readonly<Record<string, string>> | undefined
  }
}

/** An attachment column as a form's question is held to it. */
export interface FormFileColumn {
  readonly name: string
  readonly type: string
  readonly bucket?: string
  readonly allowedFileTypes?: readonly string[]
  readonly maxFileSize?: number
  readonly maxFiles?: number
}

/** The part of the app's tables these helpers read. */
export type FiledTables =
  | ReadonlyArray<{
      readonly name: string
      readonly fields: ReadonlyArray<{ readonly name: string; readonly type: string }>
    }>
  | undefined

/** The column `submitTo.mapping` sends the answer to `question` to, when it names one. */
const mappedColumnOf = (form: FiledFormShape, question: string): string | undefined => {
  const mapping = form.submitTo.mapping ?? {}
  return Object.hasOwn(mapping, question) ? mapping[question] : undefined
}

/** The name the answer to `question` is stored under: its mapping's column, else its own. */
export const storedAnswerName = (form: FiledFormShape, question: string): string =>
  mappedColumnOf(form, question) ?? question

/** The question whose answer is stored under `name`: the one a refusal of that answer is about. */
export const questionStoredAs = (form: FiledFormShape, name: string): string =>
  Object.entries(form.submitTo.mapping ?? {}).find(([, column]) => column === name)?.[0] ?? name

/** Whether `submitTo.mapping` names the column the answer to `question` fills. */
export const isMappedQuestion = (form: FiledFormShape, question: string): boolean =>
  mappedColumnOf(form, question) !== undefined

/** The attachment column the answer to `question` fills, `undefined` when it fills none. */
export const fileColumnOf = (
  form: FiledFormShape,
  tables: FiledTables,
  question: string
): FormFileColumn | undefined => {
  const bound = form.fields.some(
    (field) => field.kind === 'table-field' && field.column === question
  )
  const name = mappedColumnOf(form, question) ?? (bound ? question : undefined)
  if (form.submitTo.table === undefined || name === undefined) return undefined
  return tables
    ?.find((table) => table.name === form.submitTo.table)
    ?.fields.find((column) => column.name === name && FILE_COLUMN_TYPES.has(column.type))
}

/** The questions taking a file whose answer fills no attachment column. */
export const unfiledFileQuestions = (
  form: FiledFormShape,
  tables: Parameters<typeof fileFieldNames>[1]
): readonly string[] =>
  [...fileFieldNames(form as Parameters<typeof fileFieldNames>[0], tables)].filter(
    (question) => fileColumnOf(form, tables, question) === undefined
  )
