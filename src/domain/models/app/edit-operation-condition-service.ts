/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The conditions an operation selects records by, as the person says them:
 * `{ detail: "Status", is: "equal-to", value: "Sent" }`.
 *
 * Each detail is resolved against the kind of thing (a name it lacks is refused
 * with the nearest ones), each value read for what that detail holds or gives
 * (`edit-operation-detail-value-service.ts`), and a value that cannot be read
 * is refused in words, with how one is said: a condition that would find every
 * record or none in silence never reaches the app. Pure.
 */

import { nearestBusinessNames } from '@/domain/kernel/matching/business-name-match'
import { resolveField, type EntityPart, type FieldPart } from './edit-operation-app-parts-service'
import { choicesOffered, twoReadingsWords } from './edit-operation-condition-example-service'
import { isPlainDay, type ResolvedCondition } from './edit-operation-condition-filter-service'
import { testAndValueOf } from './edit-operation-condition-text-service'
import {
  choicesGiven,
  isOrdered,
  readingOf,
  valueSaid,
  waysToSay,
  type ReadValue,
} from './edit-operation-detail-value-service'
import { listWords, refuse, type EditPlan } from './edit-operation-plan-service'
import { testWords } from './edit-operation-test-words-service'
import type { Condition, ConditionTest } from '@/domain/models/api/config'

/** The refusal of a detail `entity` lacks, with the nearest details, else all of them. */
export const unknownDetail = (entity: EntityPart, said: string, where = ''): EditPlan => {
  const details = entity.fields.map((field) => field.display)
  const near = nearestBusinessNames(said, details)
  const hint =
    near.length > 0
      ? ` Did you mean ${near[0] ?? ''}?`
      : ` They have ${listWords(details.slice(0, 5))}.`
  return refuse(
    'unknown-name',
    `${entity.display} have no detail "${said}"${where}.${hint} Nothing was changed.`,
    near.length > 0 ? near : details
  )
}

const VALUELESS: ReadonlySet<ConditionTest> = new Set(['empty', 'filled'])

/** The tests that compare an order. */
const ORDER_TESTS: ReadonlySet<ConditionTest> = new Set(['before', 'after', 'at-least', 'at-most'])

/**
 * The refusal of a value a choice detail does not offer: a condition on it could
 * never hold, so a page of it would never show a record. Its choices, and the
 * condition asked with the first of them: never another condition, which a
 * model would copy.
 */
const notOffered = (field: FieldPart, options: readonly string[], is: ConditionTest): EditPlan =>
  refuse(
    'invalid-arguments',
    `${choicesOffered(field)}, so that condition could never hold. Use one of them, as in {"detail": "${field.display}", "is": "${is}", "value": "${options[0] ?? ''}"}. Nothing was changed.`,
    options
  )

/**
 * The refusal of a value `field` cannot be compared with: how one is said, and
 * the condition itself when the value sent opens with its own test ("before
 * today" is the test "before" and the value "today").
 */
const notReadable = (field: FieldPart, said: string): EditPlan => {
  const read = testAndValueOf(field, said)
  if (read?.unsure !== undefined) return refuse('invalid-arguments', twoReadingsWords(read))
  const shown =
    read?.value !== undefined && valueSaid(field, read.value) !== undefined
      ? `, as in ${JSON.stringify({ detail: field.display, ...read })}`
      : ''
  return refuse('invalid-arguments', `${waysToSay(field)}${shown}. Nothing was changed.`)
}

/** Why `is` does not apply to what was read, or `undefined` when it does. */
const testProblem = (
  field: FieldPart,
  is: ConditionTest,
  read: ReadValue
): EditPlan | undefined => {
  if (ORDER_TESTS.has(is) && !isOrdered(field))
    return refuse(
      'invalid-arguments',
      `${field.display} is neither a number nor a date, so nothing comes before or after it. Test it with "equal-to", "not-equal-to", "empty" or "filled". Nothing was changed.`
    )
  const { days } = read
  return is === 'not-equal-to' && days !== undefined && !isPlainDay({ field, days })
    ? refuse(
        'invalid-arguments',
        `"not-equal-to" cannot be tested on ${field.display} with ${days.words}. Use "before" or "after". Nothing was changed.`
      )
    : undefined
}

/**
 * A test and the value read for it. "Not yes" is "no" and "not no" is "yes":
 * a record nobody ever answered is neither, however it is asked.
 */
const withValue = (
  field: FieldPart,
  is: ConditionTest,
  { value, days }: ReadValue
): ResolvedCondition =>
  is === 'not-equal-to' && typeof value === 'boolean'
    ? { field, is: 'equal-to', value: !value }
    : { field, is, value, ...(days === undefined ? {} : { days }) }

/** One condition resolved, or why it cannot be. */
const resolveOne = (entity: EntityPart, condition: Condition): ResolvedCondition | EditPlan => {
  const { is, value } = condition
  const field = resolveField(entity, condition.detail)
  if (field === undefined) return unknownDetail(entity, condition.detail, ' to test')
  if (VALUELESS.has(is)) return { field, is, value: undefined }
  if (value === undefined)
    return refuse(
      'invalid-arguments',
      `A condition "${is}" needs a value: {"detail": "${field.display}", "is": "${is}", "value": "…"}. Nothing was changed.`
    )
  const read = valueSaid(field, value)
  if (read !== undefined) return testProblem(field, is, read) ?? withValue(field, is, read)
  const options = choicesGiven(field)
  return options.length > 0 ? notOffered(field, options, is) : notReadable(field, value)
}

const isPlan = (value: unknown): value is EditPlan =>
  typeof value === 'object' && value !== null && 'kind' in value && 'result' in value

/** Every condition resolved, or the first refusal. */
export const resolveConditions = (
  entity: EntityPart,
  conditions: readonly Condition[]
): readonly ResolvedCondition[] | EditPlan => {
  const resolved = conditions.map((condition) => resolveOne(entity, condition))
  return resolved.find(isPlan) ?? (resolved as readonly ResolvedCondition[])
}

/** A value as it is said back: "yes" and "no", and a run of days one is in ("in the next 7 days"). */
export const valueWords = ({ is, value, days }: ResolvedCondition): string => {
  if (typeof value === 'boolean') return value ? 'yes' : 'no'
  const isWithin = is === 'equal-to' && days?.isOne === false && days.words.startsWith('the ')
  return `${isWithin ? 'in ' : ''}${String(value)}`
}

/** "Status is Sent and Due on is before today". */
export const conditionWords = (conditions: readonly ResolvedCondition[]): string =>
  listWords(
    conditions.map((condition) =>
      [
        condition.field.display,
        testWords(condition.is, readingOf(condition.field) === 'number'),
        ...(condition.value === undefined ? [] : [valueWords(condition)]),
      ].join(' ')
    )
  )

/** "Invoices where Due on is before today": the records of `entity` an `if` keeps, or all of them. */
export const recordsShown = (entity: EntityPart, conditions: readonly Condition[] = []): string => {
  const resolved = resolveConditions(entity, conditions)
  return isPlan(resolved) || resolved.length === 0
    ? entity.display
    : `${entity.display} where ${conditionWords(resolved)}`
}
