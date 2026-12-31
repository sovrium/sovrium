/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { betweenEnds, operatorsFor } from '@/presentation/design/filter-expression'
import type { FilterBarCondition, FilterBarField } from '@/presentation/design/filter-expression'

/**
 * The rows a reader builds her conditions in, as plain values: one row per
 * condition, each holding a field, an operator and a value, any of them still
 * missing while she builds it.
 */

/**
 * The most rows a bar holds: the most conditions a reader's kept state holds
 * (`VIEW_STATE_MAX_CONDITIONS`), spelled here so the island does not load the
 * wire contract's schema.
 */
export const MAX_ROWS = 20

/** One row as the reader is building it. */
export interface FilterRowDraft {
  readonly id: number
  readonly field?: string
  readonly operator?: string
  readonly value: string
}

/** A set of conditions and how they combine. */
export interface ConditionSet {
  readonly combinator: 'and' | 'or'
  readonly conditions: readonly FilterBarCondition[]
}

/** A row with a field, an operator and the value that operator needs: it applies. */
export const isCompleteRow = (
  row: FilterRowDraft
): row is FilterRowDraft & { readonly field: string; readonly operator: string } => {
  if (row.field === undefined || row.operator === undefined) return false
  if (row.operator !== 'between') return row.value !== ''
  const [from, to] = betweenEnds(row.value)
  return from !== '' && to !== ''
}

/** The conditions the rows apply: the complete ones, in row order. */
export const appliedOf = (rows: readonly FilterRowDraft[]): readonly FilterBarCondition[] =>
  rows
    .filter(isCompleteRow)
    .map((row) => ({ field: row.field, operator: row.operator, value: row.value }))

/** One row per condition, each given an id by `newId`. */
export const rowsOf = (
  conditions: readonly FilterBarCondition[],
  newId: () => number
): readonly FilterRowDraft[] => conditions.map((condition) => ({ id: newId(), ...condition }))

/** A set as one string: two sets are the same set when their strings are equal. */
export const setKey = (set: ConditionSet): string =>
  JSON.stringify({ combinator: set.combinator, conditions: set.conditions })

/** The operators a field offers: the server's list, else its kind's. */
export const operatorsOf = (field: FilterBarField | undefined): readonly string[] =>
  field?.operators ?? operatorsFor(field)

/**
 * `row` on another field: its first operator chosen, so a reader who names a
 * field and a value applies the commonest condition, and its value started
 * again; no field leaves the row empty.
 */
export const withField = (
  row: FilterRowDraft,
  field: FilterBarField | undefined
): FilterRowDraft =>
  field === undefined
    ? { id: row.id, value: '' }
    : { id: row.id, field: field.name, operator: operatorsOf(field)[0], value: '' }

/** The shape of value an operator holds: two ends, a relative window, or one value. */
export const valueShape = (operator: string | undefined): string =>
  operator === 'between' || operator === 'within' ? operator : 'one'

/** `row` with another operator; its value is kept while the value's shape is the same. */
export const withOperator = (row: FilterRowDraft, operator: string): FilterRowDraft => ({
  ...row,
  operator,
  value: valueShape(operator) === valueShape(row.operator) ? row.value : '',
})
