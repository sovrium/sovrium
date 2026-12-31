/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The activity entries of a table's fields through a migration, in its
 * transaction: the history of a record follows the fields the app has.
 *
 * An entry names each field it holds a value for by the field's configured
 * name (`before` and `after`, and the list of accepted proposals), so an edit
 * of a table's fields reaches it, as a table's own edit does
 * (`table-activity-entries.ts`):
 *
 * - **A field renamed under its `id`** keeps its history, under the new name:
 *   a stored field is renamed here only when the migration renames its column.
 *   A field the database computes has none; it is the same field when its
 *   number is and it works out the same thing.
 * - **A field removed** takes its values out of the entries that held them.
 * - **A field added**, stored or computed, starts with no history of its own,
 *   even under a name used before.
 * - **A computed field in the place of a written one**, or the reverse, is one
 *   removed and one added, under the same name or a new one, even when the
 *   column takes the new name.
 *
 * An entry is never deleted here, and an entry that names none of those fields
 * is not written. What was not written as the engine writes it (a side that is
 * no map of values, a text that is no JSON) is left as it is.
 *
 * What an edit did is read from the files last applied (`field-edits.ts`), so
 * without a record of them nothing is taken out; a field counts as added only
 * when the database has no column for it either.
 *
 * Every name is bound (`$n` placeholders on both engines, numbered in the order
 * a statement first reads them, which is how SQLite binds them).
 */

import { Effect } from 'effect'
import { getPhysicalTableName } from '../lookup/lookup-view-generators'
import { qualifiedSystemTable } from '../sql/dialect-ddl'
import {
  executeSQL,
  getExistingColumns,
  type SQLExecutionError,
  type TransactionLike,
} from '../sql/sql-execution'
import { fieldEditsOf, type FieldEdit, type PreviousSchema } from './field-edits'
import type { BoundStatement } from './table-activity-entries'
import type { Table } from '@/domain/models/app/tables'
import type { AuthoredTableIds } from '@/domain/models/app/tables/authored-table-ids-service'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

type Side = 'before' | 'after'

/** Where a side of an entry holds a field, as a SQLite JSON path. */
const sidePath = (side: Side, name: string): string => `$.${side}."${name}"`

const placeholders = (count: number, first: number): readonly string[] =>
  Array.from({ length: count }, (_, index) => `$${String(first + index)}`)

/**
 * How many names one statement takes out. SQLite gives a function 127
 * arguments at most, and `json_remove` takes two for each name.
 */
const NAMES_PER_STATEMENT = 50

/** Whether the side of an entry is a map holding `test` (PostgreSQL). */
const sideHolds = (side: Side, test: string): string =>
  `(jsonb_typeof(changes -> '${side}') = 'object' AND changes -> '${side}' ${test})`

/** Whether the list of accepted proposals is a list holding `test` (PostgreSQL). */
const listHolds = (test: string): string =>
  `jsonb_typeof(changes -> 'acceptedProposals') = 'array' AND changes -> 'acceptedProposals' ${test}`

/** `changes` with each side that passes `test` replaced (PostgreSQL). */
const withSides = (test: string, replaced: (side: string) => string): string =>
  (['before', 'after'] as const)
    .map(
      (side) =>
        `CASE WHEN ${sideHolds(side, test)} THEN jsonb_build_object('${side}', ${replaced(`(changes -> '${side}')`)}) ELSE '{}'::jsonb END`
    )
    .reduce((merged, side) => `${merged} || ${side}`, 'changes')

/** `test` on an entry whose text is JSON, asked of no other (SQLite, where any other raises). */
const whenJson = (test: string): string => `CASE WHEN json_valid(changes) THEN ${test} ELSE 0 END`

/** Whether the list of accepted proposals is a list holding a value that passes `test` (SQLite). */
const listHoldsValue = (test: string): string =>
  whenJson(
    `json_type(changes, '$.acceptedProposals') = 'array' AND EXISTS (SELECT 1 FROM json_each(changes, '$.acceptedProposals') WHERE value ${test})`
  )

/** The statements taking one slice of names out of the entries of `tableName` that hold them. */
const takeOutSlice = (
  dialect: DatabaseDialect,
  tableName: string,
  names: readonly string[]
): readonly BoundStatement[] => {
  const log = qualifiedSystemTable(dialect, 'activity_logs')
  const list = placeholders(names.length, 1)
  const table = `$${String(names.length + 1)}`
  if (dialect === 'postgres') {
    const array = `ARRAY[${list.map((name) => `${name}::text`).join(', ')}]`
    const test = `?| ${array}`
    return [
      {
        sql: `UPDATE ${log} SET changes = ${withSides(test, (side) => `${side} - ${array}`)} WHERE table_name = ${table} AND (${sideHolds('before', test)} OR ${sideHolds('after', test)})`,
        params: [...names, tableName],
      },
      {
        sql: `UPDATE ${log} SET changes = jsonb_set(changes, '{acceptedProposals}', (changes -> 'acceptedProposals') - ${array}) WHERE table_name = ${table} AND ${listHolds(test)}`,
        params: [...names, tableName],
      },
    ]
  }
  const paths = names.flatMap((name) => [sidePath('before', name), sidePath('after', name)])
  const bound = placeholders(paths.length, 1)
  const held = bound.map((path) => `json_type(changes, ${path}) IS NOT NULL`).join(' OR ')
  const accepted = `(${list.join(', ')})`
  return [
    {
      sql: `UPDATE ${log} SET changes = json_remove(changes, ${bound.join(', ')}) WHERE table_name = $${String(paths.length + 1)} AND ${whenJson(held)}`,
      params: [...paths, tableName],
    },
    {
      sql: `UPDATE ${log} SET changes = json_set(changes, '$.acceptedProposals', json((SELECT json_group_array(value) FROM json_each(changes, '$.acceptedProposals') WHERE value NOT IN ${accepted}))) WHERE table_name = ${table} AND ${listHoldsValue(`IN ${accepted}`)}`,
      params: [...names, tableName],
    },
  ]
}

/** The statements taking `names` out of the entries of `tableName` that hold them. */
export const activityTakeOutStatements = (
  dialect: DatabaseDialect,
  tableName: string,
  names: readonly string[]
): readonly BoundStatement[] =>
  Array.from({ length: Math.ceil(names.length / NAMES_PER_STATEMENT) }, (_, index) =>
    names.slice(index * NAMES_PER_STATEMENT, (index + 1) * NAMES_PER_STATEMENT)
  ).flatMap((slice) => takeOutSlice(dialect, tableName, slice))

/** The statements giving the entries of `tableName` that hold the field `from` its name `to`. */
export const activityFieldRenameStatements = (
  dialect: DatabaseDialect,
  tableName: string,
  [from, to]: readonly [string, string]
): readonly BoundStatement[] => {
  const log = qualifiedSystemTable(dialect, 'activity_logs')
  if (dialect === 'postgres') {
    const test = '? $1::text'
    const renamed = (side: string) =>
      `(${side} - $1::text) || jsonb_build_object($2::text, ${side} -> $1::text)`
    return [
      {
        sql: `UPDATE ${log} SET changes = ${withSides(test, renamed)} WHERE table_name = $3 AND (${sideHolds('before', test)} OR ${sideHolds('after', test)})`,
        params: [from, to, tableName],
      },
      {
        sql: `UPDATE ${log} SET changes = jsonb_set(changes, '{acceptedProposals}', ((changes -> 'acceptedProposals') - $1::text) || to_jsonb($2::text)) WHERE table_name = $3 AND ${listHolds(test)}`,
        params: [from, to, tableName],
      },
    ]
  }
  return [
    ...(['before', 'after'] as const).map((side) => ({
      sql: `UPDATE ${log} SET changes = json_remove(json_set(changes, $1, json(changes -> $2)), $2) WHERE table_name = $3 AND ${whenJson('json_type(changes, $2) IS NOT NULL')}`,
      params: [sidePath(side, to), sidePath(side, from), tableName],
    })),
    {
      sql: `UPDATE ${log} SET changes = json_set(changes, '$.acceptedProposals', json((SELECT json_group_array(CASE value WHEN $1 THEN $2 ELSE value END) FROM json_each(changes, '$.acceptedProposals')))) WHERE table_name = $3 AND ${listHoldsValue('= $1')}`,
      params: [from, to, tableName],
    },
  ]
}

/**
 * The added fields the database has no column for. A column already there holds
 * values of the field, so its history is its own; no column at all is a table
 * the database does not have yet, which has no history to take out.
 */
const addedWithoutColumn = (
  tx: TransactionLike,
  { table, added }: FieldEdit
): Effect.Effect<readonly string[], SQLExecutionError> =>
  added.length === 0
    ? Effect.succeed([])
    : Effect.map(getExistingColumns(tx, getPhysicalTableName(table)), (columns) =>
        columns.size === 0 ? [] : added.filter((name) => !columns.has(name))
      )

/**
 * The migration's step for the entries, in its transaction: after the tables
 * took their names and before their columns change, so a column added by this
 * very migration still reads as missing. What is left under a renamed field's
 * new name belongs to no field, and goes before the field takes it.
 */
export const followFieldEditsInActivity = (
  tx: TransactionLike,
  tables: readonly Table[],
  previousSchema: PreviousSchema,
  authoredIds: AuthoredTableIds
): Effect.Effect<void, SQLExecutionError> =>
  Effect.forEach(
    fieldEditsOf(tables, previousSchema, authoredIds),
    (edit) =>
      Effect.gen(function* () {
        const takenOut = [
          ...edit.removed,
          ...edit.renamed.map(([, to]) => to),
          ...(yield* addedWithoutColumn(tx, edit)),
        ]
        const statements = [
          ...activityTakeOutStatements(tx.dialect, edit.table.name, takenOut),
          ...edit.renamed.flatMap((rename) =>
            activityFieldRenameStatements(tx.dialect, edit.table.name, rename)
          ),
        ]
        yield* Effect.forEach(
          statements,
          (statement) => executeSQL(tx, statement.sql, statement.params),
          { discard: true }
        )
      }),
    { discard: true }
  )
