/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How a row rule on a worked out field (formula, rollup, lookup) is compared —
 * THE one reading, for a list and for one record.
 *
 * A list asks the database and a single record is compared in memory. Both take
 * the rule's value read here as the field's kind ({@link askedValues}):
 * the list binds the values read ({@link projectWorkedOut}), one record is
 * looked for among the same values ({@link matchesWorkedOut}), its own value
 * read as the database compares it. So a rule may be written `750`, `'750'` or
 * `'750.00'` over a number, `true` or `'TRUE'` over a yes or no, and a
 * calendar day or an instant of it over a day.
 *
 * A value that cannot be read as the kind (`'n/a'` over a number, `today` over
 * a day) admits no row, for `neq` as for `eq`; in a list it is left out. An
 * empty stored value satisfies no operator.
 *
 * A formula computed as it is read keeps no column, so nothing says what its
 * value is. The value is then READ before it is compared ({@link ReadAs}), by
 * the database and in memory alike: as the type written for the formula or,
 * without one, by what the rule holds. A number asks for a number, a yes or no
 * for a yes or no. A text stands for itself and for every value the engine
 * writes another way ({@link wordSpellings}). A value that does not read as the
 * type is as an empty one.
 */

import { checkboxLiteralOf } from './checkbox-literal-service'
import { isoDayOf } from './date-text-service'
import { instantOfDatetimeText } from './datetime-text-service'
import { readDriverValue } from './driver-value-service'
import { clockTimeOfText } from './time-text-service'
import type { StoredKind, WorkedOutKind } from './worked-out-kind-service'

/** The kinds compared here: a copied link (`key`) is compared as a plain one. */
type RuledKind = Exclude<WorkedOutKind, 'key'>

/** The kinds a value is compared as. */
type ComparedKind = StoredKind | 'unknown'

export type Scalar = string | number | boolean

/**
 * What a value is read as before it is compared: a number, a text, or, of a text
 * that writes a day, that day or that instant. A yes or no is read as its texts.
 */
export type ReadAs = 'number' | 'text' | 'day' | 'instant'

/** The clause a list asks the database with. */
export interface WorkedOutClause {
  readonly operator: 'equals' | 'notEquals' | 'in' | 'notIn'
  readonly value: Scalar | readonly Scalar[]
  /** Present when the field's value is read before it is compared. */
  readonly readAs?: ReadAs
}

/**
 * A text that is a number: digits, with a sign and a decimal part or not, short
 * enough for every database to cast. The database reads by the same pattern.
 */
export const NUMBER_TEXT = /^(?=.{1,255}$)-?[0-9]+([.][0-9]+)?$/

/** A text that writes a day of the years 1 to 9999, with a time or not. */
export const MOMENT_TEXT = /^(?!0000)[0-9]{4}-[0-9]{2}-[0-9]{2}($|[T ][0-9])/

/**
 * What the engine writes after a value that says nothing: the zeros closing a
 * decimal part, the midnight of a day. A text is compared without it, by the
 * same pattern in the database: its groups hold what is kept.
 */
export const CLOSING_ZEROS =
  /^(-?[0-9]+)[.]0+$|^(-?[0-9]+[.][0-9]*[1-9])0+$|^([0-9]{4}-[0-9]{2}-[0-9]{2})T00:00:00[.]000Z$/

const withoutClosingZeros = (text: string): string => text.replace(CLOSING_ZEROS, '$1$2$3')

/** A finite number, or the one a text names. */
export const numberOf = (value: unknown): number | undefined => {
  if (typeof value !== 'number' && (typeof value !== 'string' || value.trim() === '')) {
    return undefined
  }
  const numeric = Number(value)
  return Number.isFinite(numeric) ? numeric : undefined
}

/**
 * The number a rule's value names. One too long for its digits to be kept
 * names none: a database would compare digits the rule no longer has.
 */
const askedNumberOf = (value: unknown): number | undefined => {
  const numeric = numberOf(value)
  return numeric === undefined || Math.abs(numeric) > Number.MAX_SAFE_INTEGER ? undefined : numeric
}

/** A calendar day, its month and day of one digit or two, then nothing or a clock. */
const DAY_FIRST = /^(\d{4})-(\d{1,2})-(\d{1,2})(?=$|[T ])/

/** A clock with its zone, which every database reads as the one instant it names. */
const CLOCK_AND_ZONE = /:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}(?::?\d{2})?)$/

/** A clock at an offset of sixteen hours or more: no zone has one, and PostgreSQL refuses to read it. */
const NO_ZONE = /:\d{2}(?:\.\d+)?\s*[+-](?:1[6-9]|2\d)(?::?\d{2})?$/

/**
 * A day or an instant as stored for a rule's `value`: in its own form, then in
 * the other forms a text column may hold it in, never one a database could read
 * as another moment.
 */
const momentSpellings = (
  kind: 'day' | 'instant',
  value: unknown
): readonly string[] | undefined => {
  const written = typeof value === 'string' ? value.trim() : ''
  const match = DAY_FIRST.exec(written)
  const day =
    match === null ? undefined : isoDayOf(Number(match[1]), Number(match[2]), Number(match[3]))
  if (match === null || day === undefined || NO_ZONE.test(written)) return undefined
  const instant = instantOfDatetimeText(`${day}${written.slice(match[0].length)}`)
  if (instant === undefined) return undefined
  if (kind === 'day') return [day, `${day}T00:00:00.000Z`, written]
  return CLOCK_AND_ZONE.test(written) ? [instant, written] : [instant]
}

/** A time of day as stored for a rule's `value`: `17:30:00`, and `17:30` in a text column. */
const timeSpellings = (value: unknown): readonly string[] | undefined => {
  const time = typeof value === 'string' ? clockTimeOfText(value) : undefined
  if (time === undefined) return undefined
  return time.endsWith(':00') ? [time, time.slice(0, -3)] : [time]
}

/** Each spelling of a yes and of a no a text column may hold. */
const YES_TEXTS = ['true', 'True', 'TRUE', 't', 'T', '1']
const NO_TEXTS = ['false', 'False', 'FALSE', 'f', 'F', '0']

/** The spellings of a yes or of a no. */
export const YES_NO_TEXTS = (isYes: boolean): readonly string[] => (isYes ? YES_TEXTS : NO_TEXTS)

/** A rule's `value` as a text column holds it. */
const textSpellings = (value: unknown): readonly string[] | undefined => {
  if (typeof value === 'string') return [value]
  if (typeof value === 'number') return [String(value)]
  if (typeof value !== 'boolean') return undefined
  return YES_NO_TEXTS(value)
}

const only = <T>(value: T | undefined): readonly T[] | undefined =>
  value === undefined ? undefined : [value]

/**
 * How a rule's value is read for each kind: the values stored for it, most often
 * one, or `undefined` when it cannot be read as the kind.
 */
export const SPELLINGS: Readonly<
  Record<ComparedKind, (value: unknown) => readonly Scalar[] | undefined>
> = {
  number: (value) => only(askedNumberOf(value)),
  'yes-no': (value) => only(checkboxLiteralOf(value)),
  day: (value) => momentSpellings('day', value),
  instant: (value) => momentSpellings('instant', value),
  time: timeSpellings,
  text: textSpellings,
  unknown: () => undefined,
}

/** The time, the day or the instant a rule's text names, as the engine writes it. */
const clockSpellings = (text: string): readonly string[] => {
  const kind = /[T ]/.test(text.trim()) ? 'instant' : 'day'
  const [moment] = momentSpellings(kind, text) ?? []
  if (moment === undefined) return timeSpellings(text) ?? []
  return MOMENT_TEXT.test(moment) ? [withoutClosingZeros(moment)] : []
}

/**
 * The values a rule's text asks for of a value read as a text: the text, then
 * the number, the time or the day it names as the engine writes them. The number
 * is one the database keeps as a number, so `007` is `7` but not the text `'7'`;
 * one too long for its digits to be kept is compared as it is written.
 * The words true and false ask for the engine's own yes and no, read as 1 and 0,
 * `'1'` and `'0'` in a text column.
 */
const wordSpellings = (written: string): readonly Scalar[] => {
  const text = withoutClosingZeros(written)
  const word = text.toLowerCase()
  return [
    text,
    ...(only(askedNumberOf(text)) ?? []),
    ...clockSpellings(text),
    ...(word === 'true' ? [word, 1, '1'] : []),
    ...(word === 'false' ? [word, 0, '0'] : []),
  ]
}

const yesOrNoSpellings = (value: boolean): readonly Scalar[] =>
  value ? [1, ...YES_TEXTS] : [0, ...NO_TEXTS]

const readTextSpellings = (value: unknown): readonly Scalar[] | undefined => {
  if (typeof value === 'boolean') return yesOrNoSpellings(value)
  const isText = typeof value === 'string' || typeof value === 'number'
  return isText ? wordSpellings(String(value)) : undefined
}

/** The values a rule asks for of a value read before it is compared. */
const readSpellings = (kind: ComparedKind, value: unknown): readonly Scalar[] | undefined => {
  if (kind === 'number') return only(askedNumberOf(value))
  if (kind === 'text') return readTextSpellings(value)
  if (kind === 'day') return momentSpellings(kind, value)?.slice(0, 1)
  if (kind !== 'yes-no') return SPELLINGS[kind](value)?.map((one) => withoutClosingZeros(`${one}`))
  const asked = checkboxLiteralOf(value)
  return asked === undefined ? undefined : yesOrNoSpellings(asked)
}

/** The kind one value of a rule asks for: a day written with a time asks for none. */
const kindWritten = (value: unknown): ComparedKind => {
  if (typeof value === 'number') return 'number'
  if (typeof value === 'boolean') return 'yes-no'
  const writesATime = typeof value === 'string' && /[T ]/.test(value.trim())
  return writesATime && momentSpellings('instant', value) !== undefined ? 'unknown' : 'text'
}

/** The kind a rule is compared as, and whether the field's value is read as it first. */
const comparedKindOf = (
  ruled: RuledKind,
  value: unknown
): { readonly kind: ComparedKind; readonly isRead: boolean } => {
  if (ruled === 'undeclared') {
    const written = (Array.isArray(value) ? value : [value]).map(kindWritten)
    const kinds = [...new Set(written.filter((kind) => kind !== 'unknown'))]
    return { kind: kinds.length === 1 ? (kinds[0] ?? 'unknown') : 'unknown', isRead: true }
  }
  return ruled.startsWith('read:')
    ? { kind: ruled.slice('read:'.length) as StoredKind, isRead: true }
    : { kind: ruled as ComparedKind, isRead: false }
}

/** The clause asking for `values`: one is compared, several are listed. */
export const clauseOf = (operator: string, values: readonly Scalar[]): WorkedOutClause => {
  const [first] = values
  if (operator === 'in' || first === undefined || values.length > 1) {
    return { operator: operator === 'neq' ? 'notIn' : 'in', value: values }
  }
  return { operator: operator === 'eq' ? 'equals' : 'notEquals', value: first }
}

/** What a kind other than a yes or no is read as: a time of day is a text. */
const READ_AS: Readonly<Record<Exclude<ComparedKind, 'yes-no'>, ReadAs>> = {
  ...{ number: 'number', day: 'day', instant: 'instant' },
  ...{ time: 'text', text: 'text', unknown: 'text' },
}

/** The clause of a value read before it is compared. */
const readClauseOf = (
  kind: ComparedKind,
  operator: string,
  values: readonly Scalar[]
): WorkedOutClause => {
  if (kind !== 'yes-no') return { ...clauseOf(operator, values), readAs: READ_AS[kind] }
  // What is not yes is no only when it reads as one of the two.
  const asked = operator === 'neq' ? yesOrNoSpellings(!values.includes(1)) : values
  return { operator: 'in', value: asked, readAs: 'text' }
}

/**
 * The rule as a list asks it of the database, or `undefined` when it admits no
 * row: a value that cannot be read as the kind, no such value left in a list,
 * or a list compared with `eq` or `neq`.
 */
export const projectWorkedOut = (
  ruled: RuledKind,
  operator: string,
  value: unknown
): WorkedOutClause | undefined => {
  if (operator !== 'eq' && operator !== 'neq' && operator !== 'in') return undefined
  if (Array.isArray(value) && operator !== 'in') return undefined
  const { kind, isRead } = comparedKindOf(ruled, value)
  const asked: readonly unknown[] = Array.isArray(value) ? value : [value]
  const isAsked = (entry: unknown) => ruled !== 'undeclared' || kindWritten(entry) !== 'unknown'
  const read = asked
    .filter(isAsked)
    .map((entry) => (isRead ? readSpellings(kind, entry) : SPELLINGS[kind](entry)))
  const values = [...new Set(read.flatMap((one) => one ?? []))]
  if (values.length === 0 && asked.length > 0) return undefined
  return isRead ? readClauseOf(kind, operator, values) : clauseOf(operator, values)
}

/** A stored number: PostgreSQL hands a decimal back as its text. */
const storedNumberOf = (kind: ComparedKind, stored: unknown): Scalar | undefined => {
  if (typeof stored === 'number' || typeof stored === 'bigint') {
    const numeric = Number(stored)
    return kind === 'yes-no' ? (checkboxLiteralOf(numeric) ?? numeric) : numeric
  }
  return kind === 'number' ? numberOf(stored) : undefined
}

/** A stored `Date`, which only a day or an instant is compared with. */
const storedMomentOf = (kind: ComparedKind, stored: Readonly<Date>): string | undefined => {
  if (kind !== 'day' && kind !== 'instant') return undefined
  // PostgreSQL decodes a day at midnight UTC: any other moment is no day.
  const instant = String(readDriverValue(stored, false))
  return kind === 'day' && instant.endsWith('T00:00:00.000Z') ? instant.slice(0, 10) : instant
}

/**
 * A stored value as its database compares it, or `undefined` for one no rule
 * compares: only the shapes a driver gives a value are undone. PostgreSQL alone
 * hands back a boolean or a `Date`, and compares it with no other kind.
 */
export const storedOf = (kind: ComparedKind, stored: unknown): Scalar | undefined => {
  if (stored instanceof Date) return storedMomentOf(kind, stored)
  if (typeof stored === 'boolean') return kind === 'yes-no' ? stored : undefined
  return storedNumberOf(kind, stored) ?? (typeof stored === 'string' ? stored : undefined)
}

/**
 * A number, or `undefined` for one without end or that is none: PostgreSQL's
 * driver gives a day without end as such a number too. No reader is given it.
 */
const finiteOf = (stored: number | bigint): number | undefined =>
  Number.isFinite(Number(stored)) ? Number(stored) : undefined

/**
 * A present value as the text it is compared by, or as a number: a yes or no is
 * 1 or 0, and a list or a document, which no text of a rule names, is no number.
 */
const spelledOf = (stored: unknown): string | number | undefined => {
  if (stored === null || stored === undefined) return undefined
  if (typeof stored === 'number') return finiteOf(stored)
  if (typeof stored === 'boolean') return Number(stored)
  const value = readDriverValue(stored, false)
  return typeof value === 'object' ? Number.NaN : withoutClosingZeros(String(value))
}

/**
 * A stored value read before it is compared, as the database reads it, or
 * `undefined` for one that does not read as `readAs`.
 */
const readStored = (readAs: ReadAs, stored: unknown): Scalar | undefined => {
  if (readAs === 'number') {
    if (typeof stored === 'number' || typeof stored === 'bigint') return finiteOf(stored)
    return typeof stored === 'string' && NUMBER_TEXT.test(stored) ? Number(stored) : undefined
  }
  const spelled = spelledOf(stored)
  if (readAs === 'text') return spelled
  if (typeof spelled !== 'string' || !MOMENT_TEXT.test(spelled)) return undefined
  return readAs === 'day' ? spelled.slice(0, 10) : spelled
}

/** A decimal's text holding a digit other than zero after the point. */
const HOLDS_A_FRACTION = /\.\d*[1-9]/

/**
 * Whether a stored decimal is only NEAR the whole numbers asked: PostgreSQL
 * compares it with them digit for digit (`0.99999999999999999999` is not `1`),
 * where reading its text as a number would round it to one of them.
 */
const isNearWholeNumbers = (stored: unknown, values: readonly Scalar[]): boolean =>
  typeof stored === 'string' && HOLDS_A_FRACTION.test(stored) && values.every(Number.isInteger)

/** Whether `held`, a `stored` value read as its database compares it, is one the clause asks for. */
export const satisfiesClause = (
  clause: WorkedOutClause,
  held: Scalar | undefined,
  stored: unknown
): boolean => {
  if (held === undefined) return false
  const values = [clause.value].flat() as readonly Scalar[]
  const isNear = typeof held === 'number' && clause.readAs === undefined
  const equals = values.includes(held) && !(isNear && isNearWholeNumbers(stored, values))
  return equals !== (clause.operator === 'notEquals' || clause.operator === 'notIn')
}

/** Whether one record's `stored` value satisfies the rule, as the list answers it. */
export const matchesWorkedOut = (
  ruled: RuledKind,
  operator: string,
  stored: unknown,
  value: unknown
): boolean => {
  const clause = projectWorkedOut(ruled, operator, value)
  if (clause === undefined) return false
  const { kind } = comparedKindOf(ruled, value)
  const { readAs } = clause
  const held = readAs === undefined ? storedOf(kind, stored) : readStored(readAs, stored)
  return satisfiesClause(clause, held, stored)
}
