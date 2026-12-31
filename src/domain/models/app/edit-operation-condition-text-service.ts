/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A condition a model wrote as words rather than as `{detail, is, value}`, read
 * only where each part has one reading: a value opening with a test ("before
 * today", "not Done", "empty"), and an `if` sent as text whose parts, joined by
 * "and", each name a detail of the kind of thing, a test and a value
 * (`Status != Done and Due on < today`). A part that does not resolve leaves the
 * whole unread, and "or" is never read: every condition must hold. These read
 * the model's call, never the person's sentence.
 *
 * How long ago is not an order of days: "more than 30 days ago" is before that
 * day. A symbol, or a test sent alone, may mean either ("> 30 days ago"), and so
 * may any quantity of a run of days ("more than the last 7 days"): such a test is
 * read as `unsure`, and refused. Pure.
 */

import { resolveField, type EntityPart, type FieldPart } from './edit-operation-app-parts-service'
import {
  choicesGiven,
  isOrdered,
  readingOf,
  valueSaid,
} from './edit-operation-detail-value-service'
import {
  SAID_TESTS,
  testSaid,
  testSaidWith,
  testWords,
  withPlainTests,
  type SaidWith,
} from './edit-operation-test-words-service'
import type { ConditionTest } from '@/domain/models/api/config'

/** A test and its value, as they are read. */
export interface TestRead {
  readonly is: ConditionTest
  readonly value?: string
  /** The words as sent, when they may mean this test or the one the other way round. */
  readonly unsure?: string
}

/** One condition as the operations take it, once its test is not `unsure`. */
export interface ConditionCall extends TestRead {
  readonly detail: string
}

/** The same comparison counted back from today: longer ago is before, more recent is after. */
const COUNTED_BACK: Readonly<Partial<Record<ConditionTest, ConditionTest>>> = {
  before: 'after',
  after: 'before',
  'at-least': 'at-most',
  'at-most': 'at-least',
}

/** The comparison `is` of `field` with `value`, by what it is said with in `words`. */
const comparedWith = (
  field: FieldPart,
  value: string,
  test: { readonly is: ConditionTest; readonly with?: SaidWith | undefined },
  words: string
): TestRead => {
  const { is } = test
  const days = test.with === undefined ? undefined : valueSaid(field, value)?.days
  if (days === undefined || (days.isOne && !days.isAgo)) return { is, value }
  return days.isOne && test.with === 'quantity'
    ? { is: COUNTED_BACK[is] ?? is, value }
    : { is, value, unsure: words }
}

/**
 * The test `word` sent beside `value` rather than in a sentence with it, so
 * "more-than" with "30 days ago" may mean either; `undefined` when it is none.
 */
export const testBesideValue = (
  field: FieldPart,
  word: string,
  value: string
): TestRead | undefined => {
  const test = testSaidWith(word)
  return test === undefined
    ? undefined
    : comparedWith(
        field,
        value,
        { is: test.is, with: test.with === undefined ? undefined : 'symbol' },
        `${word.trim()} ${value.trim()}`
      )
}

/** A value with the quotes around it taken off: `'Done'` is Done. */
const unquoted = (value: string): string => {
  const trimmed = value.trim()
  const quoted = /^(["'\u2018\u2019\u201C\u201D])(.*)(["'\u2018\u2019\u201C\u201D])$/u.exec(trimmed)
  return (quoted?.[2] ?? trimmed).trim()
}

/** The option of `field` that `said` is, after an "is" or "=": "Not started" stays that option. */
const optionSaid = (field: FieldPart, said: string): string | undefined => {
  const value = unquoted(said.replace(/^(?:is\s+|==?\s*)/i, '')).toLowerCase()
  return choicesGiven(field).find((option) => option.toLowerCase() === value)
}

/**
 * The test `said` opens with on `field`, and the value after it; `undefined`
 * when it opens with none. An option of the detail, as written, is that option.
 */
export const testAndValueOf = (field: FieldPart, said: string): TestRead | undefined => {
  const option = optionSaid(field, said)
  if (option !== undefined) return { is: 'equal-to', value: option }
  const ordered = isOrdered(field)
  const text = said.trim()
  return SAID_TESTS.flatMap((test): readonly TestRead[] => {
    if (test.ordered === true && !ordered) return []
    const match = test.pattern.exec(text)
    if (match === null) return []
    const value = match[1] === undefined ? undefined : unquoted(match[1])
    if (value === '') return []
    return [value === undefined ? { is: test.is } : comparedWith(field, value, test, text)]
  })[0]
}

/** The symbols a test is written with, set apart so a detail's name ends before them. */
const SYMBOLS = /\s*(!=|<>|<=|>=|==|=|<|>)\s*/g

/** What `rest` says of `field`: the test it opens with, or a day alone, which is that day ("Due in 2 days"). */
const restRead = (field: FieldPart, rest: string): TestRead | undefined => {
  if (SAID_TESTS.some(({ pattern }) => pattern.test(rest))) return testAndValueOf(field, rest)
  return valueSaid(field, rest)?.days === undefined ? undefined : { is: 'equal-to', value: rest }
}

/** A detail a part of a text names first, and what is said of it; no `read` when it cannot be. */
export interface DetailSaid {
  readonly field: FieldPart
  readonly read: TestRead | undefined
}

/** The details of `entity` one part of a text may open with, the longest name first. */
const detailsOpening = (entity: EntityPart, part: string): readonly DetailSaid[] => {
  const words = part.replace(SYMBOLS, ' $1 ').trim().split(/\s+/)
  return (
    words
      .map((_, index) => words.length - 1 - index)
      // A name never holds a test's symbol: "Status !=" is no detail.
      .filter(
        (count) => count > 0 && words.slice(0, count).every((word) => /[\p{L}\p{N}]/u.test(word))
      )
      .flatMap((count) => {
        const field = resolveField(entity, words.slice(0, count).join(' '))
        return field === undefined
          ? []
          : [{ field, read: restRead(field, words.slice(count).join(' ')) }]
      })
  )
}

/** One part of a text condition: a detail of `entity`, its test and its value. */
const conditionOfPart = (entity: EntityPart, part: string): ConditionCall | undefined =>
  detailsOpening(entity, part).flatMap(({ field, read }) =>
    read === undefined ? [] : [{ detail: field.display, ...read }]
  )[0]

/** "or" between conditions, in English or in French: never read. */
const EITHER = /\s(?:or|ou)\s|\|\|/i

/** The joins between parts that all hold. */
const BOTH = /\s+(?:and|et)\s+|\s*&&\s*/i

/**
 * The conditions an `if` sent as text names, in the order written; `undefined`
 * when any part does not name a detail of `entity`, a test and a value, or the
 * text joins its parts with "or".
 */
export const conditionsOfText = (
  entity: EntityPart,
  text: string
): readonly ConditionCall[] | undefined => {
  const said = withPlainTests(text)
  if (EITHER.test(` ${said} `)) return undefined
  const parts = said.split(BOTH).map((part) => part.trim())
  if (parts.some((part) => part === '')) return undefined
  const read = parts.map((part) => conditionOfPart(entity, part))
  return read.every((condition) => condition !== undefined)
    ? (read as readonly ConditionCall[])
    : undefined
}

/**
 * The details a text names, whether or not what it says of them can be read;
 * only the first when "or" joins them, since conditions never add up that way.
 */
export const detailsSaid = (entity: EntityPart, text: string): readonly DetailSaid[] => {
  const said = withPlainTests(text)
  const found = said.split(EITHER).flatMap((side) =>
    side.split(BOTH).flatMap((part) => {
      const details = detailsOpening(entity, part)
      const detail = details.find(({ read }) => read !== undefined) ?? details[0]
      return detail === undefined ? [] : [detail]
    })
  )
  return EITHER.test(` ${said} `) ? found.slice(0, 1) : found
}

/** "Total is more than 1000": one condition as sent, said as it is read. */
export const conditionSentence = (
  entity: EntityPart,
  condition: Readonly<Record<string, unknown>>
): string => {
  const [detail = '', is = '', value = ''] = ['detail', 'is', 'value'].map((key) =>
    typeof condition[key] === 'string' ? condition[key] : ''
  )
  const test = testSaid(is)
  const field = resolveField(entity, detail)
  const onNumber = field !== undefined && readingOf(field) === 'number'
  return [detail, test === undefined ? is : testWords(test, onNumber), value]
    .filter((word) => word !== '')
    .join(' ')
}
