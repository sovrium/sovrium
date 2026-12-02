/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { fieldLiteralOf } from '@/domain/models/app/tables/checkbox-literal-service'
import { withListMembershipConditions } from '@/domain/models/app/tables/user-list-field-service'
import type { ViewFilterCondition, ViewFilterNode } from '@/domain/models/app/tables/views/filters'

/** The fields a filter tree reads, by name and type — enough to read its literals. */
export type FilterTreeFields = readonly {
  readonly name: string
  readonly type?: string
  readonly allowMultiple?: unknown
}[]

/**
 * The one walker over a filter tree — a single condition or an `and` / `or`
 * group nested as deep as needed — shared by every path that compiles one into
 * a SQL boolean expression (a table view, and the `filters` of a `rollup`,
 * `count` or `lookup` field). Each path brings its own condition compiler;
 * only the walk is shared.
 *
 * A node is a GROUP if and only if it has `and` or `or`. Everything else is a
 * condition, with or without a `value`: `isEmpty` and `isNotEmpty` carry none,
 * and a walker that recognised a condition by its `value` silently dropped
 * them (a view filtered by `isEmpty` alone showed every row).
 *
 * A group joins its children with ` AND ` / ` OR `. Empty children drop out
 * rather than leaving a dangling joiner; a group of one is that one child; a
 * tree with no condition at all compiles to `undefined`, which the caller
 * leaves out of its WHERE.
 *
 * PARENTHESES ARE THE POINT, not cosmetics: `a AND (b OR c)` and `a AND b OR
 * c` select different rows, because SQL binds AND tighter than OR. So a group
 * nested inside a group is always parenthesised. Two layouts exist, chosen by
 * `wrapGroups`:
 *
 * - default — the TOP-LEVEL group stays bare (`a AND (b OR c)`). One outer
 *   group cannot change precedence, and leaving it bare keeps the SQL of every
 *   view that already filtered correctly byte-identical.
 * - `wrapGroups: true` — every child is parenthesised and every group,
 *   including the top one, is wrapped (`((a) AND (b))`), for a fragment that
 *   is spliced next to other predicates.
 *
 * A condition compiler must return a self-contained expression; the operators
 * that expand to an `OR` (`isEmpty`) already parenthesise themselves. It may
 * return `undefined` for a condition that restricts nothing, which drops out
 * like an empty group.
 *
 * Given the `fields` the tree reads, each condition's literal is read through
 * the type of the field it names before it is compiled (`fieldLiteralOf`, the
 * one coercion every filter shares): a checkbox compared with `1`, `'true'` or
 * `'f'` compiles as the boolean it names, on both engines, where the bare
 * literal was a type error on PostgreSQL and matched nothing on SQLite. And
 * `contains` on a `user` field holding several people reaches the leaf compiler
 * as list membership (`withListMembershipConditions`, the rewrite every other
 * read applies), never as a text match over the stored list.
 */
export const compileFilterTree = (
  node: ViewFilterNode,
  compileLeaf: (condition: ViewFilterCondition) => string | undefined,
  options?: { readonly wrapGroups?: boolean; readonly fields?: FilterTreeFields }
): string | undefined => {
  const wrapGroups = options?.wrapGroups ?? false
  const fields = options?.fields

  const compileNode = (current: ViewFilterNode, nested: boolean): string | undefined => {
    if (!('and' in current) && !('or' in current)) {
      return compileLeaf(conditionWithFieldLiteral(current, fields))
    }

    const [children, joiner] = 'and' in current ? [current.and, ' AND '] : [current.or, ' OR ']
    const parts = children
      .map((child) => compileNode(child, true))
      .filter((part): part is string => part !== undefined && part !== '')

    if (parts.length <= 1) return parts[0]
    if (wrapGroups) return `(${parts.map((part) => `(${part})`).join(joiner)})`

    const body = parts.join(joiner)
    return nested ? `(${body})` : body
  }

  return compileNode(
    fields === undefined ? node : withListMembershipConditions(node, fields),
    false
  )
}

/** An instant written in ISO 8601: its first ten characters are the day it is written for. */
const INSTANT = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/

/** One literal read as its day when it is an instant. */
const asDay = (literal: unknown): unknown =>
  typeof literal === 'string' && INSTANT.test(literal) ? literal.slice(0, 10) : literal

/**
 * A literal compared with a `date` field, read as its day when it is an
 * instant: PostgreSQL reads it so when it casts the literal to a date, and
 * SQLite, which compares the stored day as text, then agrees.
 */
const dayLiteralOf = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(asDay) : asDay(value)

/** A condition whose literal is read through the type of the field it names. */
const conditionWithFieldLiteral = (
  condition: ViewFilterCondition,
  fields: FilterTreeFields | undefined
): ViewFilterCondition => {
  if (fields === undefined || condition.value === undefined) return condition
  const type = fields.find((field) => field.name === condition.field)?.type
  const value =
    type === 'date' ? dayLiteralOf(condition.value) : fieldLiteralOf(type, condition.value)
  return value === condition.value ? condition : { ...condition, value }
}

/**
 * The operators that compare against nothing: a condition using one is whole
 * without a `value`. Every other operator needs one, and a condition that
 * names it with no `value` has nothing to compare.
 */
const VALUELESS_OPERATORS: ReadonlySet<string> = new Set([
  'isNull',
  'isNotNull',
  'isEmpty',
  'isNotEmpty',
  'isTrue',
  'isFalse',
])

/** Whether a condition is complete: its operator takes no value, or it carries one. */
export const isCompleteCondition = (condition: {
  readonly operator: string
  readonly value?: unknown
}): boolean => VALUELESS_OPERATORS.has(condition.operator) || condition.value !== undefined
