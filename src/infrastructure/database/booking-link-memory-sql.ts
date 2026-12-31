/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { FORGET_SLICE } from '@/infrastructure/database/ai-compute-status-sql'
import { executeRawOn, type RawSqlRunner } from '@/infrastructure/database/sql/dialect-execute'
import type { Dialect } from '@/infrastructure/database/drizzle/layer'

/**
 * Delete the private booking links of records deleted for good, in the
 * transaction that deleted them: a booking erased leaves no link row behind.
 * Records of a table no appointment question writes into have none, and the
 * delete finds nothing. With `erasedForms` (the forms booking into the
 * table), the form submissions that made those bookings go too: a booking's
 * delete for good is the whole erasure of what it collected.
 */
export const forgetBookingLinks = async (
  tx: Readonly<RawSqlRunner>,
  dialect: Dialect,
  scope: { readonly tableName: string; readonly erasedForms?: readonly string[] | undefined },
  recordIds: readonly unknown[]
): Promise<void> => {
  await forgetBookingSubmissions(tx, dialect, scope.erasedForms ?? [], recordIds)
  const slices = Array.from({ length: Math.ceil(recordIds.length / FORGET_SLICE) }, (_, i) =>
    recordIds.slice(i * FORGET_SLICE, (i + 1) * FORGET_SLICE)
  )
  await slices.reduce<Promise<void>>(async (previous, slice) => {
    await previous
    await executeRawOn(
      dialect.kind,
      tx,
      sql`DELETE FROM ${dialect.sql.systemTableRef('booking_links')}
          WHERE table_name = ${scope.tableName}
            AND record_id IN (${sql.join(
              slice.map((id) => sql`${String(id)}`),
              sql`, `
            )})`
    )
  }, Promise.resolve())
}

/** Delete the ledger rows of these forms that made these records, in slices. */
const forgetBookingSubmissions = async (
  tx: Readonly<RawSqlRunner>,
  dialect: Dialect,
  formNames: readonly string[],
  recordIds: readonly unknown[]
): Promise<void> => {
  if (formNames.length === 0 || recordIds.length === 0) return
  const forms = sql.join(
    formNames.map((name) => sql`${name}`),
    sql`, `
  )
  const slices = Array.from({ length: Math.ceil(recordIds.length / FORGET_SLICE) }, (_, i) =>
    recordIds.slice(i * FORGET_SLICE, (i + 1) * FORGET_SLICE)
  )
  await slices.reduce<Promise<void>>(async (previous, slice) => {
    await previous
    await executeRawOn(
      dialect.kind,
      tx,
      sql`DELETE FROM ${dialect.sql.systemTableRef('form_submissions')}
          WHERE form_name IN (${forms})
            AND linked_record_id IN (${sql.join(
              slice.map((id) => sql`${String(id)}`),
              sql`, `
            )})`
    )
  }, Promise.resolve())
}
