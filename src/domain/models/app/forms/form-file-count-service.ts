/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How many files each field of a form takes, read from what the form declares.
 *
 * A field that holds one file takes one: a `single-attachment` column, a
 * standalone `attachment` naming no `maxFiles`, a signature, whose drawing
 * arrives as a file. A field over a `multiple-attachments` column takes its own
 * `maxFiles`, else its column's, else {@link FILES_OF_AN_OPEN_FIELD}. A
 * question `submitTo.mapping` sends to a file column never takes more than
 * that column does. A name that is not in the answer takes no file at all.
 */

import { boundColumnTypes, isFileField } from './form-access-link-service'
import { fileColumnOf, isMappedQuestion, type FormFileColumn } from './form-file-column-service'

/** How many files a field taking several takes when neither it nor its column says. */
export const FILES_OF_AN_OPEN_FIELD = 100

interface CountedFieldShape {
  readonly kind: string
  readonly column?: string
  readonly name?: string
  readonly inputType?: string
  readonly maxFiles?: number
}

interface CountedFormShape {
  readonly fields: ReadonlyArray<CountedFieldShape>
  readonly submitTo: {
    readonly table?: string
    readonly mapping?: Readonly<Record<string, string>>
  }
}

interface CountedTableShape {
  readonly name: string
  readonly fields: ReadonlyArray<{
    readonly name: string
    readonly type: string
    readonly maxFiles?: unknown
  }>
}

/** The first field of an answer naming more stored files than it takes, and how many it takes. */
export interface FilesPastNumber {
  readonly field: string
  readonly takes: number
}

/**
 * How many files an answer names: one per entry sent, a name sent twice
 * counted twice. An entry left empty names none.
 */
const filesNamedIn = (value: unknown): number =>
  (Array.isArray(value) ? value : [value]).filter(
    (entry) => entry !== undefined && entry !== null && entry !== ''
  ).length

/**
 * The first field of `answers` past the number `takes` gives it, in the form's
 * order, or `undefined` when every one holds. A file already stored counts as
 * one sent does, and so does one an edit sends back.
 */
export const filesPastNumber = (
  takes: ReadonlyMap<string, number>,
  answers: Readonly<Record<string, unknown>>
): FilesPastNumber | undefined => {
  const past = Array.from(takes).find(([field, most]) => filesNamedIn(answers[field]) > most)
  return past === undefined ? undefined : { field: past[0], takes: past[1] }
}

/** The column's number, as a question the form's mapping sends to it is held to. */
const takenByColumn = (column: Readonly<FormFileColumn>): number =>
  column.type === 'single-attachment' ? 1 : (column.maxFiles ?? FILES_OF_AN_OPEN_FIELD)

/** How many files a question the form's mapping sends to a column takes: no more than the column. */
const takenByMapped = (
  form: CountedFormShape,
  tables: ReadonlyArray<CountedTableShape> | undefined,
  field: { readonly kind: string; readonly maxFiles?: number },
  name: string
): number => {
  const own = field.maxFiles ?? (field.kind === 'standalone' ? 1 : FILES_OF_AN_OPEN_FIELD)
  const column = fileColumnOf(form, tables, name)
  return column === undefined ? own : Math.min(own, takenByColumn(column))
}

/**
 * How many stored files each field may name: what it takes as files sent, and,
 * for any other question the form's mapping sends to a file column, what that
 * column takes.
 */
export const namedFilesPerField = (
  form: CountedFormShape,
  tables: ReadonlyArray<CountedTableShape> | undefined
): ReadonlyMap<string, number> => {
  const mapped = Object.keys(form.submitTo.mapping ?? {}).flatMap(
    (question): ReadonlyArray<readonly [string, number]> => {
      const column = fileColumnOf(form, tables, question)
      return column === undefined ? [] : [[question, takenByColumn(column)]]
    }
  )
  return new Map([...mapped, ...filesPerField(form, tables)])
}

/** How many files each declared field takes, by the name its files are posted under. */
export const filesPerField = (
  form: CountedFormShape,
  tables: ReadonlyArray<CountedTableShape> | undefined
): ReadonlyMap<string, number> => {
  const types = boundColumnTypes(form, tables)
  const columns = tables?.find((table) => table.name === form.submitTo.table)?.fields ?? []
  const columnMax = (name: string): number | undefined => {
    const declared = columns.find((column) => column.name === name)?.maxFiles
    return typeof declared === 'number' ? declared : undefined
  }
  /** How many files the field of a column takes. */
  const ofColumn = (name: string, own: number | undefined): number =>
    types.get(name) === 'single-attachment' ? 1 : (own ?? columnMax(name) ?? FILES_OF_AN_OPEN_FIELD)
  return new Map(
    form.fields.flatMap((field): ReadonlyArray<readonly [string, number]> => {
      const name = field.kind === 'table-field' ? field.column : field.name
      if (name === undefined || name === '') return []
      if (field.kind === 'signature') return [[name, 1]]
      if (!isFileField(field, types)) return []
      if (isMappedQuestion(form, name)) return [[name, takenByMapped(form, tables, field, name)]]
      const own = field.maxFiles
      return [[name, field.kind === 'standalone' ? (own ?? 1) : ofColumn(name, own)]]
    })
  )
}
