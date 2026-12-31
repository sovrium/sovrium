/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Writing what `value-change-plan.ts` decided: the values that change go into
 * `sovrium_value_changes`, a temporary table of the migration's own connection
 * (the field, what a row holds, what it will hold), each bound,
 * and the rebuild of the table copies the column through it. Rows whose value
 * does not change are copied as any rebuild copies them, so the work is
 * proportional to the values that change, and no trigger, constraint or
 * modification date of the old table is touched.
 *
 * Both engines take the same road. PostgreSQL could convert some columns in
 * place, and still does when every value fits and the cast exists: a rebuild is
 * asked for only when a value changes, or when the old column carries what no
 * in-place change of type survives (a list of choices, a bound, a default).
 */

import { Effect } from 'effect'
import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { resolveExpectedColumnType } from '../schema-migration/type-utils'
import { heldTextExpression } from '../sql/held-value-text'
import { executeSQL, type SQLExecutionError, type TransactionLike } from '../sql/sql-execution'
import type { ChangedField, FieldValueChange, JudgedValue } from './value-change-plan'
import type { ValueFamily } from '@/domain/models/app/tables/held-value-service'
import type { FieldShape } from '@/domain/models/app/tables/value-change-service'

/** An expression that puts the column's default where a column that must be filled holds nothing. */
export type FillNothing = (expression: string) => string

/** How a rebuild fills a column, by name, instead of copying it as it is. */
export type ColumnCopies = ReadonlyMap<string, (filled: FillNothing) => string>

/** Three values a row: well under every engine's limit on bound values. */
const ROWS_PER_INSERT = 200

const NUMBERS: ReadonlySet<ValueFamily> = new Set(['integer', 'numeric'])
const READ_FROM_TEXT: ReadonlySet<ValueFamily> = new Set(['integer', 'numeric', 'boolean'])

/** Whether a row holding `value` is written another value than the copy would write. */
const isRewritten = ({ change }: FieldValueChange, value: JudgedValue): boolean => {
  const { becomes } = value.outcome
  if (becomes === undefined) return true
  return NUMBERS.has(change.from) && NUMBERS.has(change.to)
    ? Number(becomes) !== Number(value.held)
    : becomes !== value.held
}

/** Whether the column of `field` carries a CHECK of its own, which outlives an in-place change of type. */
const isConstrained = (field: FieldShape): boolean =>
  field['type'] === 'progress' ||
  ['options', 'min', 'max', 'maxLength'].some((key) => field[key] !== undefined)

/**
 * Whether PostgreSQL converts the column in place, every value fitting. No ALTER
 * changes the type of a field renamed in the same edit (`findTypeChanges`).
 */
export const convertsInPlace = ({ before, field, change, column, live }: ChangedField): boolean =>
  column === field.name &&
  live.columnDefault === null &&
  !isConstrained(before) &&
  ((change.from === 'text' && READ_FROM_TEXT.has(change.to)) ||
    (NUMBERS.has(change.from) && NUMBERS.has(change.to)))

/** The type the rebuilt column has on PostgreSQL. */
const targetTypeOf = ({ field }: FieldValueChange): string => resolveExpectedColumnType(field)

/** The stored value out of the text the plan decided on. */
const storedFrom = (tx: TransactionLike, planned: FieldValueChange, text: string): string => {
  if (tx.dialect === 'sqlite') return text
  return planned.change.to === 'choices'
    ? `CASE WHEN ${text} IS NULL THEN NULL ELSE ARRAY(SELECT json_array_elements_text(CAST(${text} AS JSON))) END`
    : `CAST(${text} AS ${targetTypeOf(planned)})`
}

/** How a value that does not change is copied: SQLite as it is, PostgreSQL through its cast. */
const unchangedCopy = (tx: TransactionLike, planned: FieldValueChange): string => {
  const column = quoteSqlIdentifier(planned.field.name)
  if (tx.dialect === 'sqlite' || planned.change.kind === 'options') return column
  const source =
    NUMBERS.has(planned.change.from) && NUMBERS.has(planned.change.to)
      ? column
      : heldTextExpression(tx.dialect, planned.field.name, planned.live.dataType)
  return storedFrom(tx, planned, source)
}

/**
 * The copy expression of one changed field, `index` naming it in the temporary
 * table. The rebuild runs once the renames did: it reads the field's new name.
 */
const copyThroughChanges = (params: {
  readonly tx: TransactionLike
  readonly planned: FieldValueChange
  readonly index: number
  readonly filled: FillNothing
}): string => {
  const { tx, planned, index } = params
  const held = heldTextExpression(tx.dialect, planned.field.name, planned.live.dataType)
  const ofField = `FROM sovrium_value_changes WHERE change_field = ${String(index)}`
  return (
    `CASE WHEN ${held} IN (SELECT change_held ${ofField}) ` +
    `THEN (SELECT ${storedFrom(tx, planned, 'change_becomes')} ${ofField} AND change_held = ${held}) ` +
    `ELSE ${params.filled(unchangedCopy(tx, planned))} END`
  )
}

const inGroups = <T>(items: readonly T[], size: number): ReadonlyArray<readonly T[]> =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size)
  )

/** The bound rows of one insert: `($1, $2, $3), ($4, …)`. */
const placeholders = (count: number): string =>
  Array.from({ length: count }, (_, row) => {
    const first = row * 3
    return `(CAST($${String(first + 1)} AS INTEGER), $${String(first + 2)}, $${String(first + 3)})`
  }).join(', ')

/** Remove the temporary table, which outlives no migration of a table. */
export const dropValueChanges = (tx: TransactionLike): Effect.Effect<void, SQLExecutionError> =>
  executeSQL(tx, `DROP TABLE IF EXISTS sovrium_value_changes`).pipe(Effect.asVoid)

/** Fill the temporary table with the values that change. */
const recordChanges = (
  tx: TransactionLike,
  changes: readonly FieldValueChange[]
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    yield* dropValueChanges(tx)
    yield* executeSQL(
      tx,
      `CREATE TEMPORARY TABLE sovrium_value_changes (change_field INTEGER, change_held TEXT, change_becomes TEXT)`
    )
    const rows = changes.flatMap((planned, index) =>
      planned.values
        .filter((value) => isRewritten(planned, value))
        .map((value) => [index, value.held, value.outcome.becomes ?? null] as const)
    )
    yield* Effect.forEach(
      inGroups(rows, ROWS_PER_INSERT),
      (group) =>
        executeSQL(
          tx,
          `INSERT INTO sovrium_value_changes (change_field, change_held, change_becomes) VALUES ${placeholders(group.length)}`,
          group.flat()
        ),
      { discard: true }
    )
    // A hash on PostgreSQL: a held text may be longer than an ordinary index entry allows.
    yield* executeSQL(
      tx,
      `CREATE INDEX sovrium_value_changes_held ON sovrium_value_changes ${tx.dialect === 'sqlite' ? '' : 'USING hash '}(change_held)`
    )
  })

/** Whether the change needs a rebuild of the table, through the temporary one. */
export const needsRebuild = (tx: TransactionLike, planned: FieldValueChange): boolean =>
  planned.values.some((value) => isRewritten(planned, value)) ||
  (tx.dialect === 'postgres' && planned.change.kind === 'type' && !convertsInPlace(planned))

/**
 * Record the values that change and answer how the rebuild copies each column
 * concerned; none when every value is copied as it is.
 */
export const prepareValueCopies = (params: {
  readonly tx: TransactionLike
  readonly changes: readonly FieldValueChange[]
}): Effect.Effect<ColumnCopies, SQLExecutionError> =>
  Effect.gen(function* () {
    const { tx } = params
    const changes = params.changes.filter((planned) => needsRebuild(tx, planned))
    if (changes.length === 0) return new Map()
    yield* recordChanges(tx, changes)
    return new Map(
      changes.map((planned, index) => [
        planned.field.name,
        (filled: FillNothing) => copyThroughChanges({ tx, planned, index, filled }),
      ])
    )
  })
