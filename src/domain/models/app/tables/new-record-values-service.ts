/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { checkboxLiteralOf, CHECKBOX_FIELD_TYPES } from './checkbox-literal-service'
import { FIELD_TYPE_CATEGORIES, isReadOnlyFieldType } from './fields/field-types/catalog'
import { columnHoldsText, holdsNumber } from './filter-value-fit-service'
import { isListColumnField } from './user-list-field-service'

/**
 * What a list of records already says about a record created in it: when the
 * filter its page declares leaves one value possible for a field of the table,
 * a new record takes that value. A line typed under the lines of an invoice is
 * that invoice's.
 *
 * Only `eq` on a field the row itself holds leaves one value. A list, a range,
 * an exclusion, a field holding several values, a link to many records and a
 * field nobody writes say nothing, and neither do two `eq` naming two values.
 */

/** One condition of a filter, every reference in it already resolved. */
export interface Condition {
  readonly field: string
  readonly operator: string
  readonly value?: unknown
}

interface FieldShape {
  readonly name: string
  readonly type: string
  readonly relationType?: unknown
  readonly allowMultiple?: unknown
}

/**
 * The conditions every row of a view meets, read off its `filters` once each
 * value naming the reader or a date is resolved: its `equals`, alone or in an
 * `and` at any depth. What stands under an `or` holds for some rows only, and
 * any other operator leaves several values possible.
 */
export const conditionsOfEveryRow = (filters: unknown): readonly Condition[] => {
  if (typeof filters !== 'object' || filters === null) return []
  if ('and' in filters) {
    return Array.isArray(filters.and) ? filters.and.flatMap(conditionsOfEveryRow) : []
  }
  if (!('field' in filters) || typeof filters.field !== 'string') return []
  const { operator, value } = filters as { readonly operator?: unknown; readonly value?: unknown }
  return operator === 'equals' ? [{ field: filters.field, operator: 'eq', value }] : []
}

/** A value a new record is given. */
export type NewRecordValue = string | number | boolean

const categoryOf = (type: string): string =>
  FIELD_TYPE_CATEGORIES.find((entry) => entry.types.includes(type))?.category ?? ''

/** Whether the row holds one value for `field`, and a person may write it. */
const takesOneValue = (field: FieldShape): boolean =>
  !isReadOnlyFieldType(field.type, categoryOf(field.type)) &&
  !isListColumnField(field) &&
  field.type !== 'multiple-attachments' &&
  field.allowMultiple !== true &&
  field.relationType !== 'many-to-many' &&
  field.relationType !== 'one-to-many'

/** `value` as a field of `type` is written, or `undefined` when it cannot hold it. */
const writtenAs = (type: string, value: unknown): NewRecordValue | undefined => {
  if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') {
    return undefined
  }
  if (CHECKBOX_FIELD_TYPES.has(type)) return checkboxLiteralOf(value)
  const text = String(value)
  if (text === '' || !columnHoldsText(type, text)) return undefined
  return holdsNumber(type) ? Number(text) : text
}

/**
 * The values a record created in a list filtered by `filter` takes, by field
 * name, each typed as its field is written.
 */
export const newRecordValuesOf = (
  filter: readonly Condition[] | undefined,
  fields: readonly FieldShape[]
): Readonly<Record<string, NewRecordValue>> =>
  Object.fromEntries(
    fields.filter(takesOneValue).flatMap((field) => {
      const named = (filter ?? [])
        .filter((condition) => condition.field === field.name && condition.operator === 'eq')
        .map((condition) => writtenAs(field.type, condition.value))
      const [value] = named
      return value === undefined || named.some((other) => other !== value)
        ? []
        : [[field.name, value] as const]
    })
  )
