/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a condition compares a detail with. A detail the app works out reads as
 * what it gives (`given`, from `tables/given-field-service.ts`), so a formula
 * giving a date takes a day and a rollup adding amounts takes a number, the
 * same as a detail a person fills. The value a person says is read here for
 * that reading, in English or in French, and what cannot be read is
 * `undefined`: the caller refuses it, so nothing is ever compared with a date,
 * a number, a yes or no, a person or a link as text. Pure.
 */

import { optionValuesOf, type FieldPart } from './edit-operation-app-parts-service'
import { daysSaid, WAYS_TO_SAY_A_DAY, type SaidDays } from './edit-operation-day-words-service'
import { CHECKBOX_FIELD_TYPES } from './tables/checkbox-literal-service'
import { toClockTime, toUtcInstant } from './tables/empty-date-service'
import { isMomentFieldType } from './tables/fields/field-types/date-time/moment-field-types-service'
import { columnHoldsText } from './tables/filter-value-fit-service'
import { NUMBER_FIELD_TYPES } from './tables/stored-value-service'
import { sameChoice } from './tables/value-change-service'

/** How a condition reads a detail; `other` holds nothing a value is compared with. */
export type DetailReading =
  'number' | 'date' | 'moment' | 'time' | 'yes-no' | 'choice' | 'person' | 'link' | 'text' | 'other'

const PERSON_TYPES: ReadonlySet<string> = new Set([
  'user',
  'created-by',
  'updated-by',
  'deleted-by',
])

const CHOICE_TYPES: ReadonlySet<string> = new Set(['single-select', 'multi-select', 'status'])

/** The types no single value is compared with: files, structures, a length of time, a button. */
const OTHER_TYPES: ReadonlySet<string> = new Set([
  'single-attachment',
  'multiple-attachments',
  'signature',
  'json',
  'array',
  'geolocation',
  'sheet',
  'duration',
  'button',
])

/** Each reading a type alone decides, the first that holds taken. */
const READINGS: readonly (readonly [DetailReading, (type: string) => boolean])[] = [
  ['number', (type) => NUMBER_FIELD_TYPES.has(type)],
  ['date', (type) => type === 'date'],
  ['moment', isMomentFieldType],
  ['time', (type) => type === 'time'],
  ['yes-no', (type) => CHECKBOX_FIELD_TYPES.has(type)],
  ['choice', (type) => CHOICE_TYPES.has(type)],
  ['person', (type) => PERSON_TYPES.has(type)],
  ['link', (type) => type === 'relationship'],
  ['other', (type) => OTHER_TYPES.has(type)],
]

/** The type a detail reads as: its own, or what it gives when the app works it out. */
const givenTypeOf = (field: FieldPart): string => {
  const { type } = field.given
  return typeof type === 'string' ? type : field.type
}

/** How a condition reads `field`. */
export const readingOf = (field: FieldPart): DetailReading =>
  READINGS.find(([, reads]) => reads(givenTypeOf(field)))?.[0] ?? 'text'

/** The choices `field` offers, those of the detail it copies when it copies one. */
export const choicesGiven = (field: FieldPart): readonly string[] =>
  readingOf(field) === 'choice' ? optionValuesOf({ ...field, raw: field.given }) : []

/** Whether `field` names a person: the one value it is compared with is "me", who is signed in. */
export const isPerson = (field: FieldPart): boolean => readingOf(field) === 'person'

const ORDERED: ReadonlySet<DetailReading> = new Set(['number', 'date', 'moment', 'time'])

/** Whether the values of `field` are in an order, so one comes before another. */
export const isOrdered = (field: FieldPart): boolean => ORDERED.has(readingOf(field))

/** A value read for a detail: what is compared, and the days it names when it names some. */
export interface ReadValue {
  readonly value: string | number | boolean
  readonly days?: SaidDays
}

/** The yes and the no of a yes-or-no detail, as they are said. */
const YES_OR_NO: Readonly<Record<string, boolean>> = {
  yes: true,
  oui: true,
  true: true,
  no: false,
  non: false,
  false: false,
}

/** The spaces a number is grouped with, and the signs beside an amount or a share. */
const AROUND_A_NUMBER = /[\s\u00a0\u202f]|^[€$£]|[€$£%]$/gu

/**
 * A number as it is said: `1000`, `1 200`, `12.50`, `12,50`, `1 200 €`. A comma
 * before three digits is not read: it groups them in one country and starts the
 * decimals in another.
 */
export const numberSaid = (said: string): number | undefined => {
  const text = said.trim().replace(AROUND_A_NUMBER, '')
  return /^[+-]?\d+(?:\.\d+|,\d{1,2})?$/.test(text) ? Number(text.replace(',', '.')) : undefined
}

const asDays = (days: SaidDays | undefined): ReadValue | undefined =>
  days === undefined ? undefined : { value: days.words, days }

/** A day, a run of days, or on a detail with an hour an instant as written. */
const dayOrInstant = (said: string, hasHour: boolean): ReadValue | undefined => {
  const text = said.trim()
  const written = text.length > 10 && columnHoldsText('datetime', text)
  if (written) return hasHour ? { value: toUtcInstant(text) } : asDays(daysSaid(text.slice(0, 10)))
  return asDays(daysSaid(text))
}

const optional = (value: string | number | boolean | undefined): ReadValue | undefined =>
  value === undefined ? undefined : { value }

/** How each reading takes a value; one with no reader takes none. */
const READERS: Readonly<
  Partial<Record<DetailReading, (said: string, field: FieldPart) => ReadValue | undefined>>
> = {
  number: (said) => optional(numberSaid(said)),
  date: (said) => dayOrInstant(said, false),
  moment: (said) => dayOrInstant(said, true),
  time: (said) =>
    columnHoldsText('time', toClockTime(said.trim()))
      ? { value: toClockTime(said.trim()) }
      : undefined,
  'yes-no': (said) => optional(YES_OR_NO[said.trim().toLowerCase()]),
  choice: (said, field) => {
    const offered = choicesGiven(field)
    if (offered.length === 0) return { value: said }
    return optional(sameChoice(offered, said.trim()))
  },
  person: (said) => (said.trim().toLowerCase() === 'me' ? { value: 'me' } : undefined),
  text: (said) => ({ value: said }),
}

/** What `said` is worth on `field`, or `undefined` when the detail cannot be compared with it. */
export const valueSaid = (field: FieldPart, said: string): ReadValue | undefined =>
  READERS[readingOf(field)]?.(said, field)

const DAYS = `is a date: say its value as ${WAYS_TO_SAY_A_DAY}`

/** How a value of each reading is said, after the detail's name. */
const WAYS: Readonly<Partial<Record<DetailReading, string>>> = {
  number: 'is a number: write its value in digits, as 1000 or 12.50',
  date: DAYS,
  moment: DAYS,
  time: 'is an hour: write its value as 14:30',
  'yes-no': 'is a yes or a no: its value is "yes" or "no"',
  person: 'is a person: its value is "me", the person who is signed in, never a name',
  link: 'leads to other records: test only whether it is "empty" or "filled"',
}

/** How a value of `field` is said: "Due is a date: say its value as …". */
export const waysToSay = (field: FieldPart): string =>
  `${field.display} ${WAYS[readingOf(field)] ?? 'takes no value: test only whether it is "empty" or "filled"'}`
