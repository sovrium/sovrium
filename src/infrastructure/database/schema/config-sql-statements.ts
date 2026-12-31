/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { configSqlRefusal } from '@/domain/models/app/config-sql-validation'
import { executeSingleStatements, refuseBoot } from '../sql/single-statement-execution'
import { SQLExecutionError, type TransactionLike } from '../sql/sql-execution'
import type { App } from '@/domain/models/app'
import type { Table } from '@/domain/models/app/tables'

/** The refusal of a view's query holding a second statement. */
export const viewQueryRefusal = (viewId: string, tableName: string): string =>
  `The view "${viewId}" of table "${tableName}" has a query holding more than one statement: a view's query is one SELECT, which may end with one semicolon.`

/** The refusal of a check constraint holding a second statement. */
export const checkConstraintRefusal = (name: string, tableName: string): string =>
  `The check constraint "${name}" of table "${tableName}" holds more than one statement: a check is one condition.`

/** The refusal of an index condition holding a second statement. */
export const indexConditionRefusal = (name: string, tableName: string): string =>
  `The index "${name}" of table "${tableName}" has a where condition holding more than one statement: a condition is one expression.`

/** The refusal of a domain's check holding a second statement. */
export const domainCheckRefusal = (typeName: string): string =>
  `The domain "${typeName}" in postgres.types has a check holding more than one statement: a check is one condition.`

/**
 * The reading of every piece of configuration SQL on this engine, again at
 * migration time, before any table is touched: a duplicate of the call every
 * boot makes before its fast path, kept beside the steps that run the pieces.
 */
export const refuseSeveralStatements = (
  tx: TransactionLike,
  tables: readonly Table[],
  app: App
): Effect.Effect<void, SQLExecutionError> => {
  const refusal = configSqlRefusal({ tables, postgres: app.postgres }, tx.dialect)
  return refusal === undefined ? Effect.void : Effect.fail(refuseBoot(refusal))
}

/** The name a statement's text gives its object after `pattern`, quoted or bare. */
const nameAfter = (sql: string, pattern: RegExp): string | undefined =>
  pattern
    .exec(sql)
    ?.slice(1)
    .find((part) => part !== undefined)

/**
 * The sentence for a text of `table` the single-statement executor refused
 * because the database found a second statement in it (the reading missed
 * it): the object the text carries, with its clause.
 */
export const helperRefusalSentence = (
  sql: string,
  table: Pick<Table, 'name' | 'constraints'>
): string => {
  const view = nameAfter(sql, /^\s*CREATE\s+(?:MATERIALIZED\s+)?VIEW\s+(?:"([^"]+)"|([^\s(]+))/i)
  if (view !== undefined) return viewQueryRefusal(view, table.name)
  const index = nameAfter(
    sql,
    /^\s*CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"([^"]+)"|([^\s(]+))/i
  )
  if (index !== undefined) return indexConditionRefusal(index, table.name)
  const constraint = nameAfter(sql, /ADD\s+CONSTRAINT\s+(?:"([^"]+)"|([^\s(]+))/i)
  return checkConstraintRefusal(
    constraint ?? table.constraints?.[0]?.name ?? table.name,
    table.name
  )
}

/**
 * Run engine DDL of `table` that carries configuration text, each statement
 * through the single-statement executor; a second statement the database
 * finds refuses the boot with the sentence naming its object.
 */
export const runTableDdl = (
  tx: TransactionLike,
  table: Pick<Table, 'name' | 'constraints'>,
  statements: readonly string[]
): Effect.Effect<void, SQLExecutionError> =>
  executeSingleStatements(tx, statements).pipe(
    Effect.catchTag('SeveralStatementsError', (error) =>
      Effect.fail(
        error.reason === 'several'
          ? refuseBoot(helperRefusalSentence(error.sql, table))
          : new SQLExecutionError({
              message: `SQL execution failed: a statement starting otherwise than the engine writes was refused`,
              sql: error.sql,
            })
      )
    )
  )
