/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The evaluators of the shared condition vocabulary (`condition-operators.ts`):
 * a `cellStyle[].when`, a `visibleWhen`, a chart's `barColor` rule.
 *
 * Kept free of any `effect` import: the islands that match a record in the
 * browser import these, and whatever this module imports ships with them.
 */

import { isEmptyCell } from '@/domain/kernel/matching/empty-value'
import { fieldLiteralOf } from './checkbox-literal-service'
import type { FieldCondition } from './condition-operators'

/** The prefix of every write-only presence flag a condition can name (`_writeOnly.<field>`). */
export const PRESENCE_FLAG_PREFIX = '_writeOnly.'

/**
 * Apply one operator to a value.
 *
 * Comparison is string-based for the equality/membership/containment family
 * and numeric for the ordering family, so a `status` column holding `'3'`
 * satisfies both `eq: '3'` and `gt: 2`. An unknown operator matches nothing
 * rather than throwing — the schema already constrains the vocabulary, and a
 * value arriving from a rehydrated JSON blob must not crash a render.
 */
const matchesCondition = (operator: string, given: unknown, value: unknown): boolean => {
  // A boolean value is a checkbox read through its type: the literal it is
  // compared with is read the same way, so `eq: 1` matches a ticked row.
  const expected = typeof value === 'boolean' ? fieldLiteralOf('checkbox', given) : given
  const strValue = String(value)
  const numValue = Number(value)
  const matchers: Readonly<Record<string, () => boolean>> = {
    isEmpty: () => expected === true && isEmptyCell(value),
    isNotEmpty: () => expected === true && !isEmptyCell(value),
    eq: () => strValue === String(expected),
    neq: () => strValue !== String(expected),
    in: () => Array.isArray(expected) && expected.some((entry) => String(entry) === strValue),
    notIn: () => Array.isArray(expected) && !expected.some((entry) => String(entry) === strValue),
    contains: () => strValue.includes(String(expected)),
    gt: () => !Number.isNaN(numValue) && numValue > Number(expected),
    lt: () => !Number.isNaN(numValue) && numValue < Number(expected),
    gte: () => !Number.isNaN(numValue) && numValue >= Number(expected),
    lte: () => !Number.isNaN(numValue) && numValue <= Number(expected),
  }
  return matchers[operator]?.() ?? false
}

/**
 * Evaluate a condition-operators object against a single value. Every supplied
 * operator must match (logical AND); `undefined` operators are skipped, so an
 * empty object matches everything.
 */
export const matchesConditionOperators = (
  operators: Readonly<Record<string, unknown>>,
  value: unknown
): boolean => {
  return Object.entries(operators)
    .filter(([, expected]) => expected !== undefined)
    .every(([operator, expected]) => matchesCondition(operator, expected, value))
}

/**
 * Evaluate a field condition (`FieldConditionSchema`) against one record.
 *
 * An absent predicate means "always visible" — the backward-compatible default
 * every consumer relies on, so callers can pass `undefined` straight through
 * rather than branching at each site.
 *
 * A condition on a presence flag (`_writeOnly.<field>`) reads the flag the
 * reader was given for this record, and fails under every operator when she
 * holds none: a gate must never claim a secret is missing, or set, to a reader
 * who was not told.
 */
export const satisfiesFieldCondition = (
  condition: Readonly<FieldCondition> | undefined,
  record: Readonly<Record<string, unknown>>
): boolean => {
  if (!condition) return true
  const { field, ...operators } = condition
  const presence = field.startsWith(PRESENCE_FLAG_PREFIX)
  // A presence flag is the key itself when a caller already read the path,
  // else the field's entry in the record's `_writeOnly` block; anything but a
  // boolean is no flag.
  const flags = record['_writeOnly'] as Readonly<Record<string, unknown>> | null | undefined
  const value = presence
    ? [record[field], flags?.[field.slice(PRESENCE_FLAG_PREFIX.length)]].find((v) => v === !!v)
    : record[field]
  return !(presence && value === undefined) && matchesConditionOperators(operators, value)
}

/**
 * Whether an action conditioned on `condition` is offered on `record`, the
 * record as its reader holds it: never when the condition names a field the
 * record does not carry (a field the reader may not read is absent from it,
 * and an absent field never decides an offer, whatever the operator, so
 * `isEmpty`, `neq` and `notIn` do not hold on it either), otherwise as
 * {@link satisfiesFieldCondition} judges it. A dotted name is held when its
 * first segment is; a presence flag is judged by its own rule.
 */
export const offeredOn = (
  condition: Readonly<FieldCondition> | undefined,
  record: Readonly<Record<string, unknown>>
): boolean => {
  if (!condition) return true
  const { field } = condition
  const held =
    field.startsWith(PRESENCE_FLAG_PREFIX) || Object.hasOwn(record, field.split('.')[0] ?? field)
  return held && satisfiesFieldCondition(condition, record)
}

/** A part of a card filled in the browser: what it is shown under, and the server's mark. */
export interface RecordPart {
  readonly visibility?: { readonly record?: FieldCondition | undefined } | undefined
  /**
   * Set by the server alone (`carried-part-marks.ts`): the conditions of the
   * part on a field that a role its reader has on a record opens to her there.
   * Her other records do not carry the field.
   */
  readonly _onlyWhereCarried?: readonly FieldCondition[] | undefined
}

/**
 * Whether a part of a card is drawn on `record`: its `visibility.record` is met,
 * and each condition the server marked is met by a field the record carries.
 */
export const isPartDrawnOn = (
  part: RecordPart,
  record: Readonly<Record<string, unknown>>
): boolean =>
  satisfiesFieldCondition(part.visibility?.record, record) &&
  (part._onlyWhereCarried ?? []).every((condition) => offeredOn(condition, record))
