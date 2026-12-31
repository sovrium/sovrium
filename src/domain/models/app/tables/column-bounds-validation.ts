/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { WHOLE_NUMBER_FIELD_TYPES } from '@/domain/models/app/tables/record-write-values-validation'
import { findRelationshipLinkOverflows } from '@/domain/models/app/tables/relationship-links-validation'
import { optionValue } from '@/domain/models/app/tables/select-option'
import type { SelectOptionLike } from '@/domain/models/app/tables/select-option'

/**
 * The first value a column's own bounds refuse, read before anything is
 * written, so the refusal can say which rule the value broke: a number below
 * the column's `min` or above its `max`, a number column holding something
 * that is not a number, a fraction for a whole-number column, a single-select
 * holding a choice it does not offer, a link naming more records than its
 * `maxLinked`.
 *
 * The database keeps its own rules (a `CHECK` refusal is still reported, with
 * a sentence that names no rule); this reading only lets a form say the
 * precise one, naming the bound it broke.
 */

/** The column types whose `min` and `max` bound a number. */
const BOUNDED_NUMBER_TYPES: ReadonlySet<string> = new Set([
  'integer',
  'decimal',
  'number',
  'currency',
  'percentage',
])

/** A column as this rule reads it. */
export interface BoundedColumn {
  readonly name: string
  readonly type: string
  readonly min?: number | undefined
  readonly max?: number | undefined
  readonly options?: readonly SelectOptionLike[] | undefined
  readonly maxLinked?: number | undefined
}

/** The rule a value broke: the catalogue key that words it, and the bound it names. */
export interface ColumnBoundRefusal {
  readonly field: string
  readonly key:
    | 'form.belowMinNamed'
    | 'form.aboveMaxNamed'
    | 'form.invalidNumberNamed'
    | 'form.wholeNumberNamed'
    | 'form.optionNotOfferedNamed'
  readonly values: Readonly<Record<string, number>>
}

/** A posted answer read as a number: a number, a numeric string, or nothing to judge. */
const numberOf = (value: unknown): number | 'not-a-number' | undefined => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : 'not-a-number'
  if (typeof value !== 'string' || value.trim() === '') return undefined
  const parsed = Number(value.trim())
  return Number.isFinite(parsed) ? parsed : 'not-a-number'
}

const numberRefusal = (
  column: BoundedColumn,
  value: unknown
): Omit<ColumnBoundRefusal, 'field'> | undefined => {
  const read = numberOf(value)
  if (read === undefined) return undefined
  if (read === 'not-a-number') return { key: 'form.invalidNumberNamed', values: {} }
  if (WHOLE_NUMBER_FIELD_TYPES.has(column.type) && !Number.isInteger(read)) {
    return { key: 'form.wholeNumberNamed', values: {} }
  }
  if (column.min !== undefined && read < column.min) {
    return { key: 'form.belowMinNamed', values: { min: column.min } }
  }
  if (column.max !== undefined && read > column.max) {
    return { key: 'form.aboveMaxNamed', values: { max: column.max } }
  }
  return undefined
}

const choiceRefusal = (
  column: BoundedColumn,
  value: unknown
): Omit<ColumnBoundRefusal, 'field'> | undefined => {
  if (typeof value !== 'string' || value === '' || column.options === undefined) return undefined
  const offered = column.options.some((option) => optionValue(option) === value)
  return offered ? undefined : { key: 'form.optionNotOfferedNamed', values: {} }
}

const linkRefusal = (
  column: BoundedColumn,
  value: unknown
): Omit<ColumnBoundRefusal, 'field'> | undefined => {
  const overflow = findRelationshipLinkOverflows([column], { [column.name]: value })[0]
  return overflow === undefined
    ? undefined
    : { key: 'form.aboveMaxNamed', values: { max: overflow.maxLinked } }
}

const refusalOf = (
  column: BoundedColumn,
  value: unknown
): Omit<ColumnBoundRefusal, 'field'> | undefined => {
  if (BOUNDED_NUMBER_TYPES.has(column.type) || WHOLE_NUMBER_FIELD_TYPES.has(column.type)) {
    return numberRefusal(column, value)
  }
  if (column.type === 'single-select') return choiceRefusal(column, value)
  if (column.type === 'relationship') return linkRefusal(column, value)
  return undefined
}

/**
 * The first of `columns`, in their order, whose posted value in `values` its
 * bounds refuse; `undefined` when every value is within them. A column absent
 * from `values`, or holding nothing, is not judged.
 */
export const findColumnBoundRefusal = (
  columns: readonly BoundedColumn[],
  values: Readonly<Record<string, unknown>>
): ColumnBoundRefusal | undefined =>
  columns
    .filter((column) => Object.hasOwn(values, column.name))
    .map((column) => {
      const refusal = refusalOf(column, values[column.name])
      return refusal === undefined ? undefined : { field: column.name, ...refusal }
    })
    .find((refusal) => refusal !== undefined)
