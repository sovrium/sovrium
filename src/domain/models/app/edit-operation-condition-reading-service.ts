/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An `if` read as the list of conditions every operation takes, whichever of
 * them it was sent to: one condition alone, a detail and its value, or a
 * sentence whose every part names a detail, a test and a value. A test with two
 * readings is never settled here: the call is refused, saying which is which.
 * Pure.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  kindOfType,
  resolveField,
  type EntityPart,
  type FieldPart,
} from './edit-operation-app-parts-service'
import { twoReadingsIn, twoReadingsWords } from './edit-operation-condition-example-service'
import {
  conditionSentence,
  conditionsOfText,
  testAndValueOf,
  testBesideValue,
  type ConditionCall,
  type TestRead,
} from './edit-operation-condition-text-service'
import { testSaid } from './edit-operation-test-words-service'

/** What an `if` is read as: its conditions, what was assumed to read them so, or why it is refused. */
export interface ConditionsRead {
  /** The conditions as read; the `if` as sent when it is refused. */
  readonly conditions: unknown
  readonly assumed?: string
  readonly refused?: string
}

/** One condition as it is read, or as it was sent, with the test that has two readings. */
interface ConditionRead {
  readonly condition: unknown
  readonly unsure?: ConditionCall
}

/** The one person detail of `entity`. */
const onlyPersonDetail = (entity: EntityPart): FieldPart | undefined => {
  const people = entity.fields.filter((field) => kindOfType(field.type) === 'person')
  return people.length === 1 ? people[0] : undefined
}

/** A condition read whole, kept apart when its test has two readings. */
const readAs = (call: ConditionCall): ConditionRead =>
  call.unsure === undefined ? { condition: call } : { condition: call, unsure: call }

/**
 * A group of one key read as a condition: a detail and its value, a value
 * opening with a test ("before today") read as that test and the rest, or "me"
 * kept to the one person detail.
 */
const conditionOfGroup = (
  entity: EntityPart,
  group: Readonly<Record<string, unknown>>
): ConditionRead | undefined => {
  const entries = Object.entries(group)
  const [only] = entries
  if (entries.length !== 1 || only === undefined) return undefined
  const [key, value] = only
  if (typeof value !== 'string' && typeof value !== 'number') return undefined
  const field = resolveField(entity, key)
  if (field !== undefined)
    return readAs({
      detail: field.display,
      ...(testAndValueOf(field, String(value)) ?? { is: 'equal-to', value: String(value) }),
    })
  const person = onlyPersonDetail(entity)
  return person !== undefined && typeof value === 'string' && value.trim().toLowerCase() === 'me'
    ? { condition: { detail: person.display, is: 'equal-to', value: 'me' } }
    : undefined
}

/**
 * What a condition's `is` says of its detail, with the value beside it, or with
 * the one `is` itself holds ("more than 30 days ago") when none was sent.
 */
const testOf = (field: FieldPart | undefined, is: string, value: unknown): TestRead | undefined => {
  const test = testSaid(is)
  if (test === undefined) return undefined
  if (field === undefined) return { is: test }
  return typeof value === 'string'
    ? testBesideValue(field, is, value)
    : (testAndValueOf(field, is.replace(/[-_]+/g, ' ')) ?? { is: test })
}

/** A condition with its test in the operation's own word: "greater-than" is "after". */
const withOwnTest = (entity: EntityPart, condition: unknown): ConditionRead => {
  if (!isRecord(condition)) return { condition }
  const { detail, is, value } = condition
  if (typeof is !== 'string') return { condition }
  const field = typeof detail === 'string' ? resolveField(entity, detail) : undefined
  const read = testOf(field, is, value)
  if (read === undefined) return { condition }
  return field !== undefined && read.unsure !== undefined
    ? { condition, unsure: { detail: field.display, ...read } }
    : { condition: { ...condition, is: read.is } }
}

/** The conditions of `read`, said as they are read when `said`, or why the first unsure one is refused. */
const answerOf = (
  entity: EntityPart,
  sent: unknown,
  read: readonly ConditionRead[],
  said: boolean
): ConditionsRead => {
  const unsure = read.find((each) => each.unsure !== undefined)?.unsure
  if (unsure !== undefined) return { conditions: sent, refused: twoReadingsWords(unsure) }
  const conditions = read.map(({ condition }) => condition)
  return said
    ? {
        conditions,
        assumed: `Read the condition as ${conditions
          .filter(isRecord)
          .map((each) => conditionSentence(entity, each))
          .join(' and ')}.`,
      }
    : { conditions }
}

/**
 * An `if` sent as one condition, as a detail and its value (`{"Owner": "me"}`),
 * or as text whose every part names a detail, a test and a value
 * (`Status != Done and Due on < today`), read as the list of those; a list as
 * itself, each test in the operations' own words. `undefined` when nothing
 * reads it.
 */
const conditionsOf = (entity: EntityPart, sent: unknown): ConditionsRead | undefined => {
  if (typeof sent === 'string') {
    const read = conditionsOfText(entity, sent)
    return read === undefined ? undefined : answerOf(entity, sent, read.map(readAs), true)
  }
  if (Array.isArray(sent))
    return answerOf(
      entity,
      sent,
      sent.map((each) => withOwnTest(entity, each)),
      false
    )
  if (!isRecord(sent)) return undefined
  const one = 'detail' in sent ? withOwnTest(entity, sent) : conditionOfGroup(entity, sent)
  return one === undefined ? undefined : answerOf(entity, sent, [one], true)
}

/**
 * What an `if` is read as ({@link conditionsOf}), refused when one of its tests
 * has two readings, even where the rest of it cannot be read. `undefined` when
 * nothing reads it, for the refusal to answer.
 */
export const conditionsReadIn = (entity: EntityPart, sent: unknown): ConditionsRead | undefined => {
  const read = conditionsOf(entity, sent)
  const refused = read === undefined ? twoReadingsIn(entity, sent) : undefined
  return refused === undefined ? read : { conditions: sent, refused }
}
