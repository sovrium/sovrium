/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isUnreadableSheetValue } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-document-read-service'
import { sheetFieldNamesOf } from '@/domain/models/app/tables/fields/field-types/advanced/sheet-document-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { logError } from '@/infrastructure/logging/logger'
import type { App } from '@/domain/models/app'

/** How many broken documents a process remembers having logged; the oldest is forgotten first. */
const REMEMBERED = 1000

/** Where a line about a broken document goes. */
type UnreadableSheetWrite = (tableName: string, recordId: string, field: string) => void

/* eslint-disable functional/immutable-data, functional/no-expression-statements -- the process's memory of the documents it already logged: one bounded set, local to the logger it closes over */

/**
 * A logger that writes `write`'s line once per table, record id and field in
 * the life of the process, the keys kept in a set of at most `limit`, the
 * oldest dropped first. Every read of a broken document meets it again; the
 * operator needs one line per document, not one per read.
 */
export const onceEachUnreadableSheet = (
  write: UnreadableSheetWrite,
  limit: number = REMEMBERED
): UnreadableSheetWrite => {
  const logged = new Set<string>()
  return (tableName, recordId, field) => {
    const key = JSON.stringify([tableName, recordId, field])
    if (logged.has(key)) return
    logged.add(key)
    if (logged.size > limit) {
      const [oldest] = logged
      if (oldest !== undefined) logged.delete(oldest)
    }
    write(tableName, recordId, field)
  }
}

/* eslint-enable functional/immutable-data, functional/no-expression-statements -- the bounded set ends with the logger */

/**
 * The one error line a road that meets an unreadable sheet document writes,
 * once per document per process: the table, the record and the field, never
 * the content. Such a value can only come from outside the engine, and the
 * operator restores it from a backup; the line tells which one.
 */
export const logUnreadableSheet: UnreadableSheetWrite = onceEachUnreadableSheet(
  (tableName, recordId, field) =>
    logError(
      `[tables] the sheet document of ${tableName} record ${recordId}, field ${field}, could not be read`,
      undefined,
      { 'sovrium.table': tableName, 'sovrium.record_id': recordId, 'sovrium.field': field }
    )
)

/**
 * Logs, once each, the sheet fields of `rows` whose stored value does not read
 * as a document: the records a read serves them as `null` in.
 */
export const logUnreadableSheetsOf = (
  app: App,
  tableName: string,
  rows: readonly Readonly<Record<string, unknown>>[]
): void => {
  const sheets = sheetFieldNamesOf(findTableByName(app.tables, tableName)?.fields ?? [])
  if (sheets.length === 0) return
  rows.forEach((row) =>
    sheets
      .filter((field) => Object.hasOwn(row, field) && isUnreadableSheetValue(row[field]))
      .forEach((field) => logUnreadableSheet(tableName, String(row['id']), field))
  )
}
