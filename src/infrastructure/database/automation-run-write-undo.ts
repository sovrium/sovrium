/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Undoing one record write a run journalled, on a table of the app, in one
 * transaction (`automation_run_writes`).
 *
 * The record's stored row is locked first, on the table's physical relation,
 * then read where the records API reads it. It is changed only when every
 * column the write changed still holds what the write left there, computed
 * columns and `updated_at` included: a record anyone wrote since is left whole,
 * never merged field by field. Then:
 *
 * - a created record is deleted for good, unless any row holds a key to it
 *   (a relationship field of another record, a link row): it is then left.
 *   Its AI-field statuses, its translation memory and its comments go with
 *   it, in the same transaction, as with every record removed for good;
 * - an updated record gets back the stored values the write replaced, only in
 *   columns it may write (never a generated or computed one: those follow);
 *   a translate step's update also puts back the translation memory of the
 *   fields and languages it wrote, as it was before the run;
 * - a deleted record still in the trash is taken out of it, its stamps set
 *   back to those the deletion replaced, with the records its deletion's
 *   cascade put there, each still as the cascade left it. A record no row
 *   holds any more (purged, erased) is never inserted again.
 *
 * So a record the run wrote before deleting it is found by that earlier
 * write's undo as the run left it, never as written since. A stamp a trigger
 * sets again on a restore cannot be set back: the undo answers what it holds
 * now, and rewrites, in the same transaction, the older entries of the run on
 * that record to expect it where they left the stamp the undone write replaced
 * (`run-write-restamp-service.ts`). A person whose account was erased since is
 * not given back, and reads as such a stamp (`automation-run-write-people.ts`).
 *
 * The journal entry is deleted first, in the same transaction, and the record
 * restored only when that deletion took it: an undo interrupted and run again,
 * or two undoes of one journal at once, restore and count each write once. These statements are the engine's own:
 * they go through no record write road, so they start no record automation
 * and send no webhook; the rows they change are answered for the change stream.
 */

import { sql } from 'drizzle-orm'
import { journalValueText } from '@/domain/models/app/automations/run-write-restamp-service'
import { isWithinRun } from '@/infrastructure/database/automation-run-write-organization'
import {
  peopleToGiveBack,
  type GiveBack,
} from '@/infrastructure/database/automation-run-write-people'
import {
  isRecordReferenced,
  isRestorableColumn,
  readFaithfulRecord,
  readTypedRecord,
  resolveRunWriteRelation,
  restoredValueSql,
  storedColumnsOf,
  type CascadeChild,
  type RunWriteRelation,
  type RunWriteTables,
} from '@/infrastructure/database/automation-run-write-relation'
import { restampOlderEntries } from '@/infrastructure/database/automation-run-write-restamp'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { activityLogs as activityLogsPg } from '@/infrastructure/database/drizzle/schema/activity-log'
import { activityLogs as activityLogsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/activity-log'
import { holdFilesGivenBack } from '@/infrastructure/database/files-runs-may-give-back'
import { forgetCascadedActivityValues } from '@/infrastructure/database/record-activity-values-sql'
import { restoreRecordTranslations } from '@/infrastructure/database/record-translation-memory-sql'
import { forgetRemovedRecords } from '@/infrastructure/database/removed-records-memory'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { organizationReadIn } from '@/infrastructure/database/table-queries/statement/owned-rows'
import type { RunWriteTranslationMemory } from '@/application/ports/repositories/automations/run-write-journal-methods'
import type { CommittedRowChange } from '@/application/ports/services/record-change-feed'
import type { PortableTx } from '@/infrastructure/database/drizzle/db'
import type { Dialect } from '@/infrastructure/database/drizzle/layer'

const activityLogs = resolveDialectSchema(activityLogsPg, activityLogsSqlite)

/** What the undo did to one record, and the rows it changed. */
export interface UndoWriteResult {
  /** `gone`: another undo of the same journal took this entry first, so this one did nothing. */
  readonly outcome: 'undone' | 'left' | 'gone'
  readonly changes: readonly CommittedRowChange[]
  /**
   * For an undone update: the columns the restore could not set back, as
   * stored now (an update stamp its trigger set again), so an older write of
   * the same record is compared with what this undo left there.
   */
  readonly restamped?: Readonly<Record<string, unknown>>
  /** For an undone create: the files of the record's comments, whose bytes go after the commit. */
  readonly commentFiles?: readonly string[]
}

const LEFT: UndoWriteResult = { outcome: 'left', changes: [] }

/**
 * Whether every column of `expected` is still in `row` holding that value. A
 * column the row no longer has holds nothing: absent is never `null`.
 */
export const holdsWritten = (
  row: Readonly<Record<string, unknown>>,
  expected: Readonly<Record<string, unknown>>
): boolean =>
  Object.keys(expected).length > 0 &&
  Object.entries(expected).every(
    ([column, value]) =>
      Object.hasOwn(row, column) && journalValueText(row[column]) === journalValueText(value)
  )

/** What one undo is asked to do: the journalled write, and where its table lives. */
export interface UndoWriteInput {
  /** The journal entry, deleted in the undo's transaction. */
  readonly entryId: string
  /** The entry's run and position, whose older entries of the record a restamp rewrites. */
  readonly runId: string
  readonly seq: number
  /** The app the record belongs to, which keys its AI-field statuses. */
  readonly appId: string
  /** Whether each record belongs to one of the organisations the app serves. */
  readonly servesOrganizations?: boolean
  readonly tables: RunWriteTables
  readonly tableName: string
  readonly tableId?: string
  readonly recordId: string
  readonly kind: 'create' | 'update' | 'delete'
  readonly before: Readonly<Record<string, unknown>>
  readonly after: Readonly<Record<string, unknown>>
  /** For a deletion: the records its cascade put in the trash, as it left them. */
  readonly children?: readonly CascadeChild[]
  /** For a translate step's update: the memory its undo puts back. */
  readonly translationMemory?: RunWriteTranslationMemory
}

/** The activity a restore reads as: a created record deleted for good, a deleted one restored. */
const ACTIVITY_OF_KIND = {
  create: 'permanent_delete',
  update: 'update',
  delete: 'restore',
} as const

/** Lock the record's stored row for the transaction; whether a row holds the id. */
const lockStoredRow = async (
  tx: Readonly<PortableTx>,
  dialect: Dialect,
  relation: RunWriteRelation,
  recordId: string
): Promise<boolean> => {
  const lock = dialect.kind === 'postgres' ? sql` FOR UPDATE` : sql``
  const rows = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT id FROM ${sql.identifier(relation.physical)} WHERE id = ${recordId}${lock}`
  )
  return rows.length > 0
}

/** Delete a created record nobody depends on, with what the engine keeps beside it. */
const undoCreate = async (
  tx: Readonly<PortableTx>,
  dialect: Dialect,
  relation: RunWriteRelation,
  input: Pick<UndoWriteInput, 'appId' | 'recordId' | 'tables'>
): Promise<UndoWriteResult> => {
  const { recordId, appId, tables } = input
  if (await isRecordReferenced(tx, dialect, relation.physical, recordId)) return LEFT
  const previous = await readTypedRecord(tx, dialect, relation, recordId)
  const removed = { ids: [recordId] }
  const cascaded = await forgetCascadedActivityValues(tx, dialect, relation.physical, removed)
  await executeRawOn(
    dialect.kind,
    tx,
    sql`DELETE FROM ${sql.identifier(relation.physical)} WHERE id = ${recordId}`
  )
  const { tableName } = relation
  const from = { appId, tables, tableName, cascaded }
  const commentFiles = await forgetRemovedRecords({ tx, dialect }, from, [recordId])
  return {
    outcome: 'undone',
    changes: [{ tableName, event: 'delete', recordId, previous }],
    commentFiles,
  }
}

/** Write `values` into the stored row of record `recordId`, in the columns undo may write. */
const writeBack = async (
  tx: Readonly<PortableTx>,
  dialect: Dialect,
  relation: RunWriteRelation,
  input: {
    readonly recordId: string
    readonly values: Readonly<Record<string, unknown>>
    readonly event: 'update' | 'insert'
  }
): Promise<readonly CommittedRowChange[]> => {
  const columns = await storedColumnsOf(tx, dialect, relation.physical)
  const restorable = Object.entries(input.values).filter(([column]) =>
    isRestorableColumn(relation, columns, column)
  )
  if (restorable.length === 0) return []
  const previous = await readTypedRecord(tx, dialect, relation, input.recordId)
  const assignments = sql.join(
    restorable.map(
      ([column, value]) =>
        sql`${sql.identifier(column)} = ${restoredValueSql(dialect, columns.get(column), value)}`
    ),
    sql`, `
  )
  await executeRawOn(
    dialect.kind,
    tx,
    sql`UPDATE ${sql.identifier(relation.physical)} SET ${assignments} WHERE id = ${input.recordId}`
  )
  const row = await readTypedRecord(tx, dialect, relation, input.recordId)
  const { tableName } = relation
  return [{ tableName, event: input.event, recordId: input.recordId, row, previous }]
}

/**
 * The columns of `restored` the record does not hold after the restore, as it
 * holds them: an update stamp a trigger set again. `undefined` when none.
 */
const restampedColumns = async (
  tx: Readonly<PortableTx>,
  dialect: Dialect,
  relation: RunWriteRelation,
  input: { readonly recordId: string; readonly restored: Readonly<Record<string, unknown>> }
): Promise<Readonly<Record<string, unknown>> | undefined> => {
  const { restored } = input
  const now = await readFaithfulRecord(tx, dialect, relation, input.recordId)
  if (now === undefined) return undefined
  const moved = Object.keys(restored).filter(
    (column) =>
      Object.hasOwn(now, column) &&
      journalValueText(now[column]) !== journalValueText(restored[column])
  )
  return moved.length === 0
    ? undefined
    : Object.fromEntries(moved.map((column) => [column, now[column]]))
}

/** The values that take a record out of the trash. */
const OUT_OF_TRASH = { deleted_at: null, deleted_by: null } as const

/** Take a cascaded child out of the trash when its deletion is still the cascade's. */
const restoreChild = async (
  tx: Readonly<PortableTx>,
  dialect: Dialect,
  tables: RunWriteTables,
  child: CascadeChild
): Promise<readonly CommittedRowChange[]> => {
  const relation = resolveRunWriteRelation(tables, child.tableName)
  if (relation === undefined || child.deletedAt === null) return []
  if (!(await lockStoredRow(tx, dialect, relation, child.recordId))) return []
  const rows = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT CAST(deleted_at AS TEXT) AS deleted_at FROM ${sql.identifier(relation.physical)} WHERE id = ${child.recordId}`
  )
  if (rows[0]?.['deleted_at'] !== child.deletedAt) return []
  return writeBack(tx, dialect, relation, {
    recordId: child.recordId,
    values: OUT_OF_TRASH,
    event: 'insert',
  })
}

/**
 * Take a deleted record out of the trash with the stamps its deletion replaced
 * (an entry journalled before they were kept has none: only the trash columns
 * are cleared), and the records its cascade put there.
 */
const undoDelete = async (
  tx: Readonly<PortableTx>,
  dialect: Dialect,
  relation: RunWriteRelation,
  input: UndoWriteInput & { readonly giveBack: GiveBack }
): Promise<UndoWriteResult> => {
  const restored = { ...OUT_OF_TRASH, ...input.before }
  const { recordId } = input
  const own = await writeBack(tx, dialect, relation, {
    recordId,
    values: input.giveBack(restored),
    event: 'insert',
  })
  if (own.length === 0) return LEFT
  // One statement at a time: they share the undo's one transaction.
  const children = await (input.children ?? []).reduce<Promise<readonly CommittedRowChange[]>>(
    async (previous, child) => [
      ...(await previous),
      ...(await restoreChild(tx, dialect, input.tables, child)),
    ],
    Promise.resolve([])
  )
  const restamped = await restampedColumns(tx, dialect, relation, { recordId, restored })
  const changes = [...own, ...children]
  return { outcome: 'undone', changes, ...(restamped === undefined ? {} : { restamped }) }
}

/** Change the record back when it is still as the run left it (see the module header). */
const restoreRecordIn = async (
  tx: Readonly<PortableTx>,
  dialect: Dialect,
  input: UndoWriteInput & { readonly giveBack: GiveBack }
): Promise<UndoWriteResult> => {
  const relation = resolveRunWriteRelation(input.tables, input.tableName)
  if (relation === undefined) return LEFT
  if (!(await lockStoredRow(tx, dialect, relation, input.recordId))) return LEFT
  const row = await readFaithfulRecord(tx, dialect, relation, input.recordId)
  if (row === undefined || !holdsWritten(row, input.after)) return LEFT
  if (!(await isWithinRun({ tx, dialect }, input, row))) return LEFT
  if (input.kind === 'create') return undoCreate(tx, dialect, relation, input)
  if (input.kind === 'delete') return undoDelete(tx, dialect, relation, input)
  const restored = Object.fromEntries(
    Object.keys(input.after).map((column) => [column, input.before[column] ?? null])
  )
  const changes = await writeBack(tx, dialect, relation, {
    recordId: input.recordId,
    values: input.giveBack(restored),
    event: 'update',
  })
  if (input.translationMemory !== undefined)
    await restoreRecordTranslations(
      tx,
      dialect,
      { tableName: input.tableName, recordId: input.recordId },
      input.translationMemory
    )
  const restamped = await restampedColumns(tx, dialect, relation, {
    recordId: input.recordId,
    restored,
  })
  return { outcome: 'undone', changes, ...(restamped === undefined ? {} : { restamped }) }
}

/** One activity entry per record changed back, by the engine, naming no value. */
const recordActivity = async (
  tx: Readonly<PortableTx>,
  input: UndoWriteInput,
  changes: readonly CommittedRowChange[]
): Promise<void> => {
  if (changes.length === 0) return
  await tx.insert(activityLogs).values(
    changes.map((change) => {
      const own = change.recordId === input.recordId && change.tableName === input.tableName
      return {
        id: crypto.randomUUID(),
        userId: null,
        action: own ? ACTIVITY_OF_KIND[input.kind] : ACTIVITY_OF_KIND.delete,
        tableName: change.tableName,
        tableId: own ? (input.tableId ?? null) : null,
        recordId: change.recordId,
        changes: {},
        ...(input.servesOrganizations === true
          ? organizationReadIn(change.row ?? change.previous ?? {})
          : {}),
      }
    })
  )
}

const GONE: UndoWriteResult = { outcome: 'gone', changes: [] }

/**
 * Undo one journalled write inside `tx` (see the module header), and delete
 * its journal entry with it. The entry is deleted FIRST, and the record
 * restored only when that deletion took it: two undoes of one journal (a stop's
 * guard and the stuck-run sweep, say) never both restore one write, and the
 * second, which waits on the first's deletion, answers `gone` and counts
 * nothing. A record changed back gets one activity entry by the engine (no
 * account), naming no value.
 */
export const undoRecordWriteIn = async (
  tx: Readonly<PortableTx>,
  dialect: Dialect,
  input: UndoWriteInput
): Promise<UndoWriteResult> => {
  // The accounts, then the files, before any row: as a write that names both holds them.
  const giveBack = await peopleToGiveBack(tx, dialect, input)
  await holdFilesGivenBack(tx, dialect, input)
  const taken = await executeRawOn(
    dialect.kind,
    tx,
    sql`DELETE FROM ${dialect.sql.systemTableRef('automation_run_writes')} WHERE id = ${input.entryId} RETURNING id`
  )
  if (taken.length === 0) return GONE
  const result = await restoreRecordIn(tx, dialect, { ...input, giveBack })
  if (result.restamped !== undefined)
    await restampOlderEntries(tx, dialect, input, result.restamped)
  await recordActivity(tx, input, result.changes)
  return result
}
