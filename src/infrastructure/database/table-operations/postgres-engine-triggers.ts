/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Taking away the engine's own triggers of a PostgreSQL table, each with the
 * function it calls.
 *
 * A PostgreSQL trigger runs a function that stays behind when the trigger goes,
 * and neither goes with a column: the function goes on naming it, and every
 * write to the table then fails. So whatever takes a trigger away reads both
 * from the catalog here. Only the engine's are touched: a trigger or a function
 * made by hand stays, and so does a function another trigger still calls.
 */

import { Effect } from 'effect'
import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { executeSQL, type SQLExecutionError, type TransactionLike } from '../sql/sql-execution'

/** One trigger of a table, with the function it calls. */
export interface TableTrigger {
  readonly name: string
  readonly function: string
  /** A trigger on another table calls the same function. */
  readonly calledElsewhere: boolean
}

const TRIGGERS_WITH_FUNCTIONS_SQL = `SELECT t.tgname AS name, p.proname AS function,
       EXISTS (SELECT 1 FROM pg_trigger o WHERE o.tgfoid = t.tgfoid AND o.tgrelid <> t.tgrelid) AS elsewhere
  FROM pg_trigger t
  JOIN pg_class c ON c.oid = t.tgrelid
  JOIN pg_proc p ON p.oid = t.tgfoid
 WHERE c.relname = $1 AND pg_table_is_visible(c.oid) AND NOT t.tgisinternal
 ORDER BY t.tgname`

/** The triggers PostgreSQL holds on `relation`, each with its function. */
export const readTableTriggers = (
  tx: TransactionLike,
  relation: string
): Effect.Effect<readonly TableTrigger[], SQLExecutionError> =>
  executeSQL(tx, TRIGGERS_WITH_FUNCTIONS_SQL, [relation]).pipe(
    Effect.map((rows) =>
      (rows as readonly Readonly<Record<string, unknown>>[]).map((row) => ({
        name: String(row['name']),
        function: String(row['function']),
        calledElsewhere: row['elsewhere'] === true,
      }))
    )
  )

/** How the trigger generators open the name of a function they write for a table. */
const FUNCTION_VERBS = ['set', 'prevent', 'update', 'compute', 'trigger'] as const

/** Whether the engine wrote `functionName` for the relation `relation`. */
export const isEngineFunctionNamedAfter = (functionName: string, relation: string): boolean =>
  FUNCTION_VERBS.some((verb) => functionName.startsWith(`${verb}_${relation.toLowerCase()}_`))

/**
 * The statements that take `leaving` off `relation`, then the functions the
 * engine wrote for one of `names` that nothing calls any more. Pure.
 */
export const triggerDropStatements = (params: {
  readonly relation: string
  /** Every trigger of the table. */
  readonly triggers: readonly TableTrigger[]
  /** Those that go. */
  readonly leaving: readonly TableTrigger[]
  /** The relation names the functions may carry. */
  readonly names: readonly string[]
}): readonly string[] => {
  const { relation, triggers, leaving, names } = params
  const gone = new Set(leaving.map((trigger) => trigger.name))
  const stillCalled = new Set(
    triggers.filter((trigger) => !gone.has(trigger.name)).map((trigger) => trigger.function)
  )
  const functions = new Set(
    leaving
      .filter((trigger) => !trigger.calledElsewhere && !stillCalled.has(trigger.function))
      .map((trigger) => trigger.function)
      .filter((name) => names.some((from) => isEngineFunctionNamedAfter(name, from)))
  )
  return [
    ...leaving.map(
      (trigger) =>
        `DROP TRIGGER IF EXISTS ${quoteSqlIdentifier(trigger.name)} ON ${quoteSqlIdentifier(relation)}`
    ),
    ...[...functions].map((name) => `DROP FUNCTION IF EXISTS ${quoteSqlIdentifier(name)}()`),
  ]
}
