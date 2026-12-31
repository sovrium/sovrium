/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Which linked records count, on a server-drawn read, when its filter asks
 * whether a record links any (`linked-presence-filter-service.ts`): those the
 * visitor may read in the related table, by the gate, the row rule and the list
 * admission every page read of that table answers to. Asked of the database as
 * a condition, so no linked record is read for it.
 */

import {
  callerTableGate,
  type CallerReader,
} from '@/domain/models/app/tables/caller-record-gate-service'
import {
  countedRowsOf,
  uncountedTablesIn,
  withCountedRows,
  type CountedRows,
} from '@/domain/models/app/tables/linked-presence-filter-service'
import { rowClauseOf } from './row-rule-read-check'
import type { DataSourceDb } from './data-source-contracts'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { DataFilter } from '@/domain/models/app/pages/components/data-source'

/** Whose page reads, and through what. */
interface PageVisitor {
  readonly app: App
  readonly session: SessionInfo | undefined
  readonly reader: CallerReader | undefined
  readonly db: DataSourceDb
}

const countedFor = async (visitor: PageVisitor, tableName: string): Promise<CountedRows> => {
  const { app, session, reader, db } = visitor
  const gate = callerTableGate(app, tableName, reader, db.unlockedReadPasswords)
  if (gate.kind === 'refused') return 'no-row'
  const [clause, { admission }] = await Promise.all([
    rowClauseOf(gate.rule, reader, { app, tableName, db }),
    db.readReaderRows(app, tableName, session),
  ])
  return countedRowsOf(clause, admission)
}

/** `filter` with each such condition told which linked records count for the visitor. */
export const withVisitorCounts = async (
  visitor: PageVisitor,
  filter: readonly DataFilter[]
): Promise<readonly DataFilter[]> => {
  const tables = uncountedTablesIn(filter)
  if (tables.length === 0) return filter
  const counted = await Promise.all(
    tables.map(async (name) => [name, await countedFor(visitor, name)] as const)
  )
  return withCountedRows(filter, new Map(counted))
}
