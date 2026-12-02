/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A signing request's table, read through the table's renames.
 *
 * A request's `table_name` is part of its evidence: the evidence guard
 * refuses any change of it, so a rename never moves it. The engine reads it
 * instead: a request read back names the table its stored name denotes today,
 * and a lookup of a table's requests matches every name they may hold for it,
 * keeping only the rows whose stored name, read at the time each was written,
 * denotes that table (`table-name-history-service.ts`).
 */

import { epochMsOf } from './table-name-history-queries'
import type { TableNameHistory } from '@/domain/models/app/tables/table-name-history-service'

type Row = Readonly<Record<string, unknown>>

/** The requests of one table as stored: every name they may hold, and the rows that denote it. */
export interface StoredRequestTable {
  readonly names: readonly string[]
  /** Whether a row (`table_name`, `created_at`) denotes the table. */
  readonly denotes: (row: Row) => boolean
}

/** The requests of the table called `current` today, as `history` reads them. */
export const storedRequestTable = (
  history: TableNameHistory,
  current: string
): StoredRequestTable => ({
  names: history.storedNamesOf(current),
  denotes: (row) =>
    history.currentNameOf(String(row['table_name']), epochMsOf(row['created_at'])) === current,
})

/**
 * `request` naming the table its stored name denotes today. A request of a
 * table dropped since keeps the name it was written under.
 */
export const withCurrentTable =
  (history: TableNameHistory) =>
  <R extends { readonly tableName: string; readonly createdAt: string }>(request: R): R => ({
    ...request,
    tableName:
      history.currentNameOf(request.tableName, epochMsOf(request.createdAt)) ?? request.tableName,
  })
