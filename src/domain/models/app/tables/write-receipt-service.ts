/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a write answer says it changed (`X-Sovrium-Wrote`), and what an
 * automation entry point's run read (`X-Sovrium-Read-Set`), from the rows and
 * tables the request noted and the caller's read rules.
 *
 * Judged as realtime judges a change for a subscriber
 * ({@link scopeChangeToReader}), never by a second evaluator: a table the
 * caller may not read is left out, name and all; within one she may read, a
 * written row gives its id when it passes her read rule as it stood before the
 * write or as it stands after; a table none of whose written rows pass is left
 * out entirely, so a receipt never says "a row you cannot see was written".
 * A row that passed her rule before the request and does not after it is also
 * named in its entry's `gone` (the same judgement, which tells such an update
 * as a withdrawal): she read it a moment ago, and her next read will not
 * return it, so it tells her nothing new.
 * A table an engine bulk write changed as a whole (a seed run) names no row:
 * it is listed without ids for a caller who reads the table, exactly as its
 * `resync` notice reaches every reader of it, and left out for anyone else.
 *
 * Bounded: past {@link WRITE_RECEIPT_MAX_IDS} ids, or past
 * {@link WRITE_RECEIPT_MAX_BYTES} with them, every table loses its ids and its
 * `gone` together (read the tables again rather than patch that many rows);
 * still past the byte bound, tables are dropped from the end and the value
 * says `incomplete`.
 */

import {
  WRITE_RECEIPT_MAX_BYTES,
  WRITE_RECEIPT_MAX_IDS,
  type ReadSet,
  type WriteReceipt,
  type WriteReceiptTable,
} from '@/domain/models/api/write-receipt'
import { admitsSignedOut } from './read-access-plan-service'
import { scopeChangeToReader, type RowReadRule } from './realtime-row-scope-service'
import { signedOutRowAdmission } from './row-read-admission-service'
import type { App } from '@/domain/models/app'
import type { Table } from '@/domain/models/app/tables/table'

type Row = Readonly<Record<string, unknown>>

/** One row a request wrote, flattened `{ id, ...fields }`, with its table's generation. */
export interface ReceiptRecordRow {
  readonly tableName: string
  readonly event: 'insert' | 'update' | 'delete'
  readonly recordId: string
  readonly record?: Row | undefined
  readonly oldRecord?: Row | undefined
  readonly generation: number
}

/** A table a request changed as a whole, naming no row, with its generation. */
export interface ReceiptWholeTable {
  readonly tableName: string
  readonly wholeTable: true
  readonly generation: number
}

/** What a request noted of one table it changed. */
export type ReceiptRow = ReceiptRecordRow | ReceiptWholeTable

const isWholeTable = (row: ReceiptRow): row is ReceiptWholeTable => 'wholeTable' in row

/**
 * How the caller reads each table the request wrote: a table absent from the
 * map is one she may not read; present, its row rule (`undefined`: every row).
 */
export type TableReadJudges = ReadonlyMap<string, RowReadRule | undefined>

/**
 * How a visitor with no session reads each of `tables`, as the records API
 * answers her: a table whose resolved `read` opens it to everyone
 * ({@link admitsSignedOut}) and whose list admits her rows (a table showing
 * her no field admits her none, and answers her as a missing table,
 * {@link signedOutRowAdmission}). A table declaring a row-level read rule is
 * left out rather than guessed at: such a rule is judged for a signed-in
 * reader only.
 */
export const visitorReadJudgesOf = (app: App, tables: readonly Table[]): TableReadJudges =>
  new Map<string, RowReadRule | undefined>(
    tables
      .filter(
        (table) =>
          table.rowLevelPermissions?.read === undefined &&
          admitsSignedOut(app, table) &&
          signedOutRowAdmission(app, table.name).kind !== 'no-row'
      )
      .map((table) => [table.name, undefined] as const)
  )

/** A flattened row as the `{ id, fields }` payload a change event carries. */
const payloadOf = (row: Row | undefined): unknown => {
  if (row === undefined) return undefined
  const { id, ...fields } = row
  return { id, fields }
}

/** The change the caller receives for a written row, as realtime would deliver it to her. */
const changeSeenBy = (row: ReceiptRecordRow, rule: RowReadRule | undefined) =>
  scopeChangeToReader(
    {
      type: 'change',
      event: row.event,
      table: row.tableName,
      recordId: row.recordId,
      record: payloadOf(row.record),
      oldRecord: payloadOf(row.oldRecord),
    },
    rule
  )

/** Whether the caller sees the row's change at all. */
const seesChange = (row: ReceiptRecordRow, rule: RowReadRule | undefined): boolean =>
  changeSeenBy(row, rule) !== undefined

/**
 * Whether the request took a record out of the caller's view: as it stood
 * before the request's first write to it, it passed her rule, and as the
 * request's last write left it, it does not. Judged as one update by the same
 * evaluator, which tells exactly that update as a withdrawal. Only updates can
 * lose a row: an inserted row did not exist before, so she never read it, and a
 * deleted row is gone for everyone, its id given as any other written row's.
 */
const lostBy = (writes: readonly ReceiptRecordRow[], rule: RowReadRule): boolean => {
  const first = writes[0]
  const last = writes.at(-1)
  if (first?.event !== 'update' || last?.event !== 'update') return false
  return changeSeenBy({ ...last, oldRecord: first.oldRecord }, rule)?.['event'] === 'delete'
}

/**
 * The ids among `ids` the request took out of the caller's view. None when no
 * row rule governs her: every row she reads before a write she reads after it.
 */
const goneOf = (
  ids: readonly string[],
  rows: readonly ReceiptRecordRow[],
  rule: RowReadRule | undefined
): readonly string[] => {
  if (rule === undefined || !rows.some((row) => row.event === 'update')) return []
  const writesOf = Map.groupBy(rows, (row) => row.recordId)
  return ids.filter((id) => lostBy(writesOf.get(id) ?? [], rule))
}

/** The distinct values of `values`, in their first order. */
const distinct = (values: readonly string[]): readonly string[] => [...new Set(values)]

/** The rows grouped by table, tables in the order the request first wrote them. */
const rowsByTable = (rows: readonly ReceiptRow[]): ReadonlyMap<string, readonly ReceiptRow[]> =>
  rows.reduce(
    (groups, row) =>
      new Map([...groups, [row.tableName, [...(groups.get(row.tableName) ?? []), row]]]),
    new Map<string, readonly ReceiptRow[]>()
  )

/** The entry of one table the caller reads, or `undefined` when none of its written rows passes. */
const entryOf = (
  tableName: string,
  rows: readonly ReceiptRow[],
  rule: RowReadRule | undefined
): WriteReceiptTable | undefined => {
  // The generation just after the request's last commit to the table.
  const generation = Math.max(...rows.map((row) => row.generation))
  // Changed as a whole: read it again, no row named, whatever else was written to it.
  if (rows.some(isWholeTable)) return { table: tableName, generation }
  const recordRows = rows.filter((row): row is ReceiptRecordRow => !isWholeTable(row))
  const ids = distinct(recordRows.filter((row) => seesChange(row, rule)).map((row) => row.recordId))
  if (ids.length === 0) return undefined
  const gone = goneOf(ids, recordRows, rule)
  return { table: tableName, generation, ids, ...(gone.length > 0 ? { gone } : {}) }
}

/** An entry without its ids: its `gone` leaves with them, since each is one of them. */
const tableOnly = ({ table, generation }: WriteReceiptTable): WriteReceiptTable => ({
  table,
  generation,
})

/** Byte length of a header value, as it leaves. */
const byteLength = (value: unknown): number =>
  new TextEncoder().encode(JSON.stringify(value)).length

/**
 * Hold `value` within {@link WRITE_RECEIPT_MAX_BYTES}: tables dropped from the
 * end until it fits, `incomplete` set once one was.
 */
const withinBytes = <T extends { readonly tables: readonly unknown[] }>(
  value: T,
  incomplete: T
): T => {
  if (byteLength(value) <= WRITE_RECEIPT_MAX_BYTES || value.tables.length === 0) return value
  const shorter = { ...incomplete, tables: value.tables.slice(0, -1) }
  return withinBytes(shorter, shorter)
}

/**
 * The write receipt of a request: each table it wrote that the caller reads,
 * sorted by name, with the ids she may see. `pending` when a run the request
 * started was still running when the answer left.
 */
export const writeReceiptOf = (
  rows: readonly ReceiptRow[],
  judges: TableReadJudges,
  options: { readonly pending: boolean }
): WriteReceipt => {
  const entries = [...rowsByTable(rows)]
    .filter(([tableName]) => judges.has(tableName))
    .map(([tableName, tableRows]) => entryOf(tableName, tableRows, judges.get(tableName)))
    .filter((entry): entry is WriteReceiptTable => entry !== undefined)
    .toSorted((a, b) => (a.table < b.table ? -1 : a.table > b.table ? 1 : 0))
  const idCount = entries.reduce((count, entry) => count + (entry.ids?.length ?? 0), 0)
  const pending = options.pending ? { pending: true as const } : {}
  const full: WriteReceipt = { tables: entries, ...pending }
  if (idCount <= WRITE_RECEIPT_MAX_IDS && byteLength(full) <= WRITE_RECEIPT_MAX_BYTES) return full
  // Too many ids, or too many bytes with them: every entry loses its ids and its gone together.
  const receipt: WriteReceipt = { tables: entries.map(tableOnly), ...pending }
  return withinBytes(receipt, { ...receipt, incomplete: true })
}

/** One table a run read, with its generation at the time of the read. */
export interface ReadSetTable {
  readonly tableName: string
  readonly generation: number
}

/**
 * The read set of an automation entry point's run: each table it read rows
 * from that the caller reads (judged at the table level), sorted by name, with
 * the generation of its latest read. `undefined` when the run read no table
 * she may read: a read of tables she may not read is never told, not even as
 * an empty list, as a receipt never tells a write she cannot see.
 */
export const readSetOf = (
  reads: readonly ReadSetTable[],
  readable: (tableName: string) => boolean
): ReadSet | undefined => {
  const latest = reads.reduce(
    (byTable, read) =>
      new Map([
        ...byTable,
        [read.tableName, Math.max(byTable.get(read.tableName) ?? 0, read.generation)],
      ]),
    new Map<string, number>()
  )
  const tables = [...latest]
    .filter(([tableName]) => readable(tableName))
    .map(([table, generation]) => ({ table, generation }))
    .toSorted((a, b) => (a.table < b.table ? -1 : a.table > b.table ? 1 : 0))
  if (tables.length === 0) return undefined
  const readSet: ReadSet = { tables }
  return withinBytes(readSet, { ...readSet, incomplete: true })
}
