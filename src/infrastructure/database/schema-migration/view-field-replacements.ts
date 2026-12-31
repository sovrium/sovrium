/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The stored fields that take the place of a field the table's view works out:
 * a lookup, a rollup, a count, or a formula that reads one.
 *
 * Such a field has no column, so nothing is dropped and no value is lost: the
 * new one has nothing to start from. What the records showed is gone from it
 * all the same, so the plan and the start say so, once per field, on a table
 * that holds a record.
 *
 * Nothing is said of a field that does not start empty: one whose name a column
 * of the table already has, with values in it, takes them; one its definition
 * fills, with a default for one, has a value for every record.
 */

import { Effect } from 'effect'
import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { executeSQL, type TransactionLike } from '../sql/sql-execution'
import { isManyToManyRelationship, isPhysicalColumnField } from '../sql/sql-field-predicates'
import { generateColumnDefinition } from '../sql/sql-generators'
import { recordedFieldsOf, type ColumnChangeInputs } from './column-change-plan'
import { newStartNotice } from './column-change-refusals'
import { holdsNoValue } from './empty-column-drops'
import { isWorkedOut, sameId } from './leaving-columns'
import type { Fields } from '@/domain/models/app/tables/fields'

type Field = Fields[number]

type Params = Omit<ColumnChangeInputs, 'physicalTableName'> & {
  readonly tx: TransactionLike
  /** The relation holding the rows today. */
  readonly source: string
}

/** Whether the field holds what people write, in a column or in a table of links. */
const isWrittenField = (field: Field, fields: readonly Field[]): boolean =>
  !isWorkedOut(field) && (isPhysicalColumnField(field, fields) || isManyToManyRelationship(field))

/**
 * The recorded field that `field` takes the place of: the one of its name, or
 * the one of its id whose name the config gives up.
 */
const predecessorOf = (
  field: Field,
  now: readonly Field[],
  recorded: readonly Field[]
): Field | undefined => {
  const named = recorded.find((candidate) => candidate.name === field.name)
  if (named !== undefined) return named
  const same = sameId(recorded, field)
  return now.some((candidate) => candidate.name === same?.name) ? undefined : same
}

/**
 * Whether adding the field's column fills it for the records already there: its
 * definition has a default, or PostgreSQL numbers it. SQLite numbers new
 * records only.
 */
export const isFilledByItsColumn = (
  field: Field,
  { table, tx }: Pick<Params, 'table' | 'tx'>
): boolean =>
  isPhysicalColumnField(field, table.fields) &&
  / (DEFAULT|SERIAL) /.test(
    generateColumnDefinition(field, { dialect: tx.dialect, allFields: table.fields })
  )

/** Whether a column of the name `by` is there already with values, which the new field shows. */
export const takesValuesOfItsColumn = (
  { tx, source, existingColumns }: Pick<Params, 'tx' | 'source' | 'existingColumns'>,
  by: string
): Effect.Effect<boolean, never> =>
  existingColumns.has(by)
    ? holdsNoValue(tx, source, by).pipe(Effect.map((empty) => !empty))
    : Effect.succeed(false)

/** Whether the table holds a record, one in the trash included; `false` when it cannot be read. */
const holdsARecord = (tx: TransactionLike, relation: string): Effect.Effect<boolean, never> =>
  executeSQL(tx, `SELECT 1 AS record FROM ${quoteSqlIdentifier(relation)} LIMIT 1`).pipe(
    Effect.map((rows) => rows.length > 0),
    Effect.tapCause((cause) =>
      Effect.logWarning('A table could not be read; no field is said to start empty', cause)
    ),
    Effect.orElseSucceed(() => false)
  )

/**
 * One line per stored field that starts empty in the place of a field the view
 * works out. Costs no query for any other edit.
 */
export const viewFieldReplacementNotices = (
  params: Params
): Effect.Effect<readonly string[], never> =>
  Effect.gen(function* () {
    const { tx, table, source } = params
    const recorded = recordedFieldsOf(params) ?? []
    const replacements = table.fields.flatMap((by) => {
      if (!isWrittenField(by, table.fields) || isFilledByItsColumn(by, params)) return []
      const was = predecessorOf(by, table.fields, recorded)
      return was !== undefined && isWorkedOut(was) && !isPhysicalColumnField(was, recorded)
        ? [{ was, by: by.name }]
        : []
    })
    if (replacements.length === 0 || !(yield* holdsARecord(tx, source))) return []
    const notices = yield* Effect.forEach(replacements, ({ was, by }) =>
      Effect.gen(function* () {
        if (yield* takesValuesOfItsColumn(params, by)) return []
        return [newStartNotice(table.name, was, { by, filled: false })]
      })
    )
    return notices.flat()
  })
