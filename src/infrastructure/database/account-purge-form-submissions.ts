/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { deleteBookingsOf, type ErasedBookingScope } from './account-purge-bookings'
import type { TransactionOn } from '@/infrastructure/database/drizzle/layer'

export type { ErasedAccount } from './account-purge-bookings'

/**
 * Erase an account's form-submission ledger rows.
 *
 * 1. The rows the user submitted. PHYSICAL delete, not a `deleted_at`
 *    tombstone and not a null-ified `submitter_user_id` — the submitted body is
 *    itself personal data (people disclose addresses and phone numbers in
 *    free-text fields), so orphaning the row would leave that data in place.
 *    Rows with a NULL `submitter_user_id` are anonymous submissions belonging
 *    to nobody and are left untouched.
 * 2. The drafts saved under the user's address (`saveAndResume`). A draft is
 *    keyed by the address its resume link was mailed to, not by an account,
 *    and holds half-typed answers — personal data like any submission. Only
 *    `draft` rows: a sent anonymous submission that merely carried the address
 *    is not the user's to have deleted by this match. An address that could
 *    not be read is never matched as an empty string.
 *
 * Before either, the bookings her submissions wrote are deleted for good with
 * their private links (`deleteBookingsOf`): they are found by the ledger rows,
 * so they go while those rows still exist. Then the `form_submission` analytics events that point at the
 * user's submissions (`properties.submissionId`, written under the `full`
 * profile) are hard-deleted, with the identifier they hold: they are selected
 * by the ledger ids, so they go while those rows still exist. An event under
 * `audience-only` names no submission and is not matched; a draft never has
 * one. Answers the storage keys of the files on those bookings' comments.
 */
export async function deleteFormSubmissionsOf(
  { tx, dialect }: TransactionOn,
  userId: string,
  erasedEmail: string | undefined,
  bookings: ErasedBookingScope
): Promise<readonly string[]> {
  const commentFiles = await deleteBookingsOf({ tx, dialect }, userId, bookings)
  const ledger = dialect.sql.systemTableRef('form_submissions')
  const events = dialect.sql.systemTableRef('analytics_events')
  const submissionId = dialect.sql.jsonExtractPath(
    sql`${sql.identifier('properties')}`,
    'submissionId'
  )
  await executeRawOn(
    dialect.kind,
    tx,
    sql`DELETE FROM ${events} WHERE event_type = 'form_submission' AND ${submissionId} IN (SELECT id FROM ${ledger} WHERE submitter_user_id = ${userId})`
  )
  await executeRawOn(
    dialect.kind,
    tx,
    sql`DELETE FROM ${ledger} WHERE submitter_user_id = ${userId}`
  )
  if (erasedEmail === undefined || erasedEmail === '') return commentFiles
  await executeRawOn(
    dialect.kind,
    tx,
    sql`DELETE FROM ${ledger} WHERE status = 'draft' AND guest_email = ${erasedEmail}`
  )
  return commentFiles
}
