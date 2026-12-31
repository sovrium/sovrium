/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rows of a file read as the file writes its numbers, its days and its tick
 * boxes, its empty cells set aside, at the door of the check and of the import,
 * so that everything after sees plain values (`written-rows-service`). Only the import reads this
 * way: a record written by any other road is given its values as they are.
 */

import { Effect } from 'effect'
import { FieldFormatViolationError } from '@/domain/errors/field-format-violation-error'
import { forbiddenWriteFields } from '@/domain/models/app/tables/field-write-permission-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import {
  readWrittenRows,
  unreadValueMessage,
  type ReadingOptions,
  type UnreadValue,
} from '@/domain/models/import/written-rows-service'
import type { ImportContext } from './import-reach'
import type { App } from '@/domain/models/app'

type Row = Readonly<Record<string, unknown>>

const fieldsOf = (app: App, tableName: string) =>
  findTableByName(app.tables, tableName)?.fields ?? []

/** The fields the person importing may give a value to: any other is answered as one the table does not have. */
export const writableFieldsOf = ({ app, tableName, reader }: ImportContext) => {
  const fields = fieldsOf(app, tableName)
  const writer = { role: reader.role, groups: reader.groups ?? [] }
  const given = Object.fromEntries(fields.map(({ name }) => [name, true]))
  const refused = new Set(forbiddenWriteFields(app, tableName, writer, given))
  return fields.filter(({ name }) => !refused.has(name))
}

/**
 * Read some rows: a part of a file as the whole of it is `given` to be written,
 * and an empty cell as no value, or as one emptying the record it `replaces`.
 */
export const readImportRows = (
  context: ImportContext,
  rows: readonly Row[],
  options?: ReadingOptions
) =>
  Effect.sync(() => readWrittenRows(writableFieldsOf(context), rows, options)).pipe(
    Effect.withSpan('tables.read-import-rows', {
      attributes: { 'table.name': context.tableName, rows: rows.length },
    })
  )

/** Refuse the rows of a call holding a value that is not read, each named by its place. */
export const refuseUnreadValues = (
  app: App,
  tableName: string,
  unread: readonly UnreadValue[]
): Effect.Effect<never, FieldFormatViolationError> => {
  const types = new Map(fieldsOf(app, tableName).map(({ name, type }) => [name, type]))
  const violations = unread.map((value) => ({
    field: value.field,
    message: unreadValueMessage(value, types.get(value.field) ?? ''),
    index: value.row,
  }))
  return Effect.fail(new FieldFormatViolationError(violations, 400)).pipe(
    Effect.withSpan('tables.refuse-unread-values', { attributes: { 'table.name': tableName } })
  )
}
