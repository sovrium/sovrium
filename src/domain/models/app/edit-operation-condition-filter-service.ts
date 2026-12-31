/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A resolved condition as the comparisons a filter makes, the one writing of
 * it: a page's or a figure's `dataSource` filter, and the conditions of an
 * automation, are the same comparisons under each one's operator names, so
 * what a page shows is what an automation acts on.
 *
 * A day is exact at its edges. On a detail with an hour it runs from its first
 * instant to the next day's, which is where the engine places a day token, in
 * the app's time zone. A run of days holds its first and its last. Pure.
 */

import { isPerson, readingOf } from './edit-operation-detail-value-service'
import type { FieldPart } from './edit-operation-app-parts-service'
import type { SaidDays } from './edit-operation-day-words-service'
import type { ConditionTest } from '@/domain/models/api/config'

/** One condition, its detail found and its value read. */
export interface ResolvedCondition {
  readonly field: FieldPart
  readonly is: ConditionTest
  /** `undefined` for `empty` and `filled`; the words of its days, or "me" for a person. */
  readonly value: string | number | boolean | undefined
  /** The days the value names, for a detail that holds a date. */
  readonly days?: SaidDays
}

/** One comparison, its operator spelled as a page's filter spells it. */
export interface Comparison {
  readonly operator: 'eq' | 'neq' | 'lt' | 'lte' | 'gt' | 'gte' | 'isEmpty' | 'isNotEmpty'
  readonly value?: string | number | boolean
}

const OPERATORS: Readonly<Record<ConditionTest, Comparison['operator']>> = {
  'equal-to': 'eq',
  'not-equal-to': 'neq',
  before: 'lt',
  after: 'gt',
  'at-least': 'gte',
  'at-most': 'lte',
  empty: 'isEmpty',
  filled: 'isNotEmpty',
}

/** Whether `days` is one day of a detail holding days: a plain comparison says it. */
export const isPlainDay = ({ field, days }: Pick<ResolvedCondition, 'field' | 'days'>): boolean =>
  days?.isOne === true && readingOf(field) === 'date'

/** A test against days, at their edges. */
const dayComparisons = (
  condition: ResolvedCondition,
  { first, next }: SaidDays
): readonly Comparison[] => {
  const { is } = condition
  if (is === 'before') return [{ operator: 'lt', value: first }]
  if (is === 'at-least') return [{ operator: 'gte', value: first }]
  if (is === 'at-most') return [{ operator: 'lt', value: next }]
  if (isPlainDay(condition)) return [{ operator: OPERATORS[is], value: first }]
  if (is === 'after') return [{ operator: 'gte', value: next }]
  return [
    { operator: 'gte', value: first },
    { operator: 'lt', value: next },
  ]
}

/** The comparisons `condition` makes, all of which must hold. */
export const comparisonsOf = (condition: ResolvedCondition): readonly Comparison[] => {
  const { is, value, days } = condition
  if (value === undefined) return [{ operator: OPERATORS[is] }]
  return days === undefined ? [{ operator: OPERATORS[is], value }] : dayComparisons(condition, days)
}

/** One condition of a page's `dataSource` filter. */
type PageFilter = Readonly<Record<string, unknown>>

/** The conditions as a page's `dataSource` filter, "me" being the person who reads it. */
export const pageFilterOf = (conditions: readonly ResolvedCondition[]): readonly PageFilter[] =>
  conditions.flatMap((condition) =>
    comparisonsOf(condition).map(({ operator, value }) => ({
      field: condition.field.name,
      operator,
      ...(value === undefined
        ? {}
        : { value: isPerson(condition.field) ? '$currentUser.id' : value }),
    }))
  )
