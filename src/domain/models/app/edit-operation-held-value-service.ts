/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What each type of detail holds, once for every operation that writes a value
 * in one: the value a new record starts with, and the value an automation sets.
 * A value said is read as a condition of that detail reads it (`1 200 €`, `oui`,
 * a choice in other capitals), then kept only when the detail's column can hold
 * it: PostgreSQL refuses to start on a day that is none, where SQLite keeps the
 * words. What cannot be held is `undefined`, and the caller refuses it. Pure.
 */

import { isBareMailbox } from '@/domain/kernel/sanitize/email-validation'
import { kindOfType, type FieldPart } from './edit-operation-app-parts-service'
import { daysSaid } from './edit-operation-day-words-service'
import { choicesGiven, numberSaid, valueSaid } from './edit-operation-detail-value-service'
import { isReadonlyComputedFieldType } from './tables/fields/field'
import { SYSTEM_STAMPED_FIELD_TYPES } from './tables/fields/field-types/catalog'
import {
  formattedDateDefaultOf,
  momentDefaultOf,
} from './tables/fields/field-types/date-time/moment-default-service'
import { columnHoldsText } from './tables/filter-value-fit-service'
import { boundedOf } from './tables/import-bounds-service'

/** A value as a call sends it, a list aside. */
export type SaidValue = string | number | boolean

/** What one type of detail holds: how a value said is read, and one it would take. */
interface Holding {
  /** What the detail is called: "a rating detail". */
  readonly word: string
  readonly read: (said: SaidValue, field: FieldPart) => SaidValue | undefined
  readonly as: (field: FieldPart) => SaidValue
}

/** The least and the most `field` holds, those its type sets on its own included. */
const boundsOf = ({
  name,
  type,
  raw,
}: FieldPart): { readonly min: number; readonly max: number } => {
  const declared = (key: 'min' | 'max') => (typeof raw[key] === 'number' ? { [key]: raw[key] } : {})
  const { min, max } = boundedOf({ name, type, ...declared('min'), ...declared('max') })
  return { min: min ?? -Infinity, max: max ?? Infinity }
}

/** A number of `field`'s column, within its bounds. */
const numberIn = (said: SaidValue, field: FieldPart): number | undefined => {
  const value = typeof said === 'string' ? numberSaid(said) : said
  if (typeof value !== 'number' || !columnHoldsText(field.type, String(value))) return undefined
  const { min, max } = boundsOf(field)
  return value >= min && value <= max ? value : undefined
}

const numeric = (word: string, usual = 0): Holding => ({
  word,
  read: numberIn,
  as: (field) => Math.min(Math.max(usual, boundsOf(field).min), boundsOf(field).max),
})

/** A text of the form `fits` knows. */
const formed = (word: string, fits: (text: string) => boolean, as: string): Holding => ({
  word,
  read: (said) => (typeof said === 'string' && fits(said) ? said : undefined),
  as: () => as,
})

/** A value read as a condition of the detail reads it. */
const asSaid = (word: string, as: SaidValue): Holding => ({
  word,
  read: (said, field) => valueSaid(field, String(said))?.value,
  as: () => as,
})

const PHONE = /^\+?\d[\d\s().-]{4,}$/
const WEB_ADDRESS = /^https?:\/\/[^\s]+\.[^\s]+$/
const COLOUR = /^#[0-9a-f]{6}$/i

/** What each type holds; days and choices, read with their own words, aside. */
const HOLDINGS: Readonly<Partial<Record<string, Holding>>> = {
  email: formed('email', isBareMailbox, 'team@example.com'),
  'phone-number': formed('phone', (text) => PHONE.test(text.trim()), '+33 1 99 00 45 67'),
  url: formed('web-address', (text) => WEB_ADDRESS.test(text), 'https://example.com'),
  color: formed('colour', (text) => COLOUR.test(text), '#1a73e8'),
  number: numeric('number'),
  decimal: numeric('number'),
  integer: numeric('whole-number'),
  currency: numeric('money'),
  percentage: numeric('percent'),
  progress: numeric('progress'),
  rating: numeric('rating', 3),
  duration: numeric('duration, in seconds', 3600),
  time: asSaid('time', '14:30'),
  checkbox: asSaid('yes-no', false),
}

/** The types that hold any text. */
const ANY_TEXT: ReadonlySet<string> = new Set(['single-line-text', 'long-text'])

const DATED: ReadonlySet<string> = new Set(['date', 'datetime'])

/** How a day is written where a new record starts with it. */
const DAY_WORDS: Readonly<Record<string, string>> = {
  date: '"today" or a date as 2026-01-31',
  datetime: '"now", "today" or a date as 2026-01-31, its hour as 2026-01-31T14:30',
}

/** Why nobody writes in `field`: the app fills it in, or works it out; `undefined` when somebody may. */
export const filledWithoutAnyone = (field: FieldPart): string | undefined => {
  if (field.type === 'autonumber' || SYSTEM_STAMPED_FIELD_TYPES.has(field.type))
    return 'filled in by the app itself'
  return isReadonlyComputedFieldType(field.type) ? 'worked out from other details' : undefined
}

/** Whether a new record may start with a value in `field`. */
export const mayStartWithValue = ({ type }: FieldPart): boolean =>
  HOLDINGS[type] !== undefined ||
  ANY_TEXT.has(type) ||
  DATED.has(type) ||
  ['single-select', 'multi-select', 'status', 'user'].includes(type)

/** `said` as the detail holds it, days and people aside; `undefined` when it cannot. */
export const heldValue = (field: FieldPart, said: SaidValue): SaidValue | undefined => {
  if (choicesGiven(field).length > 0) return valueSaid(field, String(said))?.value
  const holding = HOLDINGS[field.type]
  return holding === undefined ? said : holding.read(said, field)
}

/** A day or a moment a new record starts with, as the engine reads it. */
const startingDay = (field: FieldPart, said: SaidValue): string | undefined => {
  if (typeof said !== 'string') return undefined
  const text = said.trim()
  const named = momentDefaultOf(text)
  if (named !== undefined) return named
  const written = formattedDateDefaultOf({ ...field.raw, type: field.type }, text) !== undefined
  if (written || columnHoldsText(field.type, text)) return text
  return daysSaid(text)?.words === 'today' ? 'today' : undefined
}

const textOnly = (value: SaidValue | undefined): string | undefined =>
  typeof value === 'string' ? value : undefined

/** What a new record starts with once `said` is read; `undefined` when `field` cannot hold it. */
export const startingValue = (
  field: FieldPart,
  said: SaidValue
): SaidValue | readonly SaidValue[] | undefined => {
  if (DATED.has(field.type)) return startingDay(field, said)
  if (field.type === 'user')
    return said === '$currentUser' || valueSaid(field, String(said)) !== undefined
      ? '$currentUser'
      : undefined
  const held = heldValue(field, said)
  // A number asked for as the start of a text is its digits.
  if (ANY_TEXT.has(field.type)) return typeof held === 'number' ? String(held) : textOnly(held)
  return held !== undefined && field.type === 'multi-select' ? [held] : held
}

/** "a rating detail", "an email detail"; `undefined` for a type with no word of its own. */
export const detailWords = ({ type }: FieldPart): string | undefined => {
  const word = HOLDINGS[type]?.word ?? kindOfType(type)
  if (word === undefined) return undefined
  const [name, unit] = word.split(',')
  return `${/^[aeiou]/.test(word) ? 'an' : 'a'} ${name ?? word} detail${unit === undefined ? '' : `,${unit}`}`
}

/** One value `field` would take, or how a day is written. */
export const exampleHeld = (
  field: FieldPart
): { readonly value: SaidValue } | { readonly days: string } | undefined => {
  const days = DAY_WORDS[field.type]
  if (days !== undefined) return { days }
  if (field.type === 'user') return { value: 'me' }
  const holding = HOLDINGS[field.type]
  if (holding !== undefined) return { value: holding.as(field) }
  return ANY_TEXT.has(field.type) ? { value: 'Draft' } : undefined
}
