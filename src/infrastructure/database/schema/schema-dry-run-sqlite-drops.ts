/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  planHandMadeReplay,
  readHandMadeObjects,
  skippedObjectLine,
} from '../table-operations/sqlite-hand-made-objects'
import type { ColumnDrop } from '../schema-migration/column-detection'
import type { TransactionLike } from '../sql/sql-execution'
import type { TableChange } from './schema-dry-run'
import type { Table } from '@/domain/models/app/tables'

/**
 * `change` with the hand-made indexes and triggers a SQLite rebuild would not
 * recreate — the ones naming a dropped column — listed in `lostObjects`. The
 * same catalog read and the same split as the rebuild's own. The removed
 * columns are the drops the plan carries, whatever asked for the rebuild. Any
 * other change, and every PostgreSQL plan, is returned as is.
 */
export const withLostHandMadeObjects = (params: {
  readonly tx: TransactionLike
  readonly table: Table
  /** The relation that holds the rows today. */
  readonly source: string
  readonly drops: readonly ColumnDrop[]
  readonly change: TableChange
}): Effect.Effect<TableChange, never> => {
  const { tx, table, source, drops, change } = params
  if (tx.dialect !== 'sqlite' || change.kind !== 'recreate' || drops.length === 0) {
    return Effect.succeed(change)
  }
  return readHandMadeObjects(tx, table, source).pipe(
    Effect.map((objects): TableChange => {
      const { skipped } = planHandMadeReplay(
        objects,
        drops.map((drop) => drop.column)
      )
      return skipped.length === 0
        ? change
        : { ...change, lostObjects: skipped.map(skippedObjectLine) }
    }),
    // effect-swallow: a catalog read that cannot run means "no loss is PROVEN". This is a dry-run REPORT, so it keeps the plan without the list rather than failing it; the rebuild reads the same catalog and logs what it skips.
    Effect.orElseSucceed(() => change)
  )
}
