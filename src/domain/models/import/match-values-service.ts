/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * One value of the source, as the app's field takes it.
 *
 * A value the field can hold is converted: `1250.50` is an amount, `oui` a
 * ticked box, a moment the day it falls on. One it cannot hold is not bent to
 * fit: it is reported unfit, and the caller keeps it as written beside the
 * field. The judge is the rule every write of a record goes through, so a
 * value found fit here is not refused when the records are seeded.
 */

import { findColumnBoundRefusal } from '@/domain/models/app/tables/column-bounds-validation'
import { checkRecordWriteValues } from '@/domain/models/app/tables/record-write-values-validation'
import { choiceTexts, isChoiceField, type ChoicePlan } from './match-choices-service'
import { asText } from './seed-emission-service'
import { readBoxText } from './written-box-service'
import { writtenNumber } from './written-number-service'
import type { CanonicalValue } from './canonical-base'
import type { AppField } from './match-app-service'

/** What a value amounts to in a field of the app. */
export type Fitted =
  | { readonly kind: 'empty' }
  | { readonly kind: 'fits'; readonly value: CanonicalValue }
  | { readonly kind: 'unfit' }

/** What the fitting reads besides the value. */
export interface FittingContext {
  /** The zone a day is read in, as the seed run reads it. */
  readonly zone: string
  /** The longest text a one-line column stores, for a database that has a limit. */
  readonly maxLineLength?: number
  /** Where each choice of the source goes, for a choice field. */
  readonly choices?: ChoicePlan
}

const EMPTY: Fitted = { kind: 'empty' }
const UNFIT: Fitted = { kind: 'unfit' }
const fits = (value: CanonicalValue): Fitted => ({ kind: 'fits', value })

const isEmpty = (value: CanonicalValue | undefined): boolean =>
  value === undefined ||
  value === null ||
  (typeof value === 'string' && value.trim() === '') ||
  (Array.isArray(value) && value.length === 0)

const NUMBER_TYPES: ReadonlySet<string> = new Set([
  'number',
  'integer',
  'decimal',
  'currency',
  'percentage',
  'rating',
  'progress',
  'autonumber',
])

/** The one-line text types, stored in a column of a limited length. */
const LINE_TYPES: ReadonlySet<string> = new Set([
  'single-line-text',
  'email',
  'url',
  'phone-number',
  'barcode',
  'color',
])

const TEXT_TYPES: ReadonlySet<string> = new Set([...LINE_TYPES, 'long-text', 'rich-text', 'code'])

const DAY_TYPES: ReadonlySet<string> = new Set(['date', 'datetime', 'time', 'duration'])

/** The value a list of one holds: a source that lists its values may hold a single one. */
const single = (value: CanonicalValue): CanonicalValue =>
  Array.isArray(value) && value.length === 1 ? (value[0] as CanonicalValue) : value

/** Whether the app's own write rules take a value in this field. */
const accepted = (target: AppField, value: unknown, zone: string): boolean => {
  const { name, type, entry } = target
  const values = { [name]: value }
  const { min, max } = entry
  return (
    checkRecordWriteValues([{ name, type }], values, zone).violations.length === 0 &&
    findColumnBoundRefusal(
      [
        {
          name,
          type,
          ...(typeof min === 'number' ? { min } : {}),
          ...(typeof max === 'number' ? { max } : {}),
        },
      ],
      values
    ) === undefined
  )
}

const asNumber = (value: CanonicalValue): number | undefined => {
  if (typeof value === 'number') return value
  return typeof value === 'string' ? writtenNumber(value) : undefined
}

const asBox = (value: CanonicalValue): boolean | undefined => {
  if (typeof value === 'boolean') return value
  return typeof value === 'string' || typeof value === 'number'
    ? readBoxText(String(value))
    : undefined
}

/** `25/12/2026`: a day only when it cannot also be read month first. */
const writtenDay = (text: string): string => {
  const match = /^(\d{1,2})[/.](\d{1,2})[/.](\d{4})$/.exec(text.trim())
  const [, day = '', month = '', year = ''] = match ?? []
  return match !== null && (Number(day) > 12 || day === month)
    ? `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`
    : text
}

const asMoment = (target: AppField, value: CanonicalValue): unknown => {
  if (typeof value !== 'string') return value
  const text = writtenDay(value)
  // A day field given a moment keeps the day the source wrote.
  return target.type === 'date' && /^\d{4}-\d{2}-\d{2}T/.test(text) ? text.slice(0, 10) : text
}

const fitText = (target: AppField, value: CanonicalValue, context: FittingContext): Fitted => {
  const text = typeof value === 'string' ? value : asText(value)
  const { maxLineLength } = context
  const tooLong =
    maxLineLength !== undefined && LINE_TYPES.has(target.type) && text.length > maxLineLength
  return tooLong || !accepted(target, text, context.zone) ? UNFIT : fits(text)
}

const fitChoice = (target: AppField, value: CanonicalValue, context: FittingContext): Fitted => {
  const placed = choiceTexts(value).map((text) => context.choices?.placed.get(text) ?? text)
  const distinct = [...new Set(placed)]
  const [first] = distinct
  if (first === undefined) return typeof value === 'object' ? UNFIT : EMPTY
  if (target.type === 'multi-select') return fits(distinct)
  return distinct.length === 1 ? fits(first) : UNFIT
}

const isKind = (item: unknown, kind: 'user' | 'attachment'): boolean =>
  typeof item === 'object' && item !== null && (item as { readonly kind?: unknown }).kind === kind

/** A value the seed writes by reference: a collaborator, a file. */
const fitReference = (
  target: AppField,
  value: CanonicalValue,
  kind: 'user' | 'attachment'
): Fitted => {
  const items = Array.isArray(value) ? value : [value]
  const several =
    kind === 'attachment'
      ? target.type === 'multiple-attachments'
      : target.entry['allowMultiple'] === true
  return items.every((item) => isKind(item, kind)) && (several || items.length === 1)
    ? fits(value)
    : UNFIT
}

/** The types whose value is read before it is judged. */
const readAs = (target: AppField, value: CanonicalValue): unknown => {
  if (NUMBER_TYPES.has(target.type)) return asNumber(value)
  if (target.type === 'checkbox') return asBox(value)
  return DAY_TYPES.has(target.type) ? asMoment(target, value) : undefined
}

/** A value of a type that is converted, then judged as a write of it would be. */
const fitRead = (target: AppField, value: CanonicalValue, context: FittingContext): Fitted => {
  const read = readAs(target, value)
  return read !== undefined && accepted(target, read, context.zone)
    ? fits(read as CanonicalValue)
    : UNFIT
}

const ATTACHMENT_TYPES: ReadonlySet<string> = new Set(['single-attachment', 'multiple-attachments'])

/** The value of a type held as it stands: a document, a list, text, or one that is read first. */
const fitPlain = (target: AppField, given: CanonicalValue, context: FittingContext): Fitted => {
  if (target.type === 'array') return Array.isArray(given) ? fits(given) : UNFIT
  const value = single(given)
  if (target.type === 'json') return fits(value)
  return TEXT_TYPES.has(target.type)
    ? fitText(target, value, context)
    : fitRead(target, value, context)
}

/** One value of the source as the app's field takes it, or why it does not. */
export const fitValue = (
  target: AppField,
  given: CanonicalValue | undefined,
  context: FittingContext
): Fitted => {
  if (given === undefined || isEmpty(given)) return EMPTY
  if (isChoiceField(target)) return fitChoice(target, given, context)
  if (target.type === 'user') return fitReference(target, given, 'user')
  return ATTACHMENT_TYPES.has(target.type)
    ? fitReference(target, given, 'attachment')
    : fitPlain(target, given, context)
}

/** A value as the person wrote it, for the field that keeps what the app's could not take. */
export const writtenText = (value: CanonicalValue): string => asText(value)
