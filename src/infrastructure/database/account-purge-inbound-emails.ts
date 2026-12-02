/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The received email an erased account's address sent: the email trigger's
 * ledger rows from it, the attachments they stored and the runs they started
 * with their steps, all hard-deleted inside the erasure's transaction, the
 * files' bytes after its commit (`account-purge-objects.ts`).
 *
 * Only a VERIFIED address is matched, as the export matches it: a stranger
 * could otherwise erase another person's mail by registering her address.
 */

import { inArray, sql } from 'drizzle-orm'
import { readableAddress } from '@/domain/models/app/auth/anonymous-sign-in-service'
import { fileStorageMetadataTable } from '@/infrastructure/database/drizzle/dialect-schema'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { deleteCatalogRowsWhere } from './account-purge-objects'
import { inList } from './account-purge-runs'
import { deleteCensusRows } from './account-purge-steps'
import type { TransactionOn } from './drizzle/layer'

/** The account's address when it is verified, lower-cased; read before its row goes. */
const verifiedAddressOf = async (
  { tx, dialect }: TransactionOn,
  userId: string
): Promise<string | undefined> => {
  const rows = (await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT email, email_verified AS verified FROM ${dialect.sql.authTableRef('user')} WHERE id = ${userId}`
  )) as readonly { email: string | null; verified: boolean | number | null }[]
  const row = rows[0]
  const verified = row?.verified === true || row?.verified === 1
  // A placeholder (a guest's, a phone account's) is no address anyone sent mail from.
  const address = readableAddress(row?.email ?? null)
  return verified && address !== null && address !== undefined ? address.toLowerCase() : undefined
}

/** The file keys of a ledger row, whatever the driver handed back for the JSON column. */
const fileIdsOf = (value: unknown): readonly string[] => {
  const parsed: unknown = typeof value === 'string' ? JSON.parse(value) : value
  return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []
}

/**
 * Erase the received email of the account's verified address, and answer the
 * catalog keys deleted, whose bytes the caller removes after the commit.
 */
export async function deleteInboundEmailsOf(
  { tx, dialect }: TransactionOn,
  userId: string
): Promise<readonly string[]> {
  const address = await verifiedAddressOf({ tx, dialect }, userId)
  if (address === undefined) return []
  const ledger = dialect.sql.systemTableRef('inbound_emails')
  const rows = (await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT run_id, file_ids FROM ${ledger} WHERE from_address = ${address}`
  )) as readonly { run_id: string | null; file_ids: unknown }[]
  if (rows.length === 0) return []
  const runIds = rows.flatMap((row) => (row.run_id === null ? [] : [row.run_id]))
  if (runIds.length > 0) {
    // The runs go with their steps (`ON DELETE CASCADE` on the run).
    await executeRawOn(
      dialect.kind,
      tx,
      sql`DELETE FROM ${dialect.sql.systemTableRef('automation_runs')} WHERE id IN (${inList(runIds)})`
    )
  }
  await executeRawOn(dialect.kind, tx, sql`DELETE FROM ${ledger} WHERE from_address = ${address}`)
  const keys = rows.flatMap((row) => fileIdsOf(row.file_ids))
  return keys.length === 0
    ? []
    : deleteCatalogRowsWhere(tx, inArray(fileStorageMetadataTable().key, [...keys]))
}

/**
 * The census rows of the erased account (`deleteCensusRows`), then the received
 * email of its verified address: the catalog keys both deleted, in that order.
 */
export async function deleteCensusAndInboundEmailRows(
  on: TransactionOn,
  userId: string
): Promise<readonly string[]> {
  const censusKeys = await deleteCensusRows(on, userId)
  return [...censusKeys, ...(await deleteInboundEmailsOf(on, userId))]
}
