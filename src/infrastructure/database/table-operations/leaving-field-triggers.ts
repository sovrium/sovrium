/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The autonumber and formula triggers of a PostgreSQL table whose fields an edit
 * changes, taken away before its columns are.
 *
 * One function per table writes every autonumber, another every formula no
 * generated column can hold. Each names its columns, so a column dropped while
 * its function stands fails the next write to the table, those this same
 * migration makes included. The table's feature step writes back the ones the
 * config still needs, and the formula backfill follows. SQLite rebuilds a table
 * whose triggers read a dropped column, so it needs none of this.
 */

import { Effect } from 'effect'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { triggerFormulaSignature } from '../formula/formula-trigger-generators'
import { getPhysicalTableName } from '../lookup/lookup-view-generators'
import {
  executeSQLStatements,
  type SQLExecutionError,
  type TransactionLike,
} from '../sql/sql-execution'
import { postgresStoredName } from '../sql/sql-junction-tables'
import { readTableTriggers, triggerDropStatements } from './postgres-engine-triggers'
import type { Table } from '@/domain/models/app/tables'

const NO_FORMULA = '[]'

const autonumbersOf = (fields: Table['fields']): string =>
  fields
    .filter((field) => field.type === 'autonumber')
    .map((field) => field.name)
    .join()

/**
 * The names of the triggers whose function would write a column `table` no
 * longer has, or no longer fills that way. Pure.
 *
 * @param formulasChanged - the formulas computed by a trigger are not the last migration's.
 */
export const leavingTriggerNames = (
  table: Table,
  previousFields: Table['fields'] | undefined,
  formulasChanged: boolean
): ReadonlySet<string> => {
  const relation = sanitizeTableName(getPhysicalTableName(table))
  const autonumbers = autonumbersOf(table.fields)
  const numbersLeave =
    autonumbers === '' ||
    previousFields === undefined ||
    autonumbersOf(previousFields) !== autonumbers
  const formulasLeave =
    formulasChanged || triggerFormulaSignature('postgres', table.fields) === NO_FORMULA
  return new Set(
    [
      ...(numbersLeave ? [`trigger_${relation}_autonumber_immutable`] : []),
      ...(formulasLeave ? [`trigger_compute_${relation}_formulas`] : []),
    ].map(postgresStoredName)
  )
}

/** Take away the triggers {@link leavingTriggerNames} names, each with its function. */
export const dropLeavingFieldTriggers = (
  tx: TransactionLike,
  table: Table,
  names: ReadonlySet<string>
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    if (tx.dialect === 'sqlite' || names.size === 0) return
    const relation = getPhysicalTableName(table)
    const triggers = yield* readTableTriggers(tx, relation)
    const leaving = triggers.filter((trigger) => names.has(trigger.name))
    yield* executeSQLStatements(
      tx,
      triggerDropStatements({ relation, triggers, leaving, names: [relation] })
    )
  })
