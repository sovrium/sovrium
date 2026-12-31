/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How a value a record holds is read, given as text: as its own kind reads it,
 * or as a text where that kind cannot; and what each kind keeps only a part of.
 *
 * PostgreSQL holds no value its column cannot read. SQLite does: a change of
 * kind may leave `2.5` in a yes/no, or `soon` in a day, as it was typed.
 */

import { parseJsonText } from '@/domain/kernel/format/json-text'
import { checkboxLiteralOf } from './checkbox-literal-service'
import { dayOfDateValue } from './date-write-values-validation'
import { instantOfDatetimeText } from './datetime-text-service'
import { isConvertibleValue } from './stored-text-conversion-service'
import { clockTimeOfText } from './time-text-service'

/** The kinds of value a detail stores, as far as a change between them is concerned. */
export type ValueFamily =
  'text' | 'choice' | 'choices' | 'integer' | 'numeric' | 'boolean' | 'date' | 'datetime' | 'time'

/** The entries of a list stored as a JSON array; none when the text is no list. */
export const entriesOf = (held: string): readonly string[] => {
  const read = parseJsonText(held)
  return Array.isArray(read) ? read.map(String) : []
}

/** Whether a text is a list of entries, each a word or a number, as several choices are stored. */
export const isList = (held: string): boolean => {
  const read = parseJsonText(held)
  return Array.isArray(read) && read.every((entry) => entry !== null && typeof entry !== 'object')
}

/** A number without the zeros a database pads it with: `42.0000` is `42`. */
export const plainNumber = (held: string): string =>
  /^-?\d+\.\d*$/.test(held) ? held.replace(/\.?0+$/, '') : held

/** A number as written, a spelling of infinity or of no number left out. */
export const numberText = (text: string): string | undefined =>
  isConvertibleValue(text, 'numeric') && Number.isFinite(Number(text)) ? text.trim() : undefined

/** Whether a number, as text, has something after its decimal point. */
const hasFraction = (held: string): boolean =>
  plainNumber(held).includes('.') || !Number.isInteger(Number(held))

/** Whether a text names a moment past the midnight, in UTC, its day starts at. */
const hasHour = (held: string): boolean =>
  instantOfDatetimeText(held)?.endsWith('T00:00:00.000Z') === false

/** Whether a text names a fraction of a second finer than the millisecond an hour is stored to. */
const isFiner = (held: string): boolean => /\.\d{3}\d*[1-9]/.test(held)

/** Whether a text names a day and nothing more. */
const isDay = (held: string): boolean => {
  const day = dayOfDateValue({ name: '', type: 'date' }, held, 'UTC')
  return day !== undefined && day !== 'refused' && !hasHour(held)
}

/** Whether each kind can read what it holds. */
const READS: Readonly<Record<ValueFamily, (held: string) => boolean>> = {
  text: () => true,
  choice: () => true,
  choices: isList,
  integer: (held) => numberText(held) !== undefined && !hasFraction(held),
  numeric: (held) => numberText(held) !== undefined,
  boolean: (held) => checkboxLiteralOf(plainNumber(held)) !== undefined,
  date: isDay,
  datetime: (held) => instantOfDatetimeText(held) !== undefined,
  time: (held) => clockTimeOfText(held) !== undefined,
}

/**
 * The kind a value held under `kind` is read as: its own, or, where that one
 * cannot read it, the text that is held, whatever it looks like. A choice is
 * itself however it is spelled: only several choices hold a list.
 */
export const kindHeld = (held: string, kind: ValueFamily): ValueFamily =>
  READS[kind](held) ? kind : 'text'

/** Whether a change keeps only a part of a value. */
type Cut = (text: string) => boolean

/** The changes that may keep a value in part, and what each one lets go of. */
const CUTS: Readonly<Partial<Record<ValueFamily, Readonly<Partial<Record<ValueFamily, Cut>>>>>> = {
  numeric: { integer: hasFraction },
  datetime: { time: () => true, date: hasHour },
}

/** The same for what is written in words, a choice or several included. */
const CUTS_OF_WORDS: Readonly<Partial<Record<ValueFamily, Cut>>> = {
  date: hasHour,
  datetime: isFiner,
  time: isFiner,
}

const WORDED: ReadonlySet<ValueFamily> = new Set(['text', 'choice', 'choices'])

/** What a change between two kinds may let go of in a value it keeps, if anything. */
export const cutOf = (
  from: ValueFamily | undefined,
  to: ValueFamily | undefined
): Cut | undefined => {
  if (from === undefined || to === undefined) return undefined
  return WORDED.has(from) ? CUTS_OF_WORDS[to] : CUTS[from]?.[to]
}
