/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type SQL } from 'drizzle-orm'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { formsBookingInto } from '@/domain/models/app/forms/form-appointment-slot-service'
import { rowAsItStood } from '@/domain/models/app/tables/realtime-announcement-service'
import {
  retentionCutoff,
  tableRetentionPlans,
  type RetentionCutoff,
  type TableRetentionPlan,
} from '@/domain/models/app/tables/retention-service'
import { forgetAiComputeStatuses } from '@/infrastructure/database/ai-compute-status-sql'
import { sweepOrphanAiStatusesOn } from '@/infrastructure/database/ai-status-orphans'
import { forgetBookingLinks } from '@/infrastructure/database/booking-link-memory-sql'
import { asEngineWrite } from '@/infrastructure/database/engine-write'
import {
  RetentionSweepFailure,
  inReadWriteTransaction,
  isReadOnlyRefusal,
} from '@/infrastructure/database/read-write-sweep'
import {
  forgetCascadedActivityValues,
  forgetRecordActivityValues,
} from '@/infrastructure/database/record-activity-values-sql'
import { forgetRecordTranslations } from '@/infrastructure/database/record-translation-memory-sql'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { tableIdentifier } from '@/infrastructure/database/table-queries/statement/validation'
import { pruneTemplateRuns } from '@/infrastructure/database/template-run-retention'
import { logInfo } from '@/infrastructure/logging/logger'
import { resolveOperatorTimezone } from '@/infrastructure/process/operator-timezone'
import { publishRecordChanges } from '@/infrastructure/realtime/record-change-publisher'
import { bumpWriteGenerations } from '@/infrastructure/server/cache/write-generations'
import type { App } from '@/domain/models/app'
import type { DatabaseService, Dialect } from '@/infrastructure/database/drizzle/layer'

type Runner = Parameters<typeof executeRawOn>[1]

type Row = Readonly<Record<string, unknown>>

/**
 * The table retention EXECUTOR: `tables[].retention: { field?, days }`.
 *
 * Deletes, for good (standing rule S5), every row of a table whose `field` is
 * older than its window — trashed or not — in batches of {@link BATCH_SIZE}
 * until nothing past the window is left, so a backlog empties in one sweep
 * without one giant statement. Quiet by construction: a raw `DELETE`, outside
 * every record write program, so no record automation, table webhook or
 * activity-log entry follows. It is still a write the readers hear of: each
 * committed batch moves the table's write generation and is announced on its
 * change stream (`announceSwept`), so an open grid drops the rows and no
 * cached answer outlives them. One log line per table, every sweep, says how
 * many rows went and how many a `restrict` relationship kept. Each delete runs
 * in a transaction opened READ WRITE (`read-write-sweep.ts`), so the sweep
 * keeps freeing space on a managed PostgreSQL that has gone read-only for lack
 * of disk; a delete the server still refuses for that reason is raised as a
 * sweep failure rather than counted as rows a link kept.
 *
 * Values are bound parameters and identifiers `sql.identifier` (S3). The
 * comparison is per dialect: on SQLite a datetime is TEXT, read through
 * `julianday` so any spelling the engine reads compares as an instant, and a
 * date through `date`; on PostgreSQL the bound cutoff is cast to the column's
 * kind. An empty `field` compares as NULL, so the row is kept.
 *
 * A table frozen by an approval request is swept like any other: a row past
 * its window was due to go whatever the review, so each delete is an engine
 * write (`engine-write.ts`), which the lock lets through. The exemption covers
 * the sweep's own transaction and nothing else. On PostgreSQL it is the
 * transaction-local setting, set inside the transaction the sweep opened on
 * its own connection, which holds only the sweep's statements and forgets the
 * setting at commit or rollback. On SQLite the table's lock triggers are set
 * aside and put back inside that transaction: the connection serialises
 * transactions, so no other write runs while they are aside, and a failure
 * rolls the DDL back with the rest, leaving the triggers installed. A waiting
 * request raised on a record the sweep removes ends `cancelled` with its run,
 * in the same transaction; a request freezing the whole table keeps waiting.
 */

/** The error a run ends with when the record its request was raised on is swept. */
const SWEPT_RECORD_ERROR =
  'Cancelled: the record this run waited for approval on was deleted by the retention window.'

/** Rows one statement deletes — Directus's figure, far under either engine's parameter limit. */
const BATCH_SIZE = 500

/** A row's age is past the window. */
const isExpired = (dialect: Dialect, plan: TableRetentionPlan, cutoff: RetentionCutoff): SQL => {
  const column = sql.identifier(plan.column)
  if (plan.compare === 'day') {
    return dialect.kind === 'sqlite'
      ? sql`date(${column}) < ${cutoff.day}`
      : sql`${column} < CAST(${cutoff.day} AS date)`
  }
  const instant = cutoff.instant.toISOString()
  return dialect.kind === 'sqlite'
    ? sql`julianday(${column}) < julianday(${instant})`
    : sql`${column} < CAST(${instant} AS timestamptz)`
}

/** The relationships of other tables that hold a row of `tableName` with `onDelete: restrict`. */
const restrictingLinks = (
  app: App,
  tableName: string
): readonly { readonly table: string; readonly field: string }[] =>
  (app.tables ?? []).flatMap((table) =>
    table.name === tableName
      ? []
      : table.fields.flatMap((field) =>
          field.type === 'relationship' &&
          'relatedTable' in field &&
          field.relatedTable === tableName &&
          'onDelete' in field &&
          field.onDelete === 'restrict'
            ? [{ table: table.name, field: field.name }]
            : []
        )
  )

/** A row of `tableName` another table still points at through a `restrict` link. */
const isHeld = (app: App, tableName: string): SQL | undefined => {
  const links = restrictingLinks(app, tableName)
  if (links.length === 0) return undefined
  const self = tableIdentifier(tableName)
  return sql.join(
    links.map((link) => {
      const child = tableIdentifier(link.table)
      return sql`EXISTS (SELECT 1 FROM ${child} WHERE ${child}.${sql.identifier(link.field)} = ${self}.${sql.identifier('id')})`
    }),
    sql` OR `
  )
}

/** The ids of the next batch of rows that can go, after `afterId` in id order. */
const nextBatch = async (
  database: DatabaseService,
  plan: TableRetentionPlan,
  { expired, held }: { readonly expired: SQL; readonly held: SQL | undefined },
  afterId: unknown
): Promise<readonly unknown[]> => {
  const table = tableIdentifier(plan.tableName)
  const id = sql.identifier('id')
  const conditions = [
    expired,
    ...(held === undefined ? [] : [sql`NOT (${held})`]),
    ...(afterId === undefined ? [] : [sql`${id} > ${afterId}`]),
  ]
  const rows = await executeRawOn(
    database.dialect.kind,
    database.client,
    sql`SELECT ${id} AS id FROM ${table} WHERE ${sql.join(conditions, sql` AND `)} ORDER BY ${id} LIMIT ${BATCH_SIZE}`
  )
  return rows.map((row) => row['id'])
}

/** The table a batch is deleted from, and the app whose statuses go with its rows. */
interface RetentionTarget {
  readonly app: App
  readonly tableName: string
  /** The forms booking into the table: their submission goes with each row swept. */
  readonly erasedForms?: readonly string[] | undefined
}

/**
 * Close the waiting requests raised on the records `ids` of `tableName`, and
 * cancel their runs, inside the sweep's transaction `tx`.
 */
const cancelRequestsOnSweptRecords = async (
  dialect: Dialect,
  tx: Runner,
  tableName: string,
  ids: readonly unknown[]
): Promise<void> => {
  if (ids.length === 0) return
  const requests = dialect.sql.systemTableRef('automation_approval_requests')
  const runs = dialect.sql.systemTableRef('automation_runs')
  const swept = sql`record_table = ${tableName} AND record_id IN (${sql.join(
    ids.map((id) => sql`${String(id)}`),
    sql`, `
  )}) AND status = ${'pending'}`
  await executeRawOn(
    dialect.kind,
    tx,
    sql`UPDATE ${runs} SET status = ${'cancelled'}, error = ${SWEPT_RECORD_ERROR}, resume_at = NULL, resume_cursor = NULL
         WHERE status = ${'waiting-approval'} AND id IN (SELECT run_id FROM ${requests} WHERE ${swept})`
  )
  await executeRawOn(
    dialect.kind,
    tx,
    sql`UPDATE ${requests} SET status = ${'cancelled'}, next_reminder_at = NULL WHERE ${swept}`
  )
}

/** The tables holding a relationship to `tableName`: a delete moves their links and lookups. */
const linkingTables = (app: App, tableName: string): readonly string[] =>
  (app.tables ?? [])
    .filter((table) =>
      table.fields.some(
        (field) =>
          field.type === 'relationship' &&
          'relatedTable' in field &&
          field.relatedTable === tableName
      )
    )
    .map((table) => table.name)

/**
 * Announce the rows one committed batch removed, as every record write is: the
 * write generation of the table moves first (with those of the tables linking
 * to it, whose links a foreign key's cascade changed in the same statement),
 * then the batch goes through the publishing point every record write reaches,
 * which judges each subscriber's read rule on the rows as they stood and never
 * sends their content (standing rule S5). A batch is one write: past the
 * per-write threshold it is one resync notice, never a row event each, and
 * only this batch's rows are held while it is announced. The sweep is the
 * engine's own write, so it carries no mutation id.
 */
const announceSwept = ({ app, tableName }: RetentionTarget, removed: readonly Row[]): void => {
  if (removed.length === 0) return
  bumpWriteGenerations(app.name, [tableName, ...linkingTables(app, tableName)])
  publishRecordChanges({
    appId: app.name,
    changes: removed.map((row) => ({
      tableName,
      event: 'delete' as const,
      recordId: String(row['id']),
      oldRecord: rowAsItStood(app.tables, tableName, row),
    })),
  })
}

/** Delete these rows, in one READ WRITE transaction, as an engine write; answers the rows that went. */
const deleteRows = async (
  database: DatabaseService,
  { app, tableName, erasedForms }: RetentionTarget,
  ids: readonly unknown[]
): Promise<readonly Row[]> => {
  const { dialect } = database
  const appId = app.name
  const deleted = await inReadWriteTransaction(database, (tx) =>
    asEngineWrite(dialect.kind, tx, sanitizeTableName(tableName), async () => {
      // The records the database deletes with them are read while they still exist.
      await forgetCascadedActivityValues(tx, dialect, tableName, { ids })
      const rows = await executeRawOn(
        dialect.kind,
        tx,
        sql`DELETE FROM ${tableIdentifier(tableName)} WHERE ${sql.identifier('id')} IN (${sql.join(
          ids.map((id) => sql`${id}`),
          sql`, `
        )}) RETURNING *`
      )
      const removed = rows.map((row) => row['id'])
      // Rows the retention removes are gone for good: their AI-field statuses and translation memory go with them.
      await forgetAiComputeStatuses(tx, dialect, { appId, tableName }, removed)
      await forgetRecordTranslations(tx, dialect, { tableName }, removed)
      await forgetRecordActivityValues(tx, dialect, { tableName }, removed)
      await forgetBookingLinks(tx, dialect, { tableName, erasedForms }, removed)
      await cancelRequestsOnSweptRecords(dialect, tx, tableName, removed)
      return rows
    })
  )
  return deleted
}

/**
 * Delete one batch; when a constraint the sweep did not foresee refuses it, fall
 * back to the rows that can go one by one, so one such row never stops the
 * table. Answers the rows deleted and the rows kept.
 */
const deleteBatch = async (
  database: DatabaseService,
  target: RetentionTarget,
  ids: readonly unknown[]
): Promise<{ readonly deleted: number; readonly kept: number }> => {
  const { tableName } = target
  try {
    const removed = await deleteRows(database, target, ids)
    announceSwept(target, removed)
    return { deleted: removed.length, kept: 0 }
  } catch (error) {
    // A read-only refusal is not a constraint: retrying row by row would count
    // every row as kept and hide the one failure this sweep must report.
    if (isReadOnlyRefusal(error)) {
      throw new RetentionSweepFailure({ table: tableName, attempted: ids.length, cause: error })
    }
    const outcomes = await Promise.all(
      ids.map(async (id) => {
        try {
          return await deleteRows(database, target, [id])
        } catch {
          return undefined
        }
      })
    )
    const removed = outcomes.flatMap((rows) => rows ?? [])
    // The rows that went one by one are still one batch: announced together.
    announceSwept(target, removed)
    return {
      deleted: outcomes.filter((rows) => rows !== undefined && rows.length > 0).length,
      kept: outcomes.filter((rows) => rows === undefined).length,
    }
  }
}

/** The expired rows a `restrict` link keeps, counted for the log line. */
const countHeld = async (
  database: DatabaseService,
  plan: TableRetentionPlan,
  expired: SQL,
  held: SQL
): Promise<number> => {
  const rows = await executeRawOn(
    database.dialect.kind,
    database.client,
    sql`SELECT COUNT(*) AS n FROM ${tableIdentifier(plan.tableName)} WHERE ${expired} AND (${held})`
  )
  return Number(rows[0]?.['n'] ?? 0)
}

/** Sweep one table; answers the rows deleted and the rows kept. */
const sweepTable = async (
  database: DatabaseService,
  app: App,
  plan: TableRetentionPlan,
  now: Readonly<Date>
): Promise<{ readonly deleted: number; readonly kept: number }> => {
  const cutoff = retentionCutoff(now, resolveOperatorTimezone(process.env), plan.days)
  const expired = isExpired(database.dialect, plan, cutoff)
  const held = isHeld(app, plan.tableName)
  const loop = async (
    afterId: unknown,
    total: { readonly deleted: number; readonly kept: number }
  ): Promise<{ readonly deleted: number; readonly kept: number }> => {
    const ids = await nextBatch(database, plan, { expired, held }, afterId)
    if (ids.length === 0) return total
    const batch = await deleteBatch(
      database,
      {
        app,
        tableName: plan.tableName,
        erasedForms: formsBookingInto(app.forms, plan.tableName),
      },
      ids
    )
    const next = { deleted: total.deleted + batch.deleted, kept: total.kept + batch.kept }
    return ids.length < BATCH_SIZE ? next : loop(ids[ids.length - 1], next)
  }
  const swept = await loop(undefined, { deleted: 0, kept: 0 })
  const kept =
    swept.kept + (held === undefined ? 0 : await countHeld(database, plan, expired, held))
  logInfo(
    `[table-retention] ${plan.tableName}: deleted ${String(swept.deleted)} row(s) older than ${cutoff.instant.toISOString()}${kept > 0 ? `, kept ${String(kept)} still linked` : ''}`
  )
  return { deleted: swept.deleted, kept }
}

/**
 * Run the retention sweep over every table of `app` that declares a window,
 * one table after the other, then delete the AI statuses whose record is gone
 * (`ai-status-orphans.ts`) and the repeat ledger rows past 30 days
 * (`template-run-retention.ts`).
 *
 * @param database - the database the tables are swept in.
 * @param app - the live app config.
 * @param now - the reference instant, injected so the sweep is testable.
 * @returns the rows deleted, per table name.
 */
export async function purgeExpiredTableRows(
  database: DatabaseService,
  app: App,
  now: Readonly<Date> = new Date()
): Promise<Readonly<Record<string, number>>> {
  const plans = tableRetentionPlans(app.tables)
  const swept = await plans.reduce<Promise<Readonly<Record<string, number>>>>(
    async (previous, plan) => {
      const counts = await previous
      const { deleted } = await sweepTable(database, app, plan, now)
      return { ...counts, [plan.tableName]: deleted }
    },
    Promise.resolve({})
  )
  // The AI statuses of records removed outside the engine (a cascade, plain SQL) go daily too.
  await sweepOrphanAiStatusesOn(database, app)
  // The record templates' repeat ledger past 30 days: a failure is logged there, never thrown.
  await pruneTemplateRuns(database, now)
  return swept
}
