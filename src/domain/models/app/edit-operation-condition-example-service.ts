/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an answer shows when an `if` was sent in a shape no operation takes: the
 * condition sent, put in the shape one takes, so it can be copied; how a value
 * is said when the one sent cannot be read; and how a condition is written when
 * the one sent names no detail. Never a condition nobody asked for. Pure.
 */

import {
  isChoiceKind,
  kindOfType,
  optionValuesOf,
  resolveField,
  type EntityPart,
  type FieldPart,
} from './edit-operation-app-parts-service'
import {
  detailsSaid,
  testAndValueOf,
  testBesideValue,
  type ConditionCall,
  type DetailSaid,
} from './edit-operation-condition-text-service'
import { daysSaid } from './edit-operation-day-words-service'
import { choicesGiven, isPerson, valueSaid, waysToSay } from './edit-operation-detail-value-service'
import { listWords } from './edit-operation-plan-service'
import type { ConditionTest } from '@/domain/models/api/config'

/** One condition a model copies into "if", as plain values. */
type ConditionExample = {
  readonly detail: string
  readonly is: ConditionTest
  readonly value?: string
}

/** "Status offers Sent and Paid, and no other choice". */
export const choicesOffered = (field: FieldPart): string =>
  `${field.display} offers ${listWords(choicesGiven(field).slice(0, 8))}, and no other choice`

/** The two tests a comparison with how long ago may mean, and what each finds. */
const EITHER_WAY = {
  strict: '"before" is longer ago than that day, "after" is more recent',
  inclusive: '"at-most" is that day or longer ago, "at-least" is that day or more recent',
} as const

/**
 * The refusal of a comparison with two readings: which test is longer ago and
 * which is more recent for a day said by how long ago it was, or how a run of
 * days is tested. It holds no call to copy: a model sends an example back as it
 * is, which would settle the question for the person.
 */
export const twoReadingsWords = ({
  is,
  value = '',
  unsure = '',
}: Pick<ConditionCall, 'is' | 'value' | 'unsure'>): string => {
  const said = `${JSON.stringify(unsure)} can mean two things`
  const asked = JSON.stringify(value)
  if (daysSaid(value)?.isOne === false)
    return `${said}. For a day within that time send "equal-to" with ${asked}; for longer ago send "before", for more recent "after", with one day, such as "30 days ago". Nothing was changed.`
  const words = is === 'before' || is === 'after' ? EITHER_WAY.strict : EITHER_WAY.inclusive
  return `${said}: ${words}. Send the one asked for as "is", with ${asked} as its value. Nothing was changed.`
}

/** A test and its value sent as a group of one: `{"greater-than": 1000}`. */
const testInGroup = (field: FieldPart, sent: unknown): DetailSaid['read'] => {
  const entries = typeof sent === 'object' && sent !== null ? Object.entries(sent) : []
  const [only] = entries
  if (entries.length !== 1 || only === undefined) return undefined
  return testBesideValue(field, only[0], String(only[1]))
}

/** What a group says of one detail: a value, a value opening with a test, or a test and its value. */
const readInGroup = (field: FieldPart, sent: unknown): DetailSaid['read'] =>
  ['string', 'number', 'boolean'].includes(typeof sent)
    ? (testAndValueOf(field, String(sent)) ?? { is: 'equal-to', value: String(sent) })
    : testInGroup(field, sent)

/** The details of `entity` an `if` names, as a sentence or as a group keyed by them. */
const detailsNamed = (entity: EntityPart, sent: unknown): readonly DetailSaid[] => {
  if (typeof sent === 'string') return detailsSaid(entity, sent)
  if (typeof sent !== 'object' || sent === null || Array.isArray(sent)) return []
  return Object.entries(sent).flatMap(([said, value]) => {
    const field = resolveField(entity, said)
    return field === undefined ? [] : [{ field, read: readInGroup(field, value) }]
  })
}

/** The refusal of an `if` one of whose tests has two readings; `undefined` when none has. */
export const twoReadingsIn = (entity: EntityPart, sent: unknown): string | undefined => {
  const unsure = detailsNamed(entity, sent).find(({ read }) => read?.unsure !== undefined)?.read
  return unsure === undefined ? undefined : twoReadingsWords(unsure)
}

/** What was said of a detail as a condition to copy, when its value can be read. */
const asExample = ({ field, read }: DetailSaid): ConditionExample | undefined => {
  if (read === undefined) return undefined
  const { is, value } = read
  if (value === undefined) return { detail: field.display, is }
  return valueSaid(field, value) === undefined ? undefined : { detail: field.display, is, value }
}

/** How a value of `field` is said, its choices when it offers some. */
const waysOf = (field: FieldPart): string =>
  choicesGiven(field).length > 0 ? choicesOffered(field) : waysToSay(field)

/** A person detail being "me", for a rule, which keeps people to their own records. */
const ownRecords = (entity: EntityPart): readonly ConditionExample[] => {
  const person = entity.fields.find(isPerson)
  return person === undefined ? [] : [{ detail: person.display, is: 'equal-to', value: 'me' }]
}

/**
 * How one condition is written, for an `if` that names no detail: its shape on
 * a detail of `entity`, the value left open, so no condition of our own can be
 * copied into the app.
 */
const shapeWords = (entity: EntityPart): string => {
  const names = entity.fields.slice(0, 8).map((field) => field.display)
  return `"if" takes a list of conditions, all of which must hold, each written as in "if":[{"detail":${JSON.stringify(names[0] ?? 'Name')},"is":"equal-to","value":…}]: a detail (${names.join(', ')}), a test such as "equal-to", "before" or "filled", and the value asked. Nothing was changed.`
}

/** The condition asked on a choice, with the first choice it has in place of one it lacks. */
const withItsChoice = ({ field, read }: DetailSaid): string => {
  const [first] = isChoiceKind(kindOfType(field.type)) ? optionValuesOf(field) : []
  return first === undefined
    ? ''
    : `, as in "if":${JSON.stringify([{ detail: field.display, is: read?.is ?? 'equal-to', value: first }])}`
}

/**
 * The refusal of an `if` sent as something other than a list. One whose test
 * has two readings is answered with both ({@link twoReadingsWords}). One naming
 * details of `entity` is shown in the shape asked for, its own details, tests
 * and values kept; when one of its values cannot be read, how such a value is
 * said, and that one condition with a choice it has when it offers some. One
 * naming none is shown how a condition is written, and none of its own: a model
 * copies what it is shown. A rule (`personFirst`) is shown a person being "me".
 */
export const conditionListHelp = (
  entity: EntityPart,
  sent: unknown,
  personFirst: boolean
): string => {
  const twoReadings = twoReadingsIn(entity, sent)
  if (twoReadings !== undefined) return twoReadings
  const named = detailsNamed(entity, sent)
  const unread = named.find((each) => asExample(each) === undefined)
  if (unread !== undefined)
    return `${waysOf(unread.field)}${withItsChoice(unread)}. Nothing was changed.`
  const kept = named.flatMap((each) => asExample(each) ?? [])
  const shown = kept.length > 0 ? kept : personFirst ? ownRecords(entity) : []
  return shown.length === 0
    ? shapeWords(entity)
    : `"if" takes a list of conditions, all of which must hold, as in "if":${JSON.stringify(shown)}. Nothing was changed.`
}
