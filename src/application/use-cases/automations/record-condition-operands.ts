/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  conditionValueAt,
  type DateReading,
} from '@/domain/models/app/automations/condition-relative-date-service'
import { checkboxLiteralOf } from '@/domain/models/app/tables/checkbox-literal-service'
import { readStoredNumber } from '@/domain/models/app/tables/stored-value-service'
import { hydratedFieldIdOf } from './hydrated-field-reference'
import { lookupPath, resolveTriggerInString } from './resolve-trigger-data'
import type { GivenAs } from './date-reading'
import type { TemplateRenderer } from '@/application/ports/services/template-engine'

/**
 * The two sides of a record trigger's condition, as they are compared: the
 * value the row holds, and the one the condition was written with. The operator
 * itself is judged by the shared table (`comparison-operators.ts`).
 */

/** The row after the event, and the row before it when the event is an update. */
export interface ConditionRows {
  readonly record: Readonly<Record<string, unknown>>
  readonly previousRecord: Readonly<Record<string, unknown>> | undefined
  readonly templates: TemplateRenderer
  /** The table the rows are of, and what a relative date (`$today-7d`) is read with. */
  readonly dates?: DateReading & { readonly table: string }
  /** What a field of the rows gives, where a row may hold it in another shape. */
  readonly givenAs?: (field: string) => GivenAs | undefined
}

/** A `field` that is exactly one reference to a row: `{{trigger.data.record.amount}}`. */
const ROW_PATH = /^\{\{\s*((?:trigger\.data\.)?(?:record|previousRecord)\.[\w.]+)\s*\}\}$/

/** The rows as a template reads them. */
const contextOf = ({ record, previousRecord }: ConditionRows) => {
  const data = previousRecord === undefined ? { record } : { record, previousRecord }
  return { ...data, trigger: { data } }
}

/**
 * A condition's `field` against the rows. A literal name is read as a column,
 * the row's own value. Any text with a template in it is
 * the text it renders as, a whole reference (`{{record.X}}`) included. A
 * hydrated user or relationship field compares the id it stores in both forms.
 */
const fieldValueOf = (field: string, rows: ConditionRows): unknown => {
  const { record, templates } = rows
  if (field.includes('{{')) return resolveTriggerInString(field, contextOf(rows), templates)
  return hydratedFieldIdOf(record[field]) ?? record[field]
}

/**
 * The row's own value where `field` is one whole reference to it, else what
 * {@link fieldValueOf} reads: a relative date is compared with a date, and a
 * missing date is no date at all rather than an empty text.
 */
const dateValueOf = (field: string, rows: ConditionRows): unknown => {
  const path = ROW_PATH.exec(field.trim())?.[1]
  return path === undefined ? fieldValueOf(field, rows) : lookupPath(contextOf(rows), path)
}

/** The field of the triggering record a condition's `field` names: `due` of `{{record.due}}`. */
const ownFieldOf = (field: string): string =>
  ROW_PATH.exec(field.trim())?.[1]?.replace(/^.*[rR]ecord\./, '') ?? field

/** The operators that compare a value with one other, by order or for equality. */
const COMPARES_ONE: ReadonlySet<string> = new Set([
  'equals',
  'notEquals',
  'greaterThan',
  'greaterThanOrEqual',
  'lessThan',
  'lessThanOrEqual',
])

/**
 * The value held as what its field gives, where the condition is written so:
 * a number for a number compared with a column that gives one, a yes or a no
 * for one worked out. An empty value stays empty, and any other as it came.
 */
const heldAsGiven = (
  held: unknown,
  {
    field,
    operator,
    value,
  }: { readonly field: string; readonly operator: string; readonly value: unknown },
  givenAs: ConditionRows['givenAs']
): unknown => {
  if (typeof value === 'boolean')
    return givenAs?.(ownFieldOf(field)) === 'worked-out-yes-no'
      ? (checkboxLiteralOf(held) ?? held)
      : held
  // `ownFieldOf` is not asked here: a reference is compared as text, as it is written.
  return typeof value === 'number' && COMPARES_ONE.has(operator) && givenAs?.(field) === 'number'
    ? readStoredNumber(held)
    : held
}

/** One condition with its `field` read against the rows, ready to be judged. */
export const conditionOperandsOf = (
  condition: { readonly field: string; readonly operator: string; readonly value?: unknown },
  rows: ConditionRows
): { readonly field: unknown; readonly operator: string; readonly value: unknown } => {
  const { field, operator, value: written } = condition
  const value =
    rows.dates === undefined
      ? written
      : conditionValueAt(
          { value: written, field: ownFieldOf(field), table: rows.dates.table },
          rows.dates
        )
  // Only a relative date is changed by its reading: any other value is compared as it stands.
  const held = value === written ? fieldValueOf(field, rows) : dateValueOf(field, rows)
  return { field: heldAsGiven(held, { field, operator, value }, rows.givenAs), operator, value }
}
