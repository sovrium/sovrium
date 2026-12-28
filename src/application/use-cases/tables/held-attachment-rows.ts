/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The stored rows an update lands on, read for the attachment reference check.
 *
 * A key a field already holds is no new reference (`newAttachmentReferences`),
 * so the check needs the rows as they stand. They are read only when the
 * update supplies an attachment column, so a write naming no file costs no
 * read. A row counts only as the writer's own read serves it: the records
 * API's read plan for her decides whether she reads the row at all, drops the
 * fields her field rules withhold (write-only ones included) and masks the
 * ones she reads masked, so a key in a field she is not served whole is never
 * held. Every row must be served for the exemption to apply: a row that is
 * missing, hidden from her or unreadable leaves the whole write with no held
 * rows, which exempts nothing and checks every key as new.
 */

import { Effect } from 'effect'
import { isAttachmentFieldType } from '@/domain/models/app/tables/field-type-classifier-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { logError } from '@/infrastructure/logging/logger'
import { callerServedRecords } from './permissions/caller-record-gate'
import { rawGetRecordProgram } from './read-record-programs'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App } from '@/domain/models/app'

type StoredRow = Readonly<Record<string, unknown>>

/** Whether `fields` supplies any attachment column of the table. */
const suppliesAttachment = (
  app: App,
  tableName: string,
  fields: Readonly<Record<string, unknown>>
): boolean =>
  (findTableByName(app.tables, tableName)?.fields ?? []).some(
    (field) => isAttachmentFieldType(field.type) && field.name in fields
  )

/**
 * The rows `recordIds` name, as stored, when `fields` supplies an attachment
 * column; none otherwise, and none when any of them is missing or unreadable.
 * `undefined` when `recordIds` is empty: the write creates its record.
 */
export const readHeldAttachmentRows = (input: {
  readonly session: Readonly<UserSession>
  readonly app: App
  readonly tableName: string
  readonly recordIds: readonly string[]
  readonly fields: Readonly<Record<string, unknown>>
  /** The writer whose read decides what is held: her user id, `undefined` signed out. */
  readonly servedTo: { readonly userId: string | undefined }
}) => {
  const { session, app, tableName, recordIds, fields } = input
  const table = findTableByName(app.tables, tableName)
  if (recordIds.length === 0) return Effect.succeed<readonly StoredRow[] | undefined>(undefined)
  if (table === undefined || !suppliesAttachment(app, tableName, fields)) {
    return Effect.succeed<readonly StoredRow[] | undefined>([])
  }
  return Effect.forEach(recordIds, (id) => rawGetRecordProgram(session, tableName, id, app)).pipe(
    Effect.flatMap((rows) =>
      rows.every((row) => row !== null)
        ? callerServedRecords({
            ...{ app, table, userId: input.servedTo.userId },
            records: rows as readonly StoredRow[],
          })
        : Effect.succeed([undefined])
    ),
    Effect.map((served): readonly StoredRow[] | undefined =>
      served.every((row) => row !== undefined) ? (served as readonly StoredRow[]) : []
    ),
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError('[tables] could not read the rows an update holds', cause, { tableName })
      )
    ),
    // effect-swallow: no held rows exempts nothing, so every key the update
    // names is checked as new; an unread row can only narrow what is admitted.
    Effect.orElseSucceed((): readonly StoredRow[] | undefined => []),
    Effect.withSpan('tables.read-held-attachment-rows')
  )
}
