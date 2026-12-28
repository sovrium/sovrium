/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Erasure of the table-webhook deliveries about an erased user (GDPR Art. 17).
 *
 * A delivery's payload is a snapshot of the record as it was written — the
 * values of a user field, a `created-by` stamp, a record she authored. So
 * erasing her hard-deletes, in the erasure's transaction, every outbox row —
 * pending or settled — whose subjects name her, or whose record is one the
 * erasure deletes or empties (the set the run scrub already uses), together
 * with the delivery-log rows of those deliveries. A pending delivery about
 * her is therefore never sent, and one being attempted is not attempted again
 * nor logged (`webhook-delivery-series.ts`). Redacting and still delivering was refused: a
 * receiver would get a record emptied of what made it about someone, which
 * tells it nothing true.
 */

import { sql, type SQL } from 'drizzle-orm'
import { Cause, Effect, Exit } from 'effect'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { logError, logInfo } from '@/infrastructure/logging/logger'
import { afterWritesNaming } from './account-hold'
import { emptyCallsAskedBy, forgetApprover } from './account-purge-held-calls'
import { discardHeldRunsOfErased } from './account-purge-held-runs'
import { closeRequestsOnErasedRecords } from './account-purge-record-locks'
import { lockRunsOfErasure } from './account-purge-run-reach'
import { forgetFirstStarter } from './account-purge-run-starter'
import { scrubRunsReading } from './account-purge-runs'
import { closeRunsWaitingOn } from './account-purge-waiting-runs'
import type { ErasedRecords } from './account-purge-runs'
import type {
  DatabaseService,
  Dialect,
  TransactionOn,
} from '@/infrastructure/database/drizzle/layer'

const outbox = (dialect: Dialect): SQL => dialect.sql.systemTableRef('webhook_outbox')
const subjects = (dialect: Dialect): SQL => dialect.sql.systemTableRef('webhook_outbox_subjects')

const idList = (ids: readonly string[]): SQL =>
  sql.join(
    ids.map((id) => sql`${id}`),
    sql`, `
  )

/** The outbox rows about one erased record set, table by table. */
const deliveriesAboutRecords = async (
  { tx, dialect }: TransactionOn,
  records: ErasedRecords
): Promise<readonly string[]> => {
  // One statement at a time: a transaction handle runs its statements in order.
  const perTable = await [...records]
    .filter(([, ids]) => ids.size > 0)
    .reduce<Promise<readonly string[]>>(async (found, [table, ids]) => {
      const rows = await executeRawOn(
        dialect.kind,
        tx,
        sql`SELECT id FROM ${outbox(dialect)}
             WHERE table_name = ${table} AND record_id IN (${idList([...ids])})`
      )
      return [...(await found), ...rows.map((row) => String(row['id']))]
    }, Promise.resolve([]))
  return perTable
}

/**
 * Delete every webhook delivery about `userId` — outbox rows, their subjects,
 * and their delivery-log rows. Resolves how many deliveries went.
 */
const deleteWebhookDeliveriesAbout = async (
  { tx, dialect }: TransactionOn,
  userId: string,
  records: ErasedRecords
): Promise<number> => {
  const naming = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT DISTINCT outbox_id FROM ${subjects(dialect)} WHERE user_id = ${userId}`
  )
  const ids = [
    ...new Set([
      ...naming.map((row) => String(row['outbox_id'])),
      ...(await deliveriesAboutRecords({ tx, dialect }, records)),
    ]),
  ]
  return deleteDeliveries({ tx, dialect }, ids)
}

/** Delete these deliveries — outbox rows, subjects and log rows. Resolves how many. */
const deleteDeliveries = async (
  { tx, dialect }: TransactionOn,
  ids: readonly string[]
): Promise<number> => {
  if (ids.length === 0) return 0
  // A delivery that owed something has a log only once it settled; the log
  // exists wherever a table declares webhooks, which is what made the outbox
  // row in the first place.
  const deleteLogs = () =>
    executeRawOn(
      dialect.kind,
      tx,
      sql`DELETE FROM _webhook_deliveries WHERE delivery_id IN (${idList(ids)})`
    )
  await deleteLogs()
  await executeRawOn(
    dialect.kind,
    tx,
    sql`DELETE FROM ${subjects(dialect)} WHERE outbox_id IN (${idList(ids)})`
  )
  await executeRawOn(
    dialect.kind,
    tx,
    sql`DELETE FROM ${outbox(dialect)} WHERE id IN (${idList(ids)})`
  )
  // Once more: a delivery that ended meanwhile wrote its log as the line above waited
  // for it (`webhook-delivery-settlement.ts`). None is written once the row is gone. The
  // first pass keeps the order of locks the retention takes: the log, then the outbox.
  await deleteLogs()
  return ids.length
}

/**
 * Once an erasure has committed on PostgreSQL: the deliveries naming `userId` that
 * writes under way were storing meanwhile, which her erasure could neither see
 * nor hold (`announceNaming`). It waits for those writes, holding nothing, so
 * they go before the erasure is answered. Never rejects: the account is gone
 * already. A failure is logged, and the hourly retention removes what it left
 * ({@link deleteDeliveriesOfGoneAccounts}). SQLite has one writer: none is under way.
 */
export const removeDeliveriesStoredMeanwhile = async (
  database: DatabaseService,
  userId: string
): Promise<void> => {
  if (database.dialect.sql.singleWriter) return
  const exit = await Effect.runPromiseExit(
    afterWritesNaming(database, userId, (on) => deleteWebhookDeliveriesAbout(on, userId, new Map()))
  )
  if (Exit.isFailure(exit)) {
    logError(
      '[account-purge] the deliveries of writes under way were not cleared; the hourly retention retries',
      Cause.squash(exit.cause),
      { userId }
    )
  } else if (exit.value > 0) {
    logInfo('[account-purge] withdrew the deliveries that writes under way had stored', {
      userId,
      deliveries: String(exit.value),
    })
  }
}

/**
 * Delete every delivery naming an account that no longer exists, for an erasure
 * whose server stopped right after its commit. Resolves how many went.
 */
export const deleteDeliveriesOfGoneAccounts = async (on: TransactionOn): Promise<number> => {
  const { tx, dialect } = on
  const rows = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT DISTINCT outbox_id FROM ${subjects(dialect)} s
         WHERE NOT EXISTS (SELECT 1 FROM ${dialect.sql.authTableRef('user')} u WHERE u.id = s.user_id)`
  )
  return deleteDeliveries(
    on,
    rows.map((row) => String(row['outbox_id']))
  )
}

/**
 * Step 0 of the erasure: the automation runs that read what it reaches keep
 * their steps and lose every value (`account-purge-runs.ts`), the retries of a
 * run she started no longer say so (`account-purge-run-starter.ts`), and the webhook
 * deliveries about her go. The first and the last read `records` — collected before anything below
 * deletes or empties them. What the approval requests hold of her goes too
 * (`account-purge-held-calls.ts`). The runs whose trigger names her stop waiting here
 * (`account-purge-waiting-runs.ts`), and are emptied once this commits
 * (`account-purge-run-people.ts`).
 * Answers `records`, for the steps after it.
 */
export const scrubWhatErasureReaches = async (
  { tx, dialect }: TransactionOn,
  { userId, address }: { readonly userId: string; readonly address: string | undefined },
  records: ErasedRecords
): Promise<ErasedRecords> => {
  await lockRunsOfErasure({ tx, dialect }, userId, records)
  // A frozen record never refuses the erasure: its waiting requests close first.
  await closeRequestsOnErasedRecords({ tx, dialect }, records)
  await emptyCallsAskedBy({ tx, dialect }, userId)
  await forgetApprover({ tx, dialect }, userId, address)
  await discardHeldRunsOfErased({ tx, dialect }, userId, records)
  await closeRunsWaitingOn({ tx, dialect }, userId)
  await scrubRunsReading({ tx, dialect }, records)
  await forgetFirstStarter({ tx, dialect }, userId)
  await deleteWebhookDeliveriesAbout({ tx, dialect }, userId, records)
  return records
}
