/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A write's business rules, judged inside the write's own transaction on the
 * rows it is about to change — so two writes to one record are judged one
 * after the other, the second on what the first left.
 *
 * PostgreSQL: before reading, the transaction takes a lock per record
 * (`pg_advisory_xact_lock`, keyed by table and the id in one canonical
 * spelling, held until it commits or
 * rolls back). Every judged write of the record takes the same lock, so the
 * second waits for the first to commit, and its read then sees the committed
 * row. A row lock (`SELECT … FOR UPDATE`) is not used because a table carrying
 * a lookup, a rollup or a count is read through a view of joins, which
 * PostgreSQL refuses to lock that way. The locks are taken in id order, so two
 * batches naming the same records cannot wait on each other.
 *
 * SQLite: the runtime client runs a transaction alone, against every other
 * statement on its one connection (`sqlite-serialized-client.ts`), so the read
 * inside it already sees the row as the previous write left it. Every
 * statement here goes through `tx`.
 */

import { sql, type SQL } from 'drizzle-orm'
import { BusinessRuleViolationError } from '@/domain/errors'
import { rowAsRestored } from '@/domain/models/app/tables/business-rule-service'
import { getPhysicalTableName } from '@/infrastructure/database/lookup/lookup-field-kinds'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { tenantRelation, tenantRows, type TenantTransactionOn } from '../statement/tenant-relation'
import { databaseTableName } from '../statement/validation'
import { workOutFormulas } from './formulas-worked-out'
import type {
  InTransactionRuleJudge,
  JudgedRows,
} from '@/application/ports/repositories/tables/in-transaction-rule-judge'
import type { App } from '@/domain/models/app'

/** A UUID in any spelling the record routes accept: braces, hyphens, either case. */
const UUID_SPELLING = /^\{?[0-9a-f]{4}(?:-?[0-9a-f]{4}){7}\}?$/i

/** A serial id in any spelling the database reads as the same number. */
const SERIAL_SPELLING = /^\s*\+?0*(\d+)\s*$/

/**
 * One record id as every spelling of it reads — `05` and `5`, an upper- and a
 * lower-case UUID — so two writes naming the same record by two spellings
 * take the same lock, and a row read back is found under the id its write
 * named. Two DIFFERENT text ids folding to one form only share a lock, which
 * costs a wait, never a judgement.
 */
export const canonicalRecordId = (id: string): string => {
  const serial = SERIAL_SPELLING.exec(id)
  if (serial !== null) return serial[1] ?? id
  return UUID_SPELLING.test(id) ? id.replaceAll(/[{}-]/g, '').toLowerCase() : id
}

/**
 * Take the per-record lock of each id, one after the other, in id order
 * (PostgreSQL only), in ONE statement whatever the count: a volatile function
 * in the select list runs after the ORDER BY, so the keys lock in `n` order.
 * Every judged write takes it, so do every single-record update, every batch
 * update and an AI refinement's write-back: none of these interleaves with
 * another between its read of the record and its statement.
 */
export const lockRecords = (
  on: TenantTransactionOn,
  tableName: string,
  ids: readonly string[]
): Promise<void> => takeRecordLocks(on, tableName, ids, sql`pg_advisory_xact_lock`)

/** What a lock is taken on: the handle of the transaction that keeps it, statements only. */
interface LockingOn {
  readonly tx: Parameters<typeof executeRawOn>[1]
  readonly dialect: TenantTransactionOn['dialect']
}

/** The per-record locks of `ids`, each taken by `lock`: alone, or shared with other holders. */
const takeRecordLocks = async (
  { tx, dialect }: LockingOn,
  tableName: string,
  ids: readonly string[],
  lock: Readonly<SQL>
): Promise<void> => {
  if (dialect.kind === 'sqlite') return
  const relation = databaseTableName(tableName)
  const keys = [...new Set(ids.map(canonicalRecordId))].toSorted()
  if (keys.length === 0) return
  const list = sql.join(
    keys.map((id) => sql`${`sovrium:record:${relation}:${id}`}`),
    sql.raw(', ')
  )
  await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT ${lock}(hashtextextended(t.k, 0)) FROM unnest(ARRAY[${list}]::text[]) WITH ORDINALITY AS t(k, n) ORDER BY t.n`
  )
}

/**
 * Hold records another write is judged on (the parent a rule reads) exactly as
 * they stand until this transaction ends, on PostgreSQL by two locks, each
 * shared: two lines added to one invoice do not wait for each other.
 *
 *  - The per-record lock of {@link lockRecords}, first: a judged write of the
 *    parent waits BEFORE it reads anything, so it is judged on what this
 *    transaction left, a changed link or child included.
 *  - The parent's stored row (`FOR SHARE`), which every other write of it
 *    conflicts with, whatever road it takes: a delete, a restore, an upsert or
 *    a statement of the operator's own. It is read in the table's own relation,
 *    never the view PostgreSQL refuses to lock.
 *
 * Either one also waits for a write of the parent already on its way. Both are
 * taken in id order. SQLite needs neither: the transaction runs alone.
 */
export const holdRecords = async (
  on: LockingOn,
  tables: App['tables'],
  tableName: string,
  ids: readonly string[]
): Promise<void> => {
  const { tx, dialect } = on
  const table = tables?.find((candidate) => candidate.name === tableName)
  if (dialect.sql.singleWriter || table === undefined || ids.length === 0) return
  const stored = sql`${sql.identifier(getPhysicalTableName(table))}`
  await takeRecordLocks(on, tableName, ids, sql`pg_advisory_xact_lock_shared`)
  const idList = sql.join(
    ids.map((id) => sql`${id}`),
    sql.raw(', ')
  )
  await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT id FROM ${tenantRows(dialect, tableName, stored)} WHERE id IN (${idList}) ORDER BY id FOR SHARE`
  )
}

/**
 * Which rows a write judges: the live ones (an update, a delete to the trash),
 * the ones in the trash, as they will stand once restored (a restore), or
 * every row as it is stored, in the trash or not (a permanent delete).
 */
export type JudgedState = 'live' | 'trashed' | 'any'

const isTrashed = (row: Readonly<Record<string, unknown>>) =>
  row['deleted_at'] !== undefined && row['deleted_at'] !== null

/**
 * The rows `recordIds` name, read inside the transaction after their locks
 * were taken, each keyed by the id as the write named it. For a `live` write a
 * row in the trash is left out, as a missing one is; for a `trashed` one (a
 * restore) only the rows in the trash are kept, as they will stand restored;
 * for `any` (a permanent delete) every row is kept as it is stored.
 */
export async function readJudgedRows(
  on: TenantTransactionOn,
  tableName: string,
  recordIds: readonly string[],
  state: JudgedState = 'live'
): Promise<JudgedRows> {
  const ids = [...new Set(recordIds.map(String))].toSorted()
  if (ids.length === 0) return new Map()
  await lockRecords(on, tableName, ids)
  const idList = sql.join(
    ids.map((id) => sql`${id}`),
    sql.raw(', ')
  )
  const rows = await executeRawOn(
    on.dialect.kind,
    on.tx,
    sql`SELECT * FROM ${tenantRelation(on.dialect, tableName)} WHERE id IN (${idList})`
  )
  const kept = keptIn(state, rows)
  const exact = new Map(kept.map((row) => [String(row['id']), row] as const))
  const folded = new Map(kept.map((row) => [canonicalRecordId(String(row['id'])), row] as const))
  return new Map(
    ids.flatMap((id) => {
      const row = exact.get(id) ?? folded.get(canonicalRecordId(id))
      return row === undefined ? [] : [[id, row] as const]
    })
  )
}

/** The rows a write in `state` judges, of those read. */
const keptIn = (
  state: JudgedState,
  rows: readonly Readonly<Record<string, unknown>>[]
): readonly Readonly<Record<string, unknown>>[] => {
  if (state === 'any') return rows
  if (state === 'live') return rows.filter((row) => !isTrashed(row))
  return rows.flatMap((row) => {
    const restored = rowAsRestored(row)
    return restored === undefined ? [] : [restored]
  })
}

/**
 * What the judge refuses of `rows`, `undefined` when it lets them through: the
 * formulas its rules read are worked out first, in this transaction, on the
 * rows as the write leaves them.
 */
export const refusalOn = async (
  on: TenantTransactionOn,
  judge: InTransactionRuleJudge,
  rows: JudgedRows
): Promise<ReturnType<InTransactionRuleJudge>> => {
  const ask = judge.formulas?.(rows)
  return judge(rows, ask === undefined ? undefined : await workOutFormulas(on, ask))
}

/** The rows, once the judge let them through; its refusal thrown otherwise. */
const judged = async (
  on: TenantTransactionOn,
  judge: InTransactionRuleJudge,
  rows: JudgedRows
): Promise<JudgedRows> => {
  const refusal = await refusalOn(on, judge, rows)
  if (refusal !== undefined) throw refusal
  return rows
}

/**
 * Judge the write on the rows it changes, as this transaction reads them, and
 * throw the refusal — out of the transaction body, so the driver rolls back
 * and nothing is written. Answers the rows it judged.
 */
export async function judgeInTransaction(
  on: TenantTransactionOn,
  tableName: string,
  recordIds: readonly string[],
  judge: InTransactionRuleJudge
): Promise<JudgedRows> {
  return judged(on, judge, await readJudgedRows(on, tableName, recordIds))
}

/**
 * {@link judgeInTransaction} for a permanent delete: the rows read as they are
 * stored, so one already in the trash is judged as a live one is.
 */
export async function judgePermanentDeleteInTransaction(
  on: TenantTransactionOn,
  tableName: string,
  recordIds: readonly string[],
  judge: InTransactionRuleJudge
): Promise<JudgedRows> {
  return judged(on, judge, await readJudgedRows(on, tableName, recordIds, 'any'))
}

/**
 * {@link judgeInTransaction} for a restore: the rows read in the trash, as they
 * will stand once restored. A row that is not in the trash reaches the judge
 * as absent; the restore answers it.
 */
export async function judgeRestoreInTransaction(
  on: TenantTransactionOn,
  tableName: string,
  recordIds: readonly string[],
  judge: InTransactionRuleJudge
): Promise<JudgedRows> {
  return judged(on, judge, await readJudgedRows(on, tableName, recordIds, 'trashed'))
}

/** A business rule's refusal as itself; anything else as `wrap` maps it. */
export const refusalOr =
  <E>(wrap: (error: unknown) => E) =>
  (error: unknown): E | BusinessRuleViolationError =>
    error instanceof BusinessRuleViolationError ? error : wrap(error)
