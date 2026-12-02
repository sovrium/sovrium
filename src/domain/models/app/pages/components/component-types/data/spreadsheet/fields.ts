/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { coreFields } from '../../modules/core'
import { i18nFields } from '../../modules/i18n'
import { responsiveFields } from '../../modules/responsive'
import { visibilityFields } from '../../modules/visibility'
import { SheetFieldNameSchema, SheetRecordReferenceSchema, SheetTableNameSchema } from './schema'

/**
 * `spreadsheet` — a spreadsheet editor over one record's `sheet` field.
 *
 * `SpreadsheetTypeLiteral` and `spreadsheetFields` are the two names the catalogue reads
 * (it pairs a `*TypeLiteral` with its `<base>Fields` bag by convention), so
 * they are spelled exactly so.
 *
 * The component reads the document through the records API, as the person
 * viewing the page, and writes it only through the sheet operations endpoint:
 * what that person may read and write is the field's permissions, the table's
 * and the row rules', never the page's. It is a lazily loaded island; a page
 * without one pays nothing for it.
 */
export const SpreadsheetTypeLiteral = Schema.Literal('spreadsheet')

export const spreadsheetFields = {
  ...coreFields,
  ...responsiveFields,
  ...visibilityFields,
  ...i18nFields,
  table: SheetTableNameSchema,
  record: SheetRecordReferenceSchema,
  field: SheetFieldNameSchema,
}
