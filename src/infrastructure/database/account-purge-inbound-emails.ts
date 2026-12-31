/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The received email an erased account's address sent: the email trigger's
 * ledger rows from it and the attachments they stored, hard-deleted inside the
 * erasure's transaction, the files' bytes after its commit
 * (`account-purge-objects.ts`), and every run the messages led to.
 *
 * The runs can be many, and one transaction over them would hold everything else
 * up. They are looked for before the erasure ({@link receivedRunsOf}). Its
 * transaction leaves the ledger one bare line for each run to delete, and closes
 * what waits ({@link leaveReceivedRuns}). The runs, then these lines, are deleted
 * right after it, in short transactions ({@link deleteReceivedRuns}); what a stop
 * leaves there is an expired message to the sweep of received email.
 *
 * Only a VERIFIED address is matched, as the export matches it: a stranger
 * could otherwise erase another person's mail by registering her address.
 */

import { inArray, sql } from 'drizzle-orm'
import { readableAddress } from '@/domain/models/app/auth/anonymous-sign-in-service'
import { fileStorageMetadataTable } from '@/infrastructure/database/drizzle/dialect-schema'
import { executeRawOn, type RawSqlRunner } from '@/infrastructure/database/sql/dialect-execute'
import { logError } from '@/infrastructure/logging/logger'
import {
  deleteCatalogRowsWhere,
  filesStayingRecordsName,
  leaveFilesToStayingRecords,
} from './account-purge-objects'
import { deleteCensusRows } from './account-purge-steps'
import { RUN_WAITS } from './account-purge-waiting-runs'
import { deleteRunsLedBy, runsLedBy, runsOfMessagesFrom, runsReceivedFrom } from './mail-led-runs'
import { leaveLines, removeLines } from './mail-led-runs-lines'
import { chunksOf, inList, inTurn } from './sql/statement-slices'
import type { PurgeTableAuthorship } from './account-purge-authorship'
import type { DatabaseService, Dialect, TransactionOn } from './drizzle/layer'

/** The account's address when it is verified, lower-cased; read before its row goes. */
const verifiedAddressOf = async (
  { tx, dialect }: { readonly tx: Readonly<RawSqlRunner>; readonly dialect: Dialect },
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
 * catalog keys deleted, whose bytes the caller removes after the commit. An
 * attachment a staying record names (an organisation's, or one the law keeps)
 * stays with it.
 */
export async function deleteInboundEmailsOf(
  { tx, dialect }: TransactionOn,
  userId: string,
  appTables: readonly PurgeTableAuthorship[]
): Promise<readonly string[]> {
  const address = await verifiedAddressOf({ tx, dialect }, userId)
  if (address === undefined) return []
  const ledger = dialect.sql.systemTableRef('inbound_emails')
  const rows = (await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT file_ids FROM ${ledger} WHERE from_address = ${address}`
  )) as readonly { file_ids: unknown }[]
  if (rows.length === 0) return []
  await executeRawOn(dialect.kind, tx, sql`DELETE FROM ${ledger} WHERE from_address = ${address}`)
  const received = rows.flatMap((row) => fileIdsOf(row.file_ids))
  if (received.length === 0) return []
  const files = fileStorageMetadataTable()
  const named = inArray(files.key, [...received])
  const kept = await filesStayingRecordsName({ tx, dialect }, appTables, named)
  const keys = received.filter((key) => !kept.has(key))
  return keys.length === 0 ? [] : deleteCatalogRowsWhere(tx, inArray(files.key, keys))
}

/** What the messages of an account led to, as it stood before its erasure. */
export interface ReceivedRuns {
  /** The runs her messages started, started again included. */
  readonly started: readonly string[]
  /** These and every run they led to. */
  readonly led: readonly string[]
}

/** The runs the messages from the account's verified address led to: reads alone. */
export const receivedRunsOf = async (
  database: DatabaseService,
  userId: string
): Promise<ReceivedRuns> => {
  const { client, dialect } = database
  const address = await verifiedAddressOf({ tx: client, dialect }, userId)
  if (address === undefined) return { started: [], led: [] }
  const started = await runsReceivedFrom(database, address)
  return { started, led: await runsLedBy(database, started) }
}

/** The statuses of a run that has not ended: it waits, or is under way and may wait next. */
const NOT_ENDED = [...RUN_WAITS, 'queued', 'running']

/**
 * Inside the erasure, while the account and its ledger rows are still there:
 * leave a line (`mail-led-runs-lines.ts`) for each run her messages started, one
 * that came since `found` was read included, and for each run of `found` that has
 * not ended, which then goes on no more; and delete the approvals the runs of
 * `found` ask for. Answers the runs that have a line. The runs' own rows are not
 * written: each is large, and the transaction would hold everything else up.
 */
export const leaveReceivedRuns = async (
  on: TransactionOn,
  userId: string,
  found: ReceivedRuns
): Promise<readonly string[]> => {
  const { tx, dialect } = on
  const address = await verifiedAddressOf(on, userId)
  if (address === undefined) return []
  const goingOn = await inTurn(chunksOf(found.led), async (chunk) => {
    const ids = inList(chunk)
    await executeRawOn(
      dialect.kind,
      tx,
      sql`DELETE FROM ${dialect.sql.systemTableRef('automation_approval_requests')}
          WHERE run_id IN (${ids}) OR agent_run_id IN (${ids})`
    )
    const rows = await executeRawOn(
      dialect.kind,
      tx,
      sql`SELECT id FROM ${dialect.sql.systemTableRef('automation_runs')}
          WHERE id IN (${ids}) AND status IN (${inList(NOT_ENDED)})`
    )
    return rows.map((row) => String(row['id']))
  })
  const leaving = [
    ...new Set([...found.started, ...(await runsOfMessagesFrom(on, address)), ...goingOn.flat()]),
  ]
  await leaveLines(tx, leaving)
  return leaving
}

/** Once the erasure is committed: delete the runs `leaving` and all they led to, then their lines. Never rejects. */
export const deleteReceivedRuns = async (
  database: DatabaseService,
  leaving: readonly string[]
): Promise<void> => {
  if (leaving.length === 0) return
  try {
    await deleteRunsLedBy(database, leaving)
    await removeLines(database.client, leaving)
  } catch (error) {
    logError(
      '[account-purge] runs received email led to were not all deleted; the sweep of received email deletes the rest',
      error
    )
  }
}

/**
 * The census rows of the erased account (`deleteCensusRows`), then the received
 * email of its verified address: the catalog keys both deleted, in that order.
 * The files that staying records name are left to them first.
 */
export async function deleteCensusAndInboundEmailRows(
  on: TransactionOn,
  userId: string,
  appTables: readonly PurgeTableAuthorship[]
): Promise<readonly string[]> {
  await leaveFilesToStayingRecords(on, userId, appTables)
  const censusKeys = await deleteCensusRows(on, userId)
  return [...censusKeys, ...(await deleteInboundEmailsOf(on, userId, appTables))]
}
