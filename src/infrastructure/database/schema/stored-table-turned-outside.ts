/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Step 4 of a migration, for an app with tables whose rows live in an outside
 * database: a table the app stored that now declares a `source` refuses the
 * start, naming the table and the connection, rather than reading as a table
 * the config no longer owns and being dropped. The app does not move rows
 * between databases, and never drops its own table because its declaration
 * gained a `source`, empty or not.
 */

import { Effect } from 'effect'
import { ConfigRejectedError } from '@/domain/errors/config-rejected'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { dropObsoleteTables, findObsoleteTables } from '../schema-migration'
import { SQLExecutionError, type TransactionLike } from '../sql/sql-execution'
import type { Table } from '@/domain/models/app/tables'

/** The tables whose rows live in an outside database, with their connection. */
export interface OutsideTablesOption {
  readonly outsideTables?: readonly { readonly name: string; readonly connection: string }[]
}

/** The refusal of a stored table that turned outside, or nothing. */
const storedTableTurnedOutside = (
  tx: TransactionLike,
  tables: readonly Table[],
  outside: NonNullable<OutsideTablesOption['outsideTables']>
): Effect.Effect<void, SQLExecutionError, never> =>
  Effect.gen(function* () {
    if (outside.length === 0) return
    const obsolete = new Set((yield* findObsoleteTables(tx, tables)).map((entry) => entry.table))
    const turned = outside.find((table) => obsolete.has(sanitizeTableName(table.name)))
    if (turned === undefined) return
    const refusal = `Table '${turned.name}' was stored by the app and now reads its rows from connection '${turned.connection}': the app does not move rows between databases; give the outside table a new name and id.`
    // Carried as the cause: the start prints it as the author's refusal, not as a crash to report.
    return yield* new SQLExecutionError({
      message: refusal,
      cause: new ConfigRejectedError(refusal),
    })
  })

/** What the drop step takes: the consent, where the dropped files' keys go, the outside tables. */
export type DropStepOptions = Parameters<typeof dropObsoleteTables>[2] & OutsideTablesOption

/** {@link dropObsoleteTables}, refusing first a stored table that now reads its rows elsewhere. */
export const dropObsoleteOwnTables = (
  tx: TransactionLike,
  tables: readonly Table[],
  options: DropStepOptions,
  previousSchema?: Parameters<typeof dropObsoleteTables>[3]
): Effect.Effect<void, SQLExecutionError, never> =>
  Effect.andThen(storedTableTurnedOutside(tx, tables, options?.outsideTables ?? []), () =>
    dropObsoleteTables(tx, tables, options, previousSchema)
  )
