/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Taking an erased person's address out of the runs that only list her among
 * a comment thread's participants.
 *
 * Such a run is about somebody else's comment, so it keeps everything but her
 * address: it leaves the trigger's list and every copy the run made of it, in a
 * step's input, output, error or logs, the run's own error, what a wait resumes
 * with, a request the run raised, the record values it keeps to undo its writes,
 * and its operator-search text. The other
 * participants, the statuses and the timings stay, the run carries no erasure
 * date, and one that waits goes on without her. A row is written only when it
 * held the address, and only its columns that did; it is locked as it is read,
 * so a run going on meanwhile never gets back a value it had moved on from.
 *
 * Only the whole address counts (`address-removal.ts`).
 */

import { sql, type SQL } from 'drizzle-orm'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { jsonTextWithoutAddress, withoutAddress } from '@/domain/kernel/sanitize/address-removal'
import { withErasedApprovers } from '@/domain/models/app/automations/actions/approval/approver-validation'
import {
  PARTICIPANT_REF,
  participantKey,
} from '@/domain/models/app/automations/run-named-people-service'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { bindJsonTextOn } from '@/infrastructure/database/sql/sql-utils'
import { lockRuns } from './account-purge-run-locks'
import { chunksOf, inList, inTurn } from './sql/statement-slices'
import type { TransactionOn } from './drizzle/layer'

/** One table a run's copies stand in, and its columns that can quote an address. */
interface CopyTable {
  readonly name: string
  readonly json: readonly string[]
  readonly text: readonly string[]
  /** The column of `text` whose length in bytes the row keeps in `bytes`. */
  readonly sized?: string
  /** The rows of `runs` in it. */
  readonly of: (runs: Readonly<SQL>) => Readonly<SQL>
}

const COPY_TABLES: readonly CopyTable[] = [
  {
    name: 'automation_runs',
    json: ['trigger_data', 'resume_cursor', 'files_ledger', 'handed_values'],
    text: ['error'],
    of: (runs) => sql`id IN (${runs})`,
  },
  {
    name: 'automation_run_steps',
    json: ['input', 'output', 'logs', 'reads', 'nested'],
    text: ['error', 'client_error'],
    of: (runs) => sql`run_id IN (${runs})`,
  },
  {
    name: 'automation_approval_requests',
    json: ['approvers', 'action_payload', 'execution'],
    text: ['message'],
    of: (runs) => sql`(run_id IN (${runs}) OR agent_run_id IN (${runs}))`,
  },
  {
    // The record values a run keeps to undo its writes, as long as it may be undone. Where the run
    // wrote her address, the value no longer matches its record, which an undo leaves as it is;
    // where the run replaced it, an undo gives the record its earlier value without the address.
    name: 'automation_run_writes',
    json: [],
    text: ['previous'],
    sized: 'previous',
    of: (runs) => sql`run_id IN (${runs})`,
  },
  {
    name: '_admin_search_index',
    json: [],
    text: ['title', 'body'],
    of: (runs) => sql`type = 'run' AND entity_id IN (${runs})`,
  },
]

/** A request's approvers without `address`, whose place in the list stays taken. */
const approversWithout = (held: string, address: string): string => {
  const approvers = parseJsonText(held)
  const kept = withErasedApprovers(approvers, (named) => named === address.trim().toLowerCase())
  return kept === approvers ? held : JSON.stringify(kept)
}

/** A chunk small enough that the values it reads stay a small part of memory. */
const RUNS_AT_ONCE = 50

/** The assignments that take `address` out of one row's columns; none when it holds none. */
const cleanedColumns = (
  { dialect }: TransactionOn,
  table: CopyTable,
  row: Readonly<Record<string, unknown>>,
  address: string
): readonly Readonly<SQL>[] => {
  const texts = table.text.flatMap((column) => {
    const held = row[column]
    if (typeof held !== 'string') return []
    const kept = withoutAddress(held, address)
    if (kept === held) return []
    const assigned = sql`${sql.identifier(column)} = ${kept}`
    return column === table.sized && typeof kept === 'string'
      ? [assigned, sql`bytes = CAST(${new TextEncoder().encode(kept).byteLength} AS INTEGER)`]
      : [assigned]
  })
  const documents = table.json.flatMap((column) => {
    const held = row[column]
    if (typeof held !== 'string') return []
    const kept =
      column === 'approvers'
        ? approversWithout(held, address)
        : jsonTextWithoutAddress(held, address)
    return kept === held
      ? []
      : [sql`${sql.identifier(column)} = ${bindJsonTextOn(dialect.kind, kept)}`]
  })
  return [...texts, ...documents]
}

const cleanTable = async (
  on: TransactionOn,
  table: CopyTable,
  runIds: readonly string[],
  address: string
): Promise<void> => {
  const { tx, dialect } = on
  const target = dialect.sql.systemTableRef(table.name)
  const columns = [...table.json, ...table.text].map(
    (column) => sql`CAST(${sql.identifier(column)} AS TEXT) AS ${sql.identifier(column)}`
  )
  // SQLite has no row locks and a single writer: nothing to take.
  const lock = dialect.sql.singleWriter ? sql`` : sql` FOR UPDATE`
  const rows = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT id, ${sql.join(columns, sql`, `)} FROM ${target} WHERE ${table.of(inList(runIds))} ORDER BY id${lock}`
  )
  const changed = rows.flatMap((row) => {
    const assignments = cleanedColumns(on, table, row, address)
    return assignments.length === 0 ? [] : [{ id: row['id'], assignments }]
  })
  await inTurn(changed, ({ id, assignments }) =>
    executeRawOn(
      dialect.kind,
      tx,
      sql`UPDATE ${target} SET ${sql.join([...assignments], sql`, `)} WHERE id = ${id}`
    )
  )
}

const slicesOf = (runIds: readonly string[]): readonly (readonly string[])[] =>
  Array.from({ length: Math.ceil(runIds.length / RUNS_AT_ONCE) }, (_, index) =>
    runIds.slice(index * RUNS_AT_ONCE, (index + 1) * RUNS_AT_ONCE)
  )

/**
 * Take `address` out of everything the runs `runIds` keep, then drop their
 * index entry for it: they no longer list her.
 */
export const takeParticipantOut = async (
  on: TransactionOn,
  runIds: readonly string[],
  address: string
): Promise<void> => {
  await lockRuns(on, runIds)
  await inTurn(slicesOf(runIds), (slice) =>
    inTurn(COPY_TABLES, (table) => cleanTable(on, table, slice, address))
  )
  await inTurn(chunksOf(runIds), (chunk) =>
    executeRawOn(
      on.dialect.kind,
      on.tx,
      sql`DELETE FROM ${on.dialect.sql.systemTableRef('automation_run_refs')}
          WHERE table_name = ${PARTICIPANT_REF} AND record_id = ${participantKey(address)} AND run_id IN (${inList(chunk)})`
    )
  )
}
