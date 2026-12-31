/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What becomes of the value a record holds when the detail holding it changes:
 * a choice that is no longer offered, or a detail that turns into another kind.
 *
 * ONE reading, used three times: to count the values a person is asked about,
 * to refuse or announce a migration before it runs, and to write what each
 * record holds after it. A value the new shape can hold is kept, in the form
 * the new kind stores it; the others are lost: the record holds nothing there,
 * or the detail's `default` when it is `required`. A required detail with no
 * default has nothing to put in its place, and its change is blocked.
 *
 * A value the new kind holds only in part (a fraction, a day or an hour goes) is
 * lost too, but the record keeps the nearest value the new kind holds. Another
 * spelling of the same value (`007` and `7`) loses nothing.
 *
 * SQLite may leave a value under a kind that cannot read it (`2.5` in a yes/no). It
 * is judged as the text that is held, so the next change keeps it or counts it.
 *
 * A choice written with other capitals or accents is the same choice, so its
 * records follow the new spelling and nothing is lost.
 *
 * Only the kinds a person changes a detail between are read: texts, choices,
 * numbers, yes/no, days and hours. A change from or to any other kind (a link,
 * a person, a file, a formula) is not read here, and a change that keeps every
 * value as it is answers `undefined`.
 */

import { checkboxLiteralOf } from './checkbox-literal-service'
import { dayOfDateValue } from './date-write-values-validation'
import { instantOfDatetimeText } from './datetime-text-service'
import {
  cutOf,
  entriesOf,
  isList,
  kindHeld,
  numberText,
  plainNumber,
  type ValueFamily,
} from './held-value-service'
import { optionValue, type SelectOptionLike } from './select-option'
import { isConvertibleValue } from './stored-text-conversion-service'
import { clockTimeOfText } from './time-text-service'

/** A field as a config writes it, as it is decoded, or as a migration recorded it. */
export type FieldShape = Readonly<Record<string, unknown>>

const FAMILY_OF_TYPE: Readonly<Record<string, ValueFamily>> = {
  'single-line-text': 'text',
  'long-text': 'text',
  'rich-text': 'text',
  email: 'text',
  url: 'text',
  'phone-number': 'text',
  'single-select': 'choice',
  status: 'choice',
  'multi-select': 'choices',
  integer: 'integer',
  rating: 'integer',
  progress: 'integer',
  duration: 'integer',
  decimal: 'numeric',
  currency: 'numeric',
  percentage: 'numeric',
  checkbox: 'boolean',
  date: 'date',
  datetime: 'datetime',
  time: 'time',
}

const CALENDAR: ReadonlySet<ValueFamily> = new Set(['date', 'datetime', 'time'])
const COUNTED: ReadonlySet<ValueFamily> = new Set(['integer', 'numeric', 'boolean'])

/** What a record holds after the change. */
export interface ValueOutcome {
  /** The value as text (a list as a JSON array, a yes/no as `1` or `0`), or nothing. */
  readonly becomes: string | undefined
  /** The value it held does not fit the new shape, or not whole. */
  readonly lost: boolean
  /** Set when it is lost in part alone: `becomes` is the nearest value the new shape holds. */
  readonly inPart?: true
  /** Nothing can stand in its place: the detail must be filled and has no default. */
  readonly blocked: boolean
}

/** A change that touches the values records hold. */
export interface ValueChange {
  /** `options`: a list of choices changed. `type`: the detail stores another kind of value. */
  readonly kind: 'options' | 'type'
  readonly from: ValueFamily
  readonly to: ValueFamily
  /** What becomes of a held value, given as text (a list as a JSON array). */
  readonly outcomeOf: (held: string) => ValueOutcome
}

/**
 * What a change does to a value: loses it (`cleared` whole, or `inPart`), leaves
 * nothing in its place, or finds nothing to put there.
 */
export type ValueEffect = 'lost' | 'cleared' | 'inPart' | 'emptied' | 'blocked'

/** The records a change of one detail reaches, as they are counted before a person is asked. */
export interface ChangedValues {
  readonly before: FieldShape
  readonly after: FieldShape
  readonly that: ValueEffect
}

/** Whether `outcome` has the effect a count asks about. */
export const hasEffect = (outcome: ValueOutcome, that: ValueEffect): boolean => {
  if (that === 'emptied') return outcome.becomes === undefined
  if (that === 'cleared') return outcome.lost && outcome.inPart !== true
  return outcome[that] === true
}

/** The kind of value `field` stores; `undefined` for a kind this rule does not read. */
export const valueFamilyOf = (field: FieldShape): ValueFamily | undefined => {
  const { type } = field
  if (typeof type !== 'string' || field['translatable'] === true) return undefined
  return Object.hasOwn(FAMILY_OF_TYPE, type) ? FAMILY_OF_TYPE[type] : undefined
}

/** Two choices are one when they differ by their capitals or accents alone. */
const foldedChoice = (choice: string): string =>
  choice
    .normalize('NFD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .trim()

/** The choices `field` offers, as stored. */
export const offeredChoices = (field: FieldShape): readonly string[] =>
  Array.isArray(field['options'])
    ? (field['options'] as readonly SelectOptionLike[]).map((option) => String(optionValue(option)))
    : []

/** The choice among `offered` that `said` names, however its capitals and accents are written. */
export const sameChoice = (offered: readonly string[], said: string): string | undefined =>
  offered.includes(said)
    ? said
    : offered.find((choice) => foldedChoice(choice) === foldedChoice(said))

const listText = (entries: readonly string[]): string => JSON.stringify(entries)

/** `text` read as yes or no: `1` or `0`. */
const yesNoText = (text: string, from: ValueFamily): string | undefined => {
  if (from === 'integer' || from === 'numeric') {
    const number = Number(text)
    return number === 1 ? '1' : number === 0 ? '0' : undefined
  }
  if (!isConvertibleValue(text, 'boolean')) return undefined
  return /^\s*(?:[ty1]|on)/i.test(text) ? '1' : '0'
}

/** PostgreSQL rounds a number to a whole one half away from zero. */
const rounded = (value: number): number => Math.sign(value) * Math.round(Math.abs(value))

const wholeNumberText = (text: string, from: ValueFamily): string | undefined => {
  if (from !== 'integer' && from !== 'numeric')
    return isConvertibleValue(text, 'integer') ? String(Number(text)) : undefined
  const whole = String(rounded(Number(text)))
  return isConvertibleValue(whole, 'integer') ? whole : undefined
}

/** The smallest and largest number `field` accepts, as its column's constraint has them. */
const boundsOf = (
  field: FieldShape
): { readonly min: number | undefined; readonly max: number | undefined } => {
  if (field['type'] === 'progress') return { min: 0, max: 100 }
  const min = typeof field['min'] === 'number' ? field['min'] : undefined
  const max = typeof field['max'] === 'number' ? field['max'] : undefined
  return { min: field['type'] === 'rating' && max !== undefined ? (min ?? 1) : min, max }
}

/** `text` when the number it holds is one `field` accepts. */
const withinBounds = (field: FieldShape, text: string | undefined): string | undefined => {
  if (text === undefined) return undefined
  const { min, max } = boundsOf(field)
  const value = Number(text)
  return (min !== undefined && value < min) || (max !== undefined && value > max) ? undefined : text
}

/** The one text a value is shown as: a list joined, a yes/no in words, a number unpadded. */
const asOneText = (held: string, from: ValueFamily): string => {
  if (from === 'choices') return entriesOf(held).join(', ')
  if (from === 'boolean') return checkboxLiteralOf(plainNumber(held)) === true ? 'true' : 'false'
  return from === 'numeric' ? plainNumber(held) : held
}

/** The choices of a value the new list still offers, in the new list's spelling. */
const keptChoices = (field: FieldShape, held: string, from: ValueFamily): readonly string[] => {
  const offered = offeredChoices(field)
  const said = from === 'choices' ? entriesOf(held) : [asOneText(held, from)]
  const kept = said.flatMap((choice) => sameChoice(offered, choice) ?? [])
  return [...new Set(kept)]
}

/** A day out of `text`: its own, or the UTC day of a moment. */
const dayText = (field: FieldShape, text: string): string | undefined => {
  const day = dayOfDateValue({ ...field, name: '', type: 'date' }, text, 'UTC')
  return day === 'refused' ? undefined : day
}

const timeText = (text: string, from: ValueFamily): string | undefined =>
  from === 'datetime' ? instantOfDatetimeText(text)?.slice(11, 19) : clockTimeOfText(text)

/** A held value on its way to another detail. */
interface Held {
  readonly field: FieldShape
  readonly held: string
  readonly from: ValueFamily
  /** The one text it is shown as. */
  readonly text: string
}

const wholeOrYesNo = ({ text, from }: Held): string | undefined =>
  from === 'boolean' ? yesNoText(text, from) : wholeNumberText(text, from)

const numberOrYesNo = ({ text, from }: Held): string | undefined =>
  from === 'boolean' ? yesNoText(text, from) : numberText(text)

/** The one choice a value names; a list of several names none. */
const oneChoice = ({ field, held, from }: Held): string | undefined => {
  if (from === 'choices' && entriesOf(held).length !== 1) return undefined
  return keptChoices(field, held, from)[0]
}

const listOfChoices = ({ field, held, from }: Held): string | undefined => {
  const kept = keptChoices(field, held, from)
  return kept.length === 0 ? undefined : listText(kept)
}

/** How each kind reads a value it is given, `undefined` when it cannot hold it. */
const READERS: Readonly<Record<ValueFamily, (value: Held) => string | undefined>> = {
  text: ({ text }) => text,
  choice: oneChoice,
  choices: listOfChoices,
  integer: (value) => withinBounds(value.field, wholeOrYesNo(value)),
  numeric: (value) => withinBounds(value.field, numberOrYesNo(value)),
  boolean: ({ text, from }) => yesNoText(text, from),
  date: ({ field, text }) => dayText(field, text),
  datetime: ({ text }) => instantOfDatetimeText(text),
  time: ({ text, from }) => timeText(text, from),
}

/** The value as `field` stores it, or `undefined` when it cannot hold it. */
const heldAs = (
  field: FieldShape,
  to: ValueFamily,
  held: string,
  from: ValueFamily
): string | undefined =>
  // A number names no day and no hour, whatever its digits spell.
  CALENDAR.has(to) && COUNTED.has(from)
    ? undefined
    : READERS[to]({ field, held, from, text: asOneText(held, from) })

/**
 * A text no kind before could read, taken for the list of choices it spells:
 * when every entry is offered, so nothing goes; `undefined` otherwise.
 */
const heldAsList = (field: FieldShape, to: ValueFamily, held: string): string | undefined => {
  if ((to !== 'choice' && to !== 'choices') || !isList(held)) return undefined
  const entries = entriesOf(held)
  if (entries.length === 0) return to === 'choices' ? held : undefined
  return keptChoices(field, held, 'choices').length === entries.length
    ? heldAs(field, to, held, 'choices')
    : undefined
}

/** What `field` keeps of a value held under `kind`, `undefined` for nothing. */
const keptOf = (
  field: FieldShape,
  to: ValueFamily,
  held: string,
  kind: ValueFamily
): string | undefined => {
  const from = kindHeld(held, kind)
  return heldAs(field, to, held, from) ?? (from === kind ? undefined : heldAsList(field, to, held))
}

/** The value a required field starts with, as it stores it; `undefined` when it declares none it can hold. */
const startOf = (field: FieldShape, to: ValueFamily): string | undefined => {
  const start = field['default']
  if (Array.isArray(start)) return heldAs(field, to, listText(start.map(String)), 'choices')
  return typeof start === 'string' || typeof start === 'number' || typeof start === 'boolean'
    ? heldAs(field, to, String(start), 'text')
    : undefined
}

/** What takes the place of a value that is gone. */
const emptied = (field: FieldShape, to: ValueFamily, lost: boolean): ValueOutcome => {
  if (field['required'] !== true) return { becomes: undefined, lost, blocked: false }
  const start = startOf(field, to)
  return { becomes: start, lost, blocked: start === undefined }
}

/** Whether the value names nothing: a blank text, a list with no entry. */
const isBlank = (held: string, from: ValueFamily): boolean =>
  from === 'choices' ? entriesOf(held).length === 0 : held.trim() === ''

/** Whether a list lost one of its entries, which counts as a value lost though others stay. */
const lostAnEntry = (field: FieldShape, held: string): boolean => {
  const offered = offeredChoices(field)
  return entriesOf(held).some((entry) => sameChoice(offered, entry) === undefined)
}

/** The losses a change is counted by: those of a value kept in part apart, where it may keep one. */
export const lossesToCount = (
  before: FieldShape,
  after: FieldShape
): readonly [ValueEffect, ...ValueEffect[]] => {
  const [from, to] = [valueFamilyOf(before), valueFamilyOf(after)]
  // A record may hold a text its kind cannot read, and a text may be kept in part.
  const cuts = from !== to && to !== undefined && (cutOf(from, to) ?? cutOf('text', to))
  return from === undefined || !cuts ? ['lost'] : ['cleared', 'inPart']
}

const outcomeFor =
  (after: FieldShape, kind: ValueFamily, to: ValueFamily) =>
  (held: string): ValueOutcome => {
    const from = kindHeld(held, kind)
    if (isBlank(held, from))
      return to === 'text' || kind === to
        ? { becomes: held, lost: false, blocked: false }
        : emptied(after, to, false)
    const kept = keptOf(after, to, held, kind)
    if (kept === undefined) return emptied(after, to, true)
    if (cutOf(from, to)?.(asOneText(held, from)) === true)
      return { becomes: kept, lost: true, inPart: true, blocked: false }
    const lost = from === 'choices' && to === 'choices' && lostAnEntry(after, held)
    return { becomes: kept, lost, blocked: false }
  }

/** Whether every choice `before` offered is offered still, spelled the same. */
const keepsEveryChoice = (before: FieldShape, after: FieldShape): boolean => {
  const offered = new Set(offeredChoices(after))
  return offeredChoices(before).every((choice) => offered.has(choice))
}

/**
 * What a change from `before` to `after` does to the values records hold, or
 * `undefined` when it touches none, or is between kinds this rule does not read.
 */
export const valueChangeOf = (before: FieldShape, after: FieldShape): ValueChange | undefined => {
  const from = valueFamilyOf(before)
  const to = valueFamilyOf(after)
  if (from === undefined || to === undefined) return undefined
  const outcomeOf = outcomeFor(after, from, to)
  if (from !== to) return { kind: 'type', from, to, outcomeOf }
  if (from !== 'choice' && from !== 'choices') return undefined
  return keepsEveryChoice(before, after) ? undefined : { kind: 'options', from, to, outcomeOf }
}

/** What bringing a value back needs: whether it must, and what stands in its place. */
export interface TakenValue {
  /** The value the record holds once the detail is put back and nothing else is done, or nothing. */
  readonly left: string | undefined
}

/**
 * The value a change takes from a record that holds `held`, read as going back
 * on the change would find it: `undefined` when putting the detail back alone
 * gives the value back.
 */
export const takenValueOf = (
  before: FieldShape,
  after: FieldShape,
  held: string
): TakenValue | undefined => {
  const outcome = valueChangeOf(before, after)?.outcomeOf(held)
  if (outcome === undefined) return undefined
  const { becomes, lost } = outcome
  if (becomes === undefined) return { left: undefined }
  const back = valueChangeOf(after, before)
  const left = back === undefined ? becomes : back.outcomeOf(becomes).becomes
  // A yes/no reads the same however it is spelled: it is taken only when it is lost.
  const isYesNo = valueFamilyOf(before) === 'boolean' && kindHeld(held, 'boolean') === 'boolean'
  return lost || (left !== held && !isYesNo) ? { left } : undefined
}
