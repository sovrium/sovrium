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
 * with the nearest ones), each value read for that detail: an option of a
 * choice in the app's own letter case, a number for a number or money detail,
 * and "today" for a date kept as the word, for each reader to write in its own
 * grammar (an automation's template, a page's relative date). Pure.
 */

import { nearestBusinessNames } from '@/domain/kernel/matching/business-name-match'
import {
  CONDITION_VALUE_WORDS,
  type Condition,
  type ConditionTest,
} from '@/domain/models/api/config'
import {
  kindOfType,
  optionValuesOf,
  resolveField,
  type EntityPart,
  type FieldPart,
} from './edit-operation-app-parts-service'
import { listWords, refuse, type EditPlan } from './edit-operation-plan-service'

/** A word a condition's value may be: a day or span relative to the read, or the reader. */
export type ConditionWord = (typeof CONDITION_VALUE_WORDS)[number]

/** One condition, its detail found and its value read. */
export interface ResolvedCondition {
  readonly field: FieldPart
  readonly is: ConditionTest
  /** `undefined` for `empty` and `filled`; a {@link ConditionWord} kept as the word. */
  readonly value: string | number | undefined
}

/** Whether a resolved value is one of the condition words rather than a value of the detail. */
export const isConditionWord = (value: unknown): value is ConditionWord =>
  typeof value === 'string' && (CONDITION_VALUE_WORDS as readonly string[]).includes(value)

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

const NUMERIC_KINDS: ReadonlySet<string> = new Set(['number', 'money', 'percent'])

/** The kinds whose value is one of the detail's own options. */
const CHOICE_KINDS: ReadonlySet<string> = new Set(['choice', 'choices', 'status'])

/** The condition words said in French, each the operation's own word. */
const FRENCH_CONDITION_WORDS: Readonly<Record<string, ConditionWord>> = {
  "aujourd'hui": 'today',
}

/** The value as `field` holds it: its option's own case, a number, or the word as said. */
const valueFor = (field: FieldPart, said: string): string | number => {
  const option = optionValuesOf(field).find(
    (candidate) => candidate.toLowerCase() === said.trim().toLowerCase()
  )
  if (option !== undefined) return option
  const word = said
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .replace(/\u2019/g, "'")
  if (isConditionWord(word)) return word
  if (Object.hasOwn(FRENCH_CONDITION_WORDS, word)) return FRENCH_CONDITION_WORDS[word] ?? word
  const numeric = NUMERIC_KINDS.has(kindOfType(field.type) ?? '') ? Number(said) : Number.NaN
  return Number.isFinite(numeric) ? numeric : said
}

/** Where a condition is read: whether the call keeps people to their own records. */
interface ConditionPlace {
  readonly entity: EntityPart
  readonly keepsOwn: boolean
}

/**
 * The refusal of a value a choice detail does not offer: a condition on it could
 * never hold, so a page of it would never show a record. Its choices, and a
 * condition built from the kind's own details, never from the value sent: the
 * date before today and the choice other than its last option when the kind
 * has both and the call does not keep people to their own records, else the
 * first choice.
 */
const notOffered = (
  field: FieldPart,
  options: readonly string[],
  is: ConditionTest,
  place: ConditionPlace
): EditPlan => {
  const pair = place.keepsOwn ? undefined : dayAndChoice(place.entity)
  const example =
    pair === undefined
      ? `{"detail": "${field.display}", "is": "${is}", "value": "${options[0] ?? ''}"}`
      : `"if":${JSON.stringify(pair)}`
  return refuse(
    'invalid-arguments',
    `${field.display} offers ${listWords(options.slice(0, 8))}, and no other choice, so that condition could never hold. Use one of them, as in ${example}. Nothing was changed.`,
    options
  )
}

const isDateKind = (field: FieldPart): boolean => {
  const kind = kindOfType(field.type)
  return kind === 'date' || kind === 'date-and-time'
}

/** A day as the app writes it (year, month and day, as `YYYY-MM-DD`), with a time or not. */
const WRITTEN_DAY =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/

/**
 * The refusal of a value a date detail cannot hold, neither a day nor a word
 * such as "today": the date's own condition, never the value sent.
 */
const notADay = (field: FieldPart): EditPlan =>
  refuse(
    'invalid-arguments',
    `${field.display} is a date: its value is a day (2026-01-31) or a word such as "today", and that one is neither. Use a test with one, as in {"detail": "${field.display}", "is": "before", "value": "today"}. Nothing was changed.`
  )

/** One condition resolved, or why it cannot be. */
const resolveOne = (place: ConditionPlace, condition: Condition): ResolvedCondition | EditPlan => {
  const { entity } = place
  const field = resolveField(entity, condition.detail)
  if (field === undefined) return unknownDetail(entity, condition.detail, ' to test')
  if (VALUELESS.has(condition.is)) return { field, is: condition.is, value: undefined }
  if (condition.value === undefined)
    return refuse(
      'invalid-arguments',
      `A condition "${condition.is}" needs a value: {"detail": "${field.display}", "is": "${condition.is}", "value": "…"}. Nothing was changed.`
    )
  const value = valueFor(field, condition.value)
  return valueProblem(field, value, condition.is, place) ?? { field, is: condition.is, value }
}

/** Why `field` cannot hold `value`: a date given no day, a choice not offered; `undefined` when it can. */
const valueProblem = (
  field: FieldPart,
  value: string | number,
  is: ConditionTest,
  place: ConditionPlace
): EditPlan | undefined => {
  if (isDateKind(field) && !isConditionWord(value) && !WRITTEN_DAY.test(String(value).trim()))
    return notADay(field)
  const options = CHOICE_KINDS.has(kindOfType(field.type) ?? '') ? optionValuesOf(field) : []
  return options.length > 0 && !options.includes(String(value))
    ? notOffered(field, options, is, place)
    : undefined
}

const isPlan = (value: unknown): value is EditPlan =>
  typeof value === 'object' && value !== null && 'kind' in value && 'result' in value

/**
 * Every condition resolved, or the first refusal; `keepsOwn` when the call
 * keeps people to their own records (a rule), whose example stays one condition.
 */
export const resolveConditions = (
  entity: EntityPart,
  conditions: readonly Condition[],
  keepsOwn = false
): readonly ResolvedCondition[] | EditPlan => {
  const resolved = conditions.map((condition) => resolveOne({ entity, keepsOwn }, condition))
  return resolved.find(isPlan) ?? (resolved as readonly ResolvedCondition[])
}

const TEST_WORDS: Readonly<Record<ConditionTest, string>> = {
  'equal-to': 'is',
  'not-equal-to': 'is not',
  before: 'is before',
  after: 'is after',
  empty: 'is empty',
  filled: 'is filled',
}

/** "Status is Sent and Due on is before today". */
export const conditionWords = (conditions: readonly ResolvedCondition[]): string =>
  listWords(
    conditions.map(({ field, is, value }) =>
      value === undefined
        ? `${field.display} ${TEST_WORDS[is]}`
        : `${field.display} ${TEST_WORDS[is]} ${String(value)}`
    )
  )

/** One condition of a page's `dataSource` filter. */
type PageFilter = Readonly<Record<string, unknown>>

/** How each test reads in a page's filter. */
const PAGE_OPERATORS: Readonly<Record<ConditionTest, string>> = {
  'equal-to': 'eq',
  'not-equal-to': 'neq',
  before: 'lt',
  after: 'gt',
  empty: 'isEmpty',
  filled: 'isNotEmpty',
}

/** A span of days as two bounds of a page's relative dates: its first day, and the day after it. */
const SPANS: Readonly<Partial<Record<ConditionWord, readonly [string, string]>>> = {
  'this month': ['$startOfMonth', '$startOfNextMonth'],
}

/** The refusal of a word a reader cannot read, with the words it can. */
const unreadWord = (field: FieldPart, word: string, where: string, words: string): EditPlan =>
  refuse(
    'invalid-arguments',
    `"${word}" is not read ${where} yet for ${field.display}: use ${words}. Nothing was changed.`
  )

/** A condition on a span of days ("this month"), as its bounds, or why a page cannot read it. */
const spanFilter = (
  condition: ResolvedCondition,
  word: ConditionWord
): readonly PageFilter[] | EditPlan => {
  const { field, is } = condition
  const span = SPANS[word]
  if (span === undefined || is === 'not-equal-to')
    return unreadWord(field, word, 'on a page', '"today" or "this month" (equal-to, before, after)')
  const [first, next] = span
  if (is === 'before') return [{ field: field.name, operator: 'lt', value: first }]
  if (is === 'after') return [{ field: field.name, operator: 'gte', value: next }]
  return [
    { field: field.name, operator: 'gte', value: first },
    { field: field.name, operator: 'lt', value: next },
  ]
}

/** One condition as a page's filter reads it, or why it cannot. */
const pageFilterOne = (condition: ResolvedCondition): readonly PageFilter[] | EditPlan => {
  const { field, is, value } = condition
  const operator = PAGE_OPERATORS[is]
  if (value === undefined) return [{ field: field.name, operator }]
  if (!isConditionWord(value)) return [{ field: field.name, operator, value }]
  if (value === 'today') return [{ field: field.name, operator, value: '$today' }]
  if (value !== 'me') return spanFilter(condition, value)
  return is === 'equal-to' || is === 'not-equal-to'
    ? [{ field: field.name, operator, value: '$currentUser.id' }]
    : unreadWord(field, value, 'with this test', '"equal-to" or "not-equal-to"')
}

/**
 * The conditions as a page's `dataSource` filter: "today" the request's day,
 * "this month" its two bounds, "me" the person reading. Refused for a word a
 * page cannot read.
 */
export const pageFilterOf = (
  conditions: readonly ResolvedCondition[]
): readonly PageFilter[] | EditPlan => {
  const each = conditions.map(pageFilterOne)
  const failed = each.find(isPlan)
  return failed ?? (each as readonly (readonly PageFilter[])[]).flat()
}

/** One condition a model copies into "if", as plain values. */
type ConditionExample = {
  readonly detail: string
  readonly is: ConditionTest
  readonly value: string
}

/** The condition each kind of detail is shown with: a date before today, a person being "me", a choice its first option. */
const exampleOn = (field: FieldPart): ConditionExample | undefined => {
  const kind = kindOfType(field.type)
  if (kind === 'date' || kind === 'date-and-time')
    return { detail: field.display, is: 'before', value: 'today' }
  if (kind === 'person') return { detail: field.display, is: 'equal-to', value: 'me' }
  const first = kind === 'choice' || kind === 'status' ? optionValuesOf(field)[0] : undefined
  return first === undefined ? undefined : { detail: field.display, is: 'equal-to', value: first }
}

/**
 * A group keyed by a detail of `entity` (`{"Owner": "me"}`), shown as that
 * detail's own example: the value sent is kept only when the detail takes it
 * (one of its options, or a word such as "today" or "me"), so a refusal never
 * hands back a value that could not hold.
 */
const exampleFromGroup = (entity: EntityPart, sent: unknown): ConditionExample | undefined => {
  if (typeof sent !== 'object' || sent === null || Array.isArray(sent)) return undefined
  return Object.entries(sent).flatMap(([said, value]) => {
    const field = resolveField(entity, said)
    if (field === undefined) return []
    const offered = optionValuesOf(field)
    const takes =
      typeof value === 'string' &&
      (offered.length > 0 ? offered.includes(value) : isConditionWord(value.trim().toLowerCase()))
    const kept = takes
      ? { detail: field.display, is: 'equal-to' as const, value }
      : exampleOn(field)
    return kept === undefined ? [] : [kept]
  })[0]
}

/**
 * `"if":[{…}]`, built from `entity`'s own details for an `if` sent as
 * something other than a list (a sentence, a group): the group's own detail
 * when it names one; else, unless `personFirst` (a rule keeps each person to
 * theirs, shown with a person detail first), a date and a choice combined when
 * the kind has both; else the first detail that takes an example.
 * `undefined` when no detail takes one.
 */
export const conditionListExample = (
  entity: EntityPart,
  sent: unknown,
  personFirst: boolean
): string | undefined => {
  const examples = entity.fields.flatMap((field) => {
    const example = exampleOn(field)
    return example === undefined ? [] : [example]
  })
  const ordered = personFirst
    ? [...examples.filter((each) => each.value === 'me'), ...examples]
    : examples
  const group = exampleFromGroup(entity, sent)
  const chosen = group === undefined ? (personFirst ? undefined : dayAndChoice(entity)) : [group]
  const shown = chosen ?? (ordered[0] === undefined ? [] : [ordered[0]])
  return shown.length === 0 ? undefined : `"if":${JSON.stringify(shown)}`
}

/**
 * Two conditions, when `entity` has a date and a choice detail: the date
 * before today, and the choice other than its last option. It shows that
 * conditions combine and that a test can be "not-equal-to"; which option
 * means done is the model's to choose, never the engine's.
 */
const dayAndChoice = (entity: EntityPart): readonly ConditionExample[] | undefined => {
  const day = entity.fields.find(isDateKind)
  const choice = entity.fields.find((field) => {
    const kind = kindOfType(field.type)
    return (kind === 'choice' || kind === 'status') && optionValuesOf(field).length > 0
  })
  const last = choice === undefined ? undefined : optionValuesOf(choice).at(-1)
  if (day === undefined || choice === undefined || last === undefined) return undefined
  return [
    { detail: day.display, is: 'before', value: 'today' },
    { detail: choice.display, is: 'not-equal-to', value: last },
  ]
}
