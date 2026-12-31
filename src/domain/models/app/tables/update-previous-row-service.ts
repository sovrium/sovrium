/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The previous row an update's record automations compare against. Pure.
 *
 * An update reads the row before its transaction opens: the business rules and
 * the many-to-many links are judged on that read. Another write can commit
 * between that read and the update's own statement: an AI refinement writing
 * its value back, say. Compared with that early read, a column the update never
 * touched looks changed, and an automation watching it starts for a change this
 * write did not make.
 *
 * The write's transaction reads the row again right before its statement, and
 * reports both rows. A column the two show alike was not changed by this write:
 * where the early read disagrees with the transaction's own, the early read is
 * stale, and the column reads as the written record holds it, unchanged.
 */

import { sameStoredValue } from './record-version-service'

type Row = Readonly<Record<string, unknown>>

/** One row change a write committed, as its transaction read it before and after. */
export interface CommittedUpdate {
  readonly tableName: string
  readonly event: string
  readonly recordId: string
  readonly row?: Row | undefined
  readonly previous?: Row | undefined
}

/**
 * `before` (read before the write's transaction), with each column the
 * transaction shows unchanged by this write, but `before` shows otherwise, read
 * from `record` (the written record). Without the transaction's own rows for
 * this record, `before` as it is.
 */
export const previousRowAsWritten = (input: {
  readonly tableName: string
  readonly before: Row | undefined
  readonly record: Row
  readonly changes: readonly CommittedUpdate[]
}): Row | undefined => {
  const { tableName, before, record, changes } = input
  if (before === undefined) return undefined
  const recordId = String(record['id'])
  // Matched on the id the row stores: the write may name the record by another
  // spelling of it (an upper-case UUID, a zero-padded number) the routes accept.
  const change = changes.find(
    (c) =>
      c.tableName === tableName &&
      c.event === 'update' &&
      (c.recordId === recordId || String(c.row?.['id']) === recordId)
  )
  const { previous, row } = change ?? {}
  if (previous === undefined || row === undefined) return before
  const staleUntouched = (column: string): boolean =>
    Object.hasOwn(previous, column) &&
    Object.hasOwn(row, column) &&
    Object.hasOwn(record, column) &&
    sameStoredValue(previous[column], row[column]) &&
    !sameStoredValue(before[column], previous[column])
  return Object.fromEntries(
    Object.entries(before).map(([column, value]) => [
      column,
      staleUntouched(column) ? record[column] : value,
    ])
  )
}
