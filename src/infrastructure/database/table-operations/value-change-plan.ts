/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a migration does to the VALUES of one table: a choice that is no longer
 * offered, one written with other capitals, a field that stores another kind.
 *
 * Read-only, and shared by the boot and by `--dry-run`, so the plan an
 * operator reads is the change the migration makes. What becomes of each value
 * is `value-change-service.ts`; this file reads the values and decides whether
 * the table lets them go:
 *
 * - A change that loses nothing is made, whatever the table says.
 * - A change that loses values, whole or in part, is made when the table carries
 *   `allowDestructive: true`, and named in the plan.
 * - Without it, a choice rows hold is refused here, before any DDL, and so is a
 *   value the new type would hold only in part; any other change of type is left
 *   to the pre-flight that already refuses it (`type-change-preflight.ts`).
 *   A `multi-select` on SQLite, which no constraint ever checked, keeps its
 *   rows as they are.
 * - A `required` field with no `default` has nothing to put in the place of a
 *   value that goes: refused either way.
 */

import { Effect } from 'effect'
import { isConvertibleValue } from '@/domain/models/app/tables/stored-text-conversion-service'
import {
  hasEffect,
  valueChangeOf,
  type FieldShape,
  type ValueChange,
  type ValueEffect,
  type ValueOutcome,
} from '@/domain/models/app/tables/value-change-service'
import { recordedFieldsOf } from '../schema-migration/column-change-plan'
import { detectFieldRenames } from '../schema-migration/rename-detection'
import { heldValuesOf, heldValuesStatement, type HeldValue } from '../sql/held-value-text'
import { executeSQL, type SQLExecutionError, type TransactionLike } from '../sql/sql-execution'
import { postgresColumnTypeOf } from '../sql/sql-postgres-column-types'
import type { ExistingColumnInfo } from '../schema-migration/column-detection'
import type { Table } from '@/domain/models/app/tables'

/** What the plan is computed from. */
export interface ValueChangeInputs {
  readonly tx: TransactionLike
  readonly table: Table
  /** The relation that holds the rows today. */
  readonly source: string
  readonly existingColumns: ReadonlyMap<string, ExistingColumnInfo>
  readonly previousSchema?: { readonly tables: readonly object[] } | undefined
  /** Every table the config declares, by name: finds a renamed table's last definition. */
  readonly tablePrimaryKeyTypes?: ReadonlyMap<string, unknown>
}

/** A held value and what becomes of it. */
export interface JudgedValue extends HeldValue {
  readonly outcome: ValueOutcome
}

/** One field that stores other values than the last migration recorded. */
export interface ChangedField {
  /** The field as the last migration recorded it. */
  readonly before: FieldShape
  readonly field: Table['fields'][number]
  readonly change: ValueChange
  /** Its column, under the name it has before the field is renamed. */
  readonly column: string
  readonly live: ExistingColumnInfo
}

/** One field whose values the migration rewrites. */
export interface FieldValueChange extends ChangedField {
  readonly values: readonly JudgedValue[]
}

/** The changes to make, what they lose in words, and why the migration must stop. */
export interface ValueChangePlan {
  readonly changes: readonly FieldValueChange[]
  readonly losses: readonly string[]
  readonly refusals: readonly string[]
}

/** How many values a sentence names before it counts the others. */
const MAX_NAMED = 5

const rowsWords = (rows: number): string => `${String(rows)} ${rows === 1 ? 'row' : 'rows'}`

const rowsOf = (values: readonly JudgedValue[]): number =>
  values.reduce((sum, value) => sum + value.rows, 0)

/** The values named, the first few of them. */
const named = (values: readonly JudgedValue[]): string => {
  const shown = values.slice(0, MAX_NAMED).map((value) => `\`${value.held.slice(0, 60)}\``)
  const others = values.length - shown.length
  return `${shown.join(', ')}${others > 0 ? ` and ${String(others)} more` : ''}`
}

const having = (values: readonly JudgedValue[], that: ValueEffect): readonly JudgedValue[] =>
  values.filter(({ outcome }) => hasEffect(outcome, that))

/** The sentence saying which values a permitted change keeps only in part. */
const cutOf = (tableName: string, { field, values }: FieldValueChange): readonly string[] => {
  const cut = having(values, 'inPart')
  return cut.length === 0
    ? []
    : [
        `would change \`${tableName}.${field.name}\` in ${rowsWords(rowsOf(cut))} to the nearest value ${field.type} can hold: ${named(cut)}`,
      ]
}

/** The sentence saying which values a permitted change clears. */
const clearedOf = (
  tableName: string,
  { field, change, values }: FieldValueChange
): readonly string[] => {
  const lost = having(values, 'cleared')
  if (lost.length === 0) return []
  const why = change.kind === 'options' ? 'is no longer offered' : `does not fit ${field.type}`
  const start =
    'required' in field && field.required === true ? '; the field takes its default' : ''
  return [
    `would clear \`${tableName}.${field.name}\` in ${rowsWords(rowsOf(lost))}, whose value ${why}: ${named(lost)}${start}`,
  ]
}

/** Why the change stops when nothing can stand in the place of a value. */
const blockedRefusal = (tableName: string, { field, change, values }: FieldValueChange): string => {
  const blocked = having(values, 'blocked')
  return [
    `\`${tableName}.${field.name}\` is \`required\` with no \`default\`, and ${rowsWords(rowsOf(blocked))} of the existing data ` +
      `${change.kind === 'options' ? 'hold a choice it no longer offers' : `hold a value that does not fit ${field.type}`}: ${named(blocked)}`,
    'Give the field a `default`, or change these rows first.',
    'Nothing has been changed.',
  ].join('\n')
}

/** Why a removed choice stops the migration of a table that does not let values go. */
const choiceRefusal = (tableName: string, { field, values }: FieldValueChange): string => {
  const lost = having(values, 'lost')
  return [
    `\`${tableName}.${field.name}\` no longer offers a choice the existing data holds in ${rowsWords(rowsOf(lost))}: ${named(lost)}`,
    'Offer it again, change these rows first, or set `allowDestructive: true` on the table to clear it.',
    'Nothing has been changed.',
  ].join('\n')
}

/**
 * The values of a type change nobody allowed to lose that stop it here, past the
 * pre-flight that reads whole numbers, numbers and yes/no out of a text: a text
 * that is no choice, a number out of bounds, which the new column would refuse all
 * the same, and every one that is lost once the column would hold one in part,
 * which no column refuses.
 */
const refusedValues = ({ change, values }: FieldValueChange): readonly JudgedValue[] => {
  const lost = having(values, 'lost')
  if (change.to === 'choice' || having(lost, 'inPart').length > 0) return lost
  const { to } = change
  if (to !== 'integer' && to !== 'numeric') return []
  const isScalar = change.from === 'integer' || change.from === 'numeric'
  return lost.filter(
    ({ held }) => Number.isFinite(Number(held)) && (isScalar || isConvertibleValue(held, to))
  )
}

/** Why a change of type stops on values the new column refuses, or would hold only in part. */
const typeRefusal = (
  tableName: string,
  { field }: FieldValueChange,
  refused: readonly JudgedValue[]
): string => {
  const [unread, cut] = [having(refused, 'cleared'), having(refused, 'inPart')]
  const why = [
    ...(unread.length > 0
      ? [
          `the existing data holds a value it does not accept in ${rowsWords(rowsOf(unread))}: ${named(unread)}`,
        ]
      : []),
    ...(cut.length > 0
      ? [
          `it can hold only part of the value the existing data holds in ${rowsWords(rowsOf(cut))}: ${named(cut)}`,
        ]
      : []),
  ].join('; and ')
  const allowed = [
    ...(unread.length > 0 ? ['clear them'] : []),
    ...(cut.length > 0 ? [`keep the nearest value ${field.type} can hold`] : []),
  ].join(', or ')
  return [
    `\`${tableName}.${field.name}\` cannot become ${field.type}: ${why}`,
    `Revert the field type, change these rows first, or set \`allowDestructive: true\` on the table to ${allowed}.`,
    'Nothing has been changed.',
  ].join('\n')
}

/** What one change comes to on this table: made, refused, or left to what refuses it today. */
const verdictOf = (inputs: ValueChangeInputs, planned: FieldValueChange): ValueChangePlan => {
  const { table, tx } = inputs
  const none: ValueChangePlan = { changes: [], losses: [], refusals: [] }
  const clears = planned.values.some(
    ({ outcome }) => outcome.lost || outcome.blocked || outcome.becomes === undefined
  )
  const blocked = planned.values.some((value) => value.outcome.blocked)
  if (table.allowDestructive === true || !clears) {
    const losses = [...clearedOf(table.name, planned), ...cutOf(table.name, planned)]
    if (!blocked) return { changes: [planned], losses, refusals: [] }
    return { ...none, refusals: [blockedRefusal(table.name, planned)] }
  }
  if (planned.change.kind === 'type') {
    const refused = refusedValues(planned)
    return refused.length === 0
      ? none
      : { ...none, refusals: [typeRefusal(table.name, planned, refused)] }
  }
  return tx.dialect === 'sqlite' && planned.change.to === 'choices'
    ? none
    : { ...none, refusals: [choiceRefusal(table.name, planned)] }
}

/**
 * The changes between the last migration and this one that touch stored values.
 * A field renamed in the same edit is compared with its own last definition, and
 * read under the name its column still has.
 */
export const changedFields = (inputs: ValueChangeInputs): readonly ChangedField[] => {
  const { table, existingColumns, previousSchema } = inputs
  const recorded = new Map(recordedFieldsOf(inputs)?.map((field) => [field.name, field]))
  const renames = detectFieldRenames(table.name, table.fields, previousSchema)
  const formerNames = new Map([...renames].map(([from, to]) => [to, from]))
  return table.fields.flatMap((field) => {
    const column = formerNames.get(field.name) ?? field.name
    const before = recorded.get(column)
    const live = existingColumns.get(column)
    if (before === undefined || live === undefined) return []
    // The column goes with the field that leaves this name: this one is an added field.
    if (column === field.name && renames.has(column)) return []
    if (postgresColumnTypeOf(field) !== undefined) return []
    const change = valueChangeOf({ ...before }, { ...field })
    return change === undefined ? [] : [{ before: { ...before }, field, change, column, live }]
  })
}

/**
 * The value changes of one table. No query is issued for a table whose fields
 * keep their type and their choices; otherwise one `GROUP BY` per such field.
 */
export const planValueChanges = (
  inputs: ValueChangeInputs
): Effect.Effect<ValueChangePlan, SQLExecutionError> =>
  Effect.forEach(changedFields(inputs), (changed) =>
    executeSQL(
      inputs.tx,
      heldValuesStatement({
        dialect: inputs.tx.dialect,
        relation: inputs.source,
        column: changed.column,
        liveType: changed.live.dataType,
      })
    ).pipe(
      Effect.map((rows) =>
        verdictOf(inputs, {
          ...changed,
          values: heldValuesOf(rows).map((value) => ({
            ...value,
            outcome: changed.change.outcomeOf(value.held),
          })),
        })
      )
    )
  ).pipe(
    Effect.map((plans) => ({
      changes: plans.flatMap((plan) => plan.changes),
      losses: plans.flatMap((plan) => plan.losses),
      refusals: plans.flatMap((plan) => plan.refusals),
    }))
  )
