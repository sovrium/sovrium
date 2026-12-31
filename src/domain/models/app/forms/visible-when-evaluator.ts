/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Pure server-side evaluator for the `VisibleWhenCondition` shape.
 *
 * Used by:
 *   - `application/use-cases/forms/submit-form.ts` to drop hidden-field
 *     values from the submitted payload and to flip
 *     `requiredWhen` rules into hard required-field rejections.
 *   - `application/use-cases/forms/submit-form.ts` to skip required-field
 *     enforcement on conditionally-hidden fields.
 *
 * One browser-side mirror exists, and a change here must reach it:
 * `presentation/render/forms/form-runtime-conditions.ts`, a hand-written ES5
 * port inside the hosted form's inline runtime, covering the full catalog
 * below; its parity with this module is pinned operator by operator in
 * `form-runtime-conditions.test.ts`. The crud-form island evaluates no
 * condition itself: it draws the verdict the server resolved for each field.
 *
 * Operator catalog (`docs/user-stories/as-developer/forms/conditional-logic.md`):
 *   - `eq` / `neq`           — strict equality
 *   - `contains`             — substring (string) or membership (array)
 *   - `empty` / `notEmpty`   — absent (`null`/`undefined`/`""`/`[]`)
 *   - `gt` / `gte` / `lt` / `lte` — numeric or date comparison; a time
 *     question (named under {@link CLOCK_FIELDS_KEY}) as a time of day
 *   - `in` / `notIn`         — value matches one of an array
 */

import type { VisibleWhen, VisibleWhenCondition } from './visible-when'

/**
 * Loose value type for evaluation. `undefined` and `null` mark the field as
 * absent; everything else is compared per-operator. Arrays are tolerated for
 * `contains` (membership) and `empty`/`notEmpty` (length-based).
 */
export type FieldValue =
  string | number | boolean | null | undefined | ReadonlyArray<string | number | boolean>

const isAbsent = (value: FieldValue): boolean => {
  if (value === undefined || value === null) return true
  if (typeof value === 'string' && value === '') return true
  if (Array.isArray(value) && value.length === 0) return true
  return false
}

/**
 * The key under which a condition value map lists the form's time questions
 * (standalone, or bound to a `time` column): a `$` name no field can take.
 */
export const CLOCK_FIELDS_KEY = '$clocks'

/**
 * The values a condition reads: the answers by identifier, and the form's time
 * questions under {@link CLOCK_FIELDS_KEY}. The list is required, so a value
 * map built without asking which questions are time questions does not compile
 * (an ordered condition on a time question would otherwise read false).
 */
export type ConditionValues = Readonly<Record<string, FieldValue>> & {
  readonly [CLOCK_FIELDS_KEY]: ReadonlyArray<string>
}

/** The answers as a condition reads them, with the form's time questions (`clocks`). */
export const conditionValuesOf = (
  answers: Readonly<Record<string, FieldValue>>,
  clocks: ReadonlyArray<string>
): ConditionValues => ({ ...answers, [CLOCK_FIELDS_KEY]: clocks })

/** Whether the rule's field is a time question, as the value map lists them. */
const isClockField = (values: ConditionValues, field: string): boolean => {
  const clocks = values[CLOCK_FIELDS_KEY]
  return Array.isArray(clocks) && clocks.includes(field)
}

/**
 * Coerce a value into a number for ordered comparison. Returns `undefined`
 * when the coercion fails so the caller can short-circuit to `false`. Date
 * strings (ISO-8601) parse via `Date.parse`; raw numbers pass through; raw
 * numeric strings (e.g. `"42"`) parse via `Number`; a time question's time of
 * day (`14:30`, `clock`) reads as the minutes since midnight, and a duration
 * is already its seconds. A text answer shaped `14:30` is no clock.
 */
const toComparableNumber = (value: FieldValue, clock = false): number | undefined => {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value !== '') {
    // A time question's time of day (`14:30`) compares as the minutes since midnight.
    const reading = clock ? /^(\d{2}):(\d{2})(?::\d{2})?$/.exec(value) : undefined
    if (reading) return Number(reading[1]) * 60 + Number(reading[2])
    const numeric = Number(value)
    if (Number.isFinite(numeric)) return numeric
    const dateNum = Date.parse(value)
    if (Number.isFinite(dateNum)) return dateNum
  }
  return undefined
}

const toScalarString = (value: FieldValue): string => {
  if (value === undefined || value === null) return ''
  if (Array.isArray(value)) return value.map((v) => String(v)).join(',')
  return String(value)
}

const evaluateContains = (fieldValue: FieldValue, expected: VisibleWhen['value']): boolean => {
  if (expected === undefined) return false
  if (Array.isArray(fieldValue)) {
    return fieldValue.some((entry) => String(entry) === String(expected))
  }
  if (typeof fieldValue === 'string') {
    return fieldValue.includes(String(expected))
  }
  return false
}

const evaluateMembership = (
  fieldValue: FieldValue,
  expected: VisibleWhen['value'],
  positive: boolean
): boolean => {
  if (!Array.isArray(expected)) return !positive
  const fieldString = toScalarString(fieldValue)
  const matched = expected.some((entry) => String(entry) === fieldString)
  return positive ? matched : !matched
}

const evaluateOrdered = (
  fieldValue: FieldValue,
  expected: VisibleWhen['value'],
  compare: (a: number, b: number) => boolean,
  clock: boolean
): boolean => {
  const left = toComparableNumber(fieldValue, clock)
  if (left === undefined) return false
  const right =
    Array.isArray(expected) || expected === undefined
      ? undefined
      : toComparableNumber(expected as FieldValue, clock)
  if (right === undefined) return false
  return compare(left, right)
}

/**
 * Per-operator dispatch table. Each entry receives the resolved field value
 * and the rule's `value` and returns the boolean evaluation result. The
 * dispatch shape keeps cyclomatic complexity inside `evaluateSimple` low
 * (the per-case `return` statements would otherwise push ESLint over its
 * complexity limit) without sacrificing the per-operator clarity of a
 * switch statement.
 */
type OperatorEvaluator = (
  fieldValue: FieldValue,
  expected: VisibleWhen['value'],
  clock: boolean
) => boolean

const SIMPLE_OPERATORS: Readonly<Record<string, OperatorEvaluator>> = {
  eq: (fieldValue, expected) =>
    toScalarString(fieldValue) === toScalarString(expected as FieldValue),
  neq: (fieldValue, expected) =>
    toScalarString(fieldValue) !== toScalarString(expected as FieldValue),
  contains: (fieldValue, expected) => evaluateContains(fieldValue, expected),
  empty: (fieldValue) => isAbsent(fieldValue),
  notEmpty: (fieldValue) => !isAbsent(fieldValue),
  gt: (fieldValue, expected, clock) =>
    evaluateOrdered(fieldValue, expected, (a, b) => a > b, clock),
  gte: (fieldValue, expected, clock) =>
    evaluateOrdered(fieldValue, expected, (a, b) => a >= b, clock),
  lt: (fieldValue, expected, clock) =>
    evaluateOrdered(fieldValue, expected, (a, b) => a < b, clock),
  lte: (fieldValue, expected, clock) =>
    evaluateOrdered(fieldValue, expected, (a, b) => a <= b, clock),
  in: (fieldValue, expected) => evaluateMembership(fieldValue, expected, true),
  notIn: (fieldValue, expected) => evaluateMembership(fieldValue, expected, false),
}

const evaluateSimple = (rule: VisibleWhen, values: ConditionValues): boolean => {
  const evaluator = SIMPLE_OPERATORS[rule.operator]
  if (evaluator === undefined) return false
  return evaluator(values[rule.field], rule.value, isClockField(values, rule.field))
}

/**
 * Evaluate a (possibly compound) `VisibleWhenCondition` against the
 * supplied field-value record. Returns `true` when the condition is
 * satisfied; `false` otherwise.
 *
 * `values` is a flat `name → value` map keyed by the submitter-facing
 * identifier (`column` for table-bound fields, `name` for standalone /
 * signature). The submit pipeline wires this directly off the resolved-
 * defaults body so `$query.X` references that already landed via
 * `defaultValue` naturally participate in the predicate.
 */
export const evaluateVisibleWhen = (
  condition: Readonly<VisibleWhenCondition>,
  values: ConditionValues
): boolean => {
  if ('or' in condition) return condition.or.some((c) => evaluateVisibleWhen(c, values))
  if ('and' in condition) return condition.and.every((c) => evaluateVisibleWhen(c, values))
  return evaluateSimple(condition, values)
}
