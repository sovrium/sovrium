/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * "Can a column of a file fill this field?", asked once for the dialog that
 * offers a file's columns their fields and for the check and the import that
 * take the rows: what the dialog does not offer, both refuse.
 *
 * A file fills what a person would type. It does not fill what the app works
 * out, the days and the people the app records itself, a button, a link read
 * from the other side (it holds nothing of its own), nor a sheet, written by
 * its own operations only. A field an AI writes is typed over by hand on every
 * other road, and so is one a file fills.
 */

import { isEngineDateField } from './engine-date-name-service'
import { isFieldReadableByCaller } from './field-read-filter-service'
import { forbiddenWriteFields, type FieldWriter } from './field-write-permission-service'
import { isReadonlyComputedFieldType } from './fields/field'
import { SYSTEM_STAMPED_FIELD_TYPES } from './fields/field-types/catalog'
import { findTableByName } from './table-lookup-service'
import type { App } from '@/domain/models/app'

/** A field as this rule reads it. */
interface FieldShape {
  readonly name: string
  readonly type: string
  readonly relationType?: unknown
}

/** Whether a column of a file can fill `field`. */
export const isFillableByFile = (field: FieldShape): boolean =>
  !isReadonlyComputedFieldType(field.type) &&
  !SYSTEM_STAMPED_FIELD_TYPES.has(field.type) &&
  !isEngineDateField(field) &&
  field.type !== 'button' &&
  field.type !== 'sheet' &&
  !(field.type === 'relationship' && field.relationType === 'one-to-many')

/**
 * The first field, in the table's order, that no file can fill and one of
 * `rows` names, whatever value it gives. One the writer may not read, or may
 * not write, is left to the field rules: they answer it without naming it.
 */
export const unfillableFieldNamed = (
  app: App,
  tableName: string,
  writer: FieldWriter,
  rows: readonly Readonly<Record<string, unknown>>[]
): string | undefined =>
  findTableByName(app.tables, tableName)?.fields.find(
    (field) =>
      !isFillableByFile(field) &&
      rows.some((row) => Object.hasOwn(row, field.name)) &&
      forbiddenWriteFields(app, tableName, writer, { [field.name]: undefined }).length === 0 &&
      isFieldReadableByCaller(app, tableName, writer, field.name)
  )?.name
