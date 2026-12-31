/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import {
  bookingFormNames,
  type formsBookingInto,
} from '@/domain/models/app/forms/form-appointment-slot-service'
import { forgetBookingLinks } from '@/infrastructure/database/booking-link-memory-sql'
import { forgetCascadedActivityValues } from '@/infrastructure/database/record-activity-values-sql'
import { recordIdValue } from '@/infrastructure/database/repositories/forms/booking-repository-live'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { forgetErasedRecords } from './account-purge-erased-records'
import { keptAmong, releaseKeptLinksTo } from './account-purge-legal-keep'
import type { PurgeTableAuthorship } from './account-purge-authorship'
import type { TransactionOn } from './drizzle/layer'

/** The app's forms, as far as an erasure reads them: which ones book into which table. */
export type ErasedForms = Parameters<typeof formsBookingInto>[0]

/** The account an erasure runs for, as its steps read it. */
export interface ErasedAccount {
  readonly email: string | undefined
  /** The app's name, keying the delete of the erased records' AI-field statuses. */
  readonly appId: string
  /** The app's forms: a booking form's submissions name the bookings to erase. */
  readonly forms?: ErasedForms
  /** The administrator who removed the account, when one did: the trail names her. */
  readonly erasedBy?: string
}

/** The app the erased bookings belong to: its declared tables, its name and its forms. */
export interface ErasedBookingScope {
  readonly appTables: readonly PurgeTableAuthorship[]
  readonly appId: string
  readonly forms?: ErasedForms
}

/**
 * Which of the records `booked` of `table` go. Those that stay, with an
 * organisation or for the law, lose her private link; the kept records linked
 * to those that go let go of them.
 */
const bookingsToDelete = async (
  on: TransactionOn,
  userId: string,
  appTables: readonly PurgeTableAuthorship[],
  { table, booked }: { readonly table: PurgeTableAuthorship; readonly booked: readonly string[] }
): Promise<readonly string[]> => {
  const tableName = table.name
  const staying =
    table.staysWithOrganization === true
      ? new Set(booked)
      : await keptAmong(on, userId, appTables, { tableName, ids: booked })
  if (staying.size > 0) await forgetBookingLinks(on.tx, on.dialect, { tableName }, [...staying])
  const ids = booked.filter((id) => !staying.has(id))
  if (ids.length > 0) await releaseKeptLinksTo(on, appTables, tableName, { ids })
  return ids
}

/**
 * Delete for good the bookings an account's own submissions wrote, with their
 * private links, BEFORE the ledger rows naming them go.
 *
 * The road is the ledger, never the link: her submissions (`submitter_user_id`)
 * of a form with an appointment question name the record each wrote, and the
 * table it wrote it in. That table is the one read, never the one the form
 * books into today: a form moved to another table left its earlier bookings in
 * the former one, where hers are deleted, and an id alone would name somebody
 * else's record in the new one. A submission naming no table deletes no record:
 * every submission that wrote one names it. A cancelled booking, whose link was spent, and a started
 * one, whose link the daily sweep removed, are found the same way as a live
 * one. Each delete is scoped by that table, so a record of the same id
 * in another table is never touched; only tables the app declares are read;
 * a form booking into no table deletes no record; and a booking made signed
 * out with her address belongs to no account and stays. The id is bound in
 * its column's own type, so the delete uses the primary key's index. The
 * AI-field statuses, translations and comments of the deleted records go with
 * them, as for any record deleted for good. Answers the storage keys of the
 * files of those comments, whose bytes go once the erasure committed. A booking
 * in a table held by organisations is the organisation's: it stays, with its
 * comments, and only her private link to it goes. So does one the law keeps.
 */
export async function deleteBookingsOf(
  { tx, dialect }: TransactionOn,
  userId: string,
  { appTables, appId, forms }: ErasedBookingScope
): Promise<readonly string[]> {
  let commentFiles: readonly string[] = []
  const ledger = dialect.sql.systemTableRef('form_submissions')
  const formNames = bookingFormNames(forms)
  if (formNames.length === 0) return commentFiles
  for (const table of appTables) {
    const { name: tableName } = table
    const rows = await executeRawOn(
      dialect.kind,
      tx,
      sql`SELECT DISTINCT linked_record_id AS id FROM ${ledger}
          WHERE submitter_user_id = ${userId} AND linked_record_id IS NOT NULL
            AND linked_record_table = ${tableName}
            AND form_name IN (${sql.join(
              formNames.map((form) => sql`${form}`),
              sql`, `
            )})`
    )
    const booked = rows.map((row) => String(row['id']))
    if (booked.length === 0) continue
    const ids = await bookingsToDelete({ tx, dialect }, userId, appTables, { table, booked })
    if (ids.length === 0) continue
    // The records the database deletes with them are read while they still exist.
    const cascaded = await forgetCascadedActivityValues(tx, dialect, tableName, { ids })
    await executeRawOn(
      dialect.kind,
      tx,
      sql`DELETE FROM ${sql.identifier(sanitizeTableName(tableName))}
          WHERE id IN (${sql.join(
            ids.map((id) => sql`${recordIdValue(id)}`),
            sql`, `
          )})`
    )
    const relation = sanitizeTableName(tableName)
    const scope = { appId, tables: appTables, cascades: new Map([[relation, cascaded]]) }
    commentFiles = [
      ...commentFiles,
      ...(await forgetErasedRecords({ tx, dialect }, scope, [{ table: relation, ids }])),
    ]
  }
  return commentFiles
}
