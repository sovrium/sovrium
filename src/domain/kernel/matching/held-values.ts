/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What comparing a field that holds SEVERAL values means: a multi-select, a
 * `user` field with `allowMultiple`, a many-to-many link.
 *
 * | Operator | holds nothing | holds something |
 * |---|---|---|
 * | `equals`, `eq`, `in` | not kept | kept when it holds ONE of the compared values |
 * | `notEquals`, `neq`, `notIn` | not kept | kept when it holds NONE of them |
 *
 * A list given to an equality reads as any of, or none of, its entries. The one
 * statement of the rule: the SQL conditions, the row rules judged on one record
 * and the `enter` event of a record trigger all read the comparison here, so a
 * list and a single record never disagree.
 */

import { parseSentJson } from '../format/sent-json-text'

/** Whether an operator keeps a field holding ANY of the compared values, or NONE of them. */
export type HeldComparison = 'any' | 'none'

const COMPARISONS: ReadonlyMap<string, HeldComparison> = new Map([
  ['equals', 'any'],
  ['eq', 'any'],
  ['in', 'any'],
  ['notEquals', 'none'],
  ['neq', 'none'],
  ['notIn', 'none'],
])

/**
 * The operator a condition is rewritten into when a field passes it by holding
 * one of the condition's values: `equals` and `in` on a list column, and
 * `contains` on a list of people, never the text match `contains` means on a
 * text column. Its value is one member, or a list of them. Internal: the
 * records API vocabulary does not accept it from a caller.
 */
export const LIST_MEMBER_OPERATOR = 'holdsListMember'

/**
 * Its opposite, for `notEquals` and `notIn`: the field holds something, and
 * none of the values. A field holding nothing passes neither.
 */
export const LIST_NON_MEMBER_OPERATOR = 'holdsNoListMember'

/** The comparison `operator` makes on several values, or `undefined` for an operator that makes none. */
export const heldComparisonOf = (operator: unknown): HeldComparison | undefined =>
  typeof operator === 'string' ? COMPARISONS.get(operator) : undefined

const isScalar = (value: unknown): value is string | number | boolean | bigint =>
  typeof value === 'string' ||
  typeof value === 'number' ||
  typeof value === 'boolean' ||
  typeof value === 'bigint'

const isMissing = (value: unknown): value is null | undefined =>
  value === null || value === undefined

/**
 * The values a condition compares with, as text: one value, or each entry of a
 * list less its missing ones. `undefined` for a value nothing can be compared
 * with (`null`, an object, a list holding one).
 */
export const comparedValuesOf = (value: unknown): readonly string[] | undefined => {
  const entries = Array.isArray(value)
    ? (value as readonly unknown[]).filter((entry) => !isMissing(entry))
    : [value]
  return entries.every(isScalar) ? entries.map(String) : undefined
}

/**
 * The values a field holds, as text: a list as PostgreSQL hands it back, the
 * JSON text SQLite stores it as, or a lone value. A field never set, emptied or
 * holding an empty list holds none.
 */
export const heldValuesOf = (stored: unknown): readonly string[] => {
  if (Array.isArray(stored)) return stored.filter(isScalar).map(String)
  if (typeof stored !== 'string') return isScalar(stored) ? [String(stored)] : []
  const text = stored.trim()
  if (text === '') return []
  const parsed = text.startsWith('[') ? parseSentJson(text) : undefined
  return Array.isArray(parsed) ? parsed.filter(isScalar).map(String) : [stored]
}

/** An entry of a list that is no value a comparison can read (an object). */
const isUnreadable = (entry: unknown): boolean => !isMissing(entry) && !isScalar(entry)

/**
 * Whether a field holding `stored` is kept when compared with `values`. A list
 * with an entry that cannot be read is never said to hold none of them.
 */
export const heldValuesMatch = (
  stored: unknown,
  comparison: HeldComparison,
  values: readonly string[]
): boolean => {
  const held = heldValuesOf(stored)
  if (held.length === 0) return false
  const wanted = new Set(values)
  const holdsOne = held.some((value) => wanted.has(value))
  if (comparison === 'any') return holdsOne
  return !holdsOne && !(Array.isArray(stored) && stored.some(isUnreadable))
}

/** The in-memory reading of the two rewritten operators: `value` is one member, or a list of them. */
export const LIST_MEMBERSHIP_TESTS: Readonly<
  Record<string, (stored: unknown, value: unknown) => boolean>
> = {
  [LIST_MEMBER_OPERATOR]: (stored, value) =>
    heldValuesMatch(stored, 'any', comparedValuesOf(value) ?? []),
  [LIST_NON_MEMBER_OPERATOR]: (stored, value) => {
    const values = comparedValuesOf(value)
    return values !== undefined && heldValuesMatch(stored, 'none', values)
  },
}
