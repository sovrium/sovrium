/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  recordedSheetSummaryOf,
  SHEET_SUMMARIES_COLUMN,
  sheetFieldNamesOf,
  sheetFieldSetOf,
} from '@/domain/models/app/tables/fields/field-types/advanced/sheet-document-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import type { App } from '@/domain/models/app'

/**
 * The columns a read answering several records leaves out: each `sheet`
 * field's document, which it lists by the summary recorded beside it.
 */
export const sheetColumnsOf = (app: App | undefined, tableName: string): readonly string[] =>
  sheetFieldNamesOf(findTableByName(app?.tables, tableName)?.fields ?? [])

/**
 * The rows of a list, read without any sheet document, with each `sheet`
 * field holding the summary recorded at its last batch (the empty document's
 * for a record never written) and the summaries column itself gone. The read
 * rules then decide, field by field, who sees a summary, as they decide any
 * field.
 */
export const withRecordedSheetSummaries = (
  app: App | undefined,
  tableName: string,
  rows: readonly Record<string, unknown>[]
): readonly Record<string, unknown>[] => {
  const keys = sheetFieldSetOf(app?.tables, tableName)
  if (keys.size === 0) return rows
  return rows.map((row) => {
    const { [SHEET_SUMMARIES_COLUMN]: _recorded, ...fields } = row
    return {
      ...fields,
      ...Object.fromEntries(
        [...keys].map(([name, key]) => [name, recordedSheetSummaryOf(row, key)])
      ),
    }
  })
}
