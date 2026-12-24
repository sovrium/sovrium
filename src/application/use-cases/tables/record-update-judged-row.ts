/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The row an update's AI fields are judged against: the row as the write's own
 * transaction read it, never the read made before the transaction opened.
 *
 * Another write can commit between that early read and the update's statement:
 * an AI refinement writing its value back, or another editor saving the same
 * sources. Judged against the early read, a save that sends a refined value
 * back would count as a person overriding it, and a save that leaves the
 * sources as they already stood would queue one more refinement. So:
 *
 * - on SQLite, the first drafts merged into the write are computed inside its
 *   transaction, on the row it read ({@link aiDraftsOn});
 * - after the write, the refinement signal compares against the row the
 *   transaction reported ({@link rowAsTheWriteRead}).
 *
 * Both halves read the same row, so a write never re-drafts a column while the
 * signal it sends says the sources did not move.
 */

import { applyAiComputeBaseline } from '@/domain/models/app/tables/ai-compute-apply-baseline'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import type { InTransactionDrafts } from '@/application/ports/repositories/tables/in-transaction-rule-judge'
import type { CommittedRowChange } from '@/application/ports/services/record-change-feed'
import type { App } from '@/domain/models/app'

type Row = Readonly<Record<string, unknown>>

/** The table an update addresses, in the app that declares it. */
interface Scope {
  readonly app: App
  readonly tableName: string
}

/**
 * SQLite has no procedural language, so the AI-compute baseline PostgreSQL
 * computes in a BEFORE trigger is merged into the write here, against
 * `previous`. No-op on PostgreSQL and for tables without AI-compute fields.
 */
export function mergeAiBaseline(
  scope: Scope,
  fields: Row,
  previous: Row | undefined,
  isSqlite: boolean
): Row {
  const table = findTableByName(scope.app.tables, scope.tableName)
  if (!table || !isSqlite) return fields
  return {
    ...fields,
    ...applyAiComputeBaseline({ table, op: 'update', incoming: fields, old: previous }),
  }
}

/**
 * The first drafts a SQLite update merges into `fields`, computed once its
 * transaction has read the row it replaces, as the PostgreSQL trigger computes
 * them on `OLD`. `undefined` on PostgreSQL, where the trigger does it.
 */
export const aiDraftsOn = (
  scope: Scope,
  fields: Row,
  isSqlite: boolean
): InTransactionDrafts | undefined => {
  const table = findTableByName(scope.app.tables, scope.tableName)
  if (!table || !isSqlite) return undefined
  return (row) => applyAiComputeBaseline({ table, op: 'update', incoming: fields, old: row })
}

/**
 * The row the update's transaction read right before its statement, as the
 * write reported it in `changes`, over `before` (the early read) for any column
 * it does not hold. `before` as it is when the write reported no row for this
 * record.
 */
export const rowAsTheWriteRead = (input: {
  readonly tableName: string
  readonly before: Row | undefined
  readonly record: Row
  readonly changes: readonly CommittedRowChange[]
}): Row | undefined => {
  const { tableName, before, record, changes } = input
  const recordId = String(record['id'])
  // Matched on the id the row stores: the write may name the record by another spelling.
  const change = changes.find(
    (c) =>
      c.tableName === tableName &&
      c.event === 'update' &&
      (c.recordId === recordId || String(c.row?.['id']) === recordId)
  )
  return change?.previous === undefined ? before : { ...before, ...change.previous }
}
