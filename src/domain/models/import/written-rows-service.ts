/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The numbers, the days and the tick boxes of a file, read as the file writes
 * them, before anything judges or stores its rows: everything after sees plain
 * numbers, ISO days and ticked or unticked boxes.
 *
 * A column is written one way from top to bottom, so what one value shows
 * (`12,5`, `24/09/2026`) settles the ones that could be two (`1,250`,
 * `03/04/2026`). A column showing both ways settles nothing. What is still two
 * values is told, never guessed, and so is a word that neither ticks a box nor
 * leaves it unticked.
 *
 * An empty cell is no value, whatever its field: it is set aside, so the field
 * takes its default or nothing, and two of them are never the same value.
 */

import { CHECKBOX_FIELD_TYPES } from '@/domain/models/app/tables/checkbox-literal-service'
import { WHOLE_NUMBER_FIELD_TYPES } from '@/domain/models/app/tables/record-write-values-validation'
import { hasUserDefault } from '@/domain/models/app/tables/required-fields-validation'
import { readBoxText } from './written-box-service'
import { orderOfField, readDayText, type DayOrder } from './written-day-service'
import { readNumberText, type DecimalMark } from './written-number-service'

type Row = Readonly<Record<string, unknown>>

/** A table field as its values are read. */
interface ReadField {
  readonly name: string
  readonly type: string
  readonly format?: unknown
  readonly dateFormat?: unknown
  readonly default?: unknown
}

/** What the rows of a file replace: the records holding the same value in a field. */
export interface ReplacedRecords {
  readonly recognisedBy: string
}

/** How the numbers or the days of one column are written. */
export interface ColumnReading {
  readonly field: string
  readonly as: DecimalMark | DayOrder
}

/** A value that is not read: it is none of its field, or it could be two and nothing settles which. */
export interface UnreadValue {
  readonly row: number
  readonly field: string
  readonly reason: 'invalid' | 'unclear'
}

export interface WrittenRows {
  readonly rows: readonly Row[]
  /** How the columns that show it are written, to read other rows of the same file alike. */
  readonly readings: readonly ColumnReading[]
  readonly unread: readonly UnreadValue[]
}

/** The fields a file can give a number to. */
const NUMBER_TYPES: ReadonlySet<string> = new Set([
  ...WHOLE_NUMBER_FIELD_TYPES,
  'decimal',
  'number',
  'currency',
  'percentage',
])

const DAY_TYPES: ReadonlySet<string> = new Set(['date', 'datetime'])

/** The sentence refusing a value that is not read, for a caller who sent it without a check. */
export const unreadValueMessage = ({ field, reason }: UnreadValue, type: string): string => {
  if (CHECKBOX_FIELD_TYPES.has(type)) return `Field '${field}' must be yes or no`
  const isDay = DAY_TYPES.has(type)
  const what = isDay ? 'a day' : 'a number'
  return reason === 'invalid'
    ? `Field '${field}' must be ${what}, such as ${isDay ? '2026-04-03' : '1250.5'}`
    : `Field '${field}' must be ${what} that can be read one way only, such as ${isDay ? '2026-04-03' : '1250 or 1.25'}`
}

/** What the values of a column show: one way of writing them, both, or neither. */
type Shown<Way extends string> = Way | 'both' | undefined

/** One value once read: as it is to be stored, or why it is not. */
type ReadValue =
  { readonly value: string | boolean } | { readonly reason: UnreadValue['reason'] } | undefined

/** A number or a day once read, always a text. */
type ReadText = Exclude<ReadValue, { readonly value: unknown }> | { readonly value: string }

interface ReadColumn {
  readonly field: string
  readonly as?: ColumnReading['as']
  /** One entry per row; nothing for a value left as it is. */
  readonly values: readonly ReadValue[]
}

const shownBy = <Way extends string>(ways: readonly (Way | undefined)[]): Shown<Way> => {
  const [first, ...more] = new Set(ways.filter((way) => way !== undefined))
  return more.length === 0 ? first : 'both'
}

const oneWay = <Way extends string>(shown: Shown<Way>): Way | undefined =>
  shown === 'both' ? undefined : shown

const textIn = (row: Row, field: string): string | undefined => {
  const value = row[field]
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined
}

/** A number `Number` reads and a person rarely writes: `.5`, `1e3`. */
const plainNumber = (text: string): string | undefined =>
  text !== '' && Number.isFinite(Number(text)) ? String(Number(text)) : undefined

const markShownBy = (text: string): DecimalMark | undefined => {
  const read = readNumberText(text)
  if (read !== undefined) return read.kind === 'one' ? read.shows : undefined
  return text.includes('.') && plainNumber(text) !== undefined ? 'decimal-point' : undefined
}

type TwoNumbers = Extract<NonNullable<ReturnType<typeof readNumberText>>, { kind: 'two' }>

/** The number a column's decimal mark makes of a value that could be two. */
const numberUnder = (read: TwoNumbers, mark: DecimalMark): string =>
  (mark === 'decimal-comma') === (read.mark === ',') ? read.decimals : read.thousands

const settledNumber = (field: ReadField, text: string, mark: Shown<DecimalMark>): ReadText => {
  const read = readNumberText(text)
  if (read === undefined) {
    const plain = plainNumber(text)
    return plain === undefined ? { reason: 'invalid' } : { value: plain }
  }
  if (read.kind === 'one') return { value: read.plain }
  const settled = oneWay(mark)
  if (settled !== undefined) return { value: numberUnder(read, settled) }
  // A whole number has no decimals for the comma to stand before.
  if (read.mark === ',' && WHOLE_NUMBER_FIELD_TYPES.has(field.type))
    return { value: read.thousands }
  // Nothing says otherwise: a point stands before the decimals, as it does everywhere else.
  return read.mark === '.' && mark === undefined ? { value: read.decimals } : { reason: 'unclear' }
}

/** One number of a field: a whole one without the decimals it may be written with, `1 250,00`. */
const readNumber = (field: ReadField, text: string, mark: Shown<DecimalMark>): ReadText => {
  const read = settledNumber(field, text, mark)
  if (read === undefined || 'reason' in read || !WHOLE_NUMBER_FIELD_TYPES.has(field.type)) {
    return read
  }
  return { value: read.value.replace(/\.0+$/, '') }
}

type DayText = NonNullable<ReturnType<typeof readDayText>>

const dayInOrder = (read: DayText, order: DayOrder | undefined): string | undefined => {
  if (order === undefined) return undefined
  return order === 'day-first' ? read.dayFirst : read.monthFirst
}

const readDay = (field: ReadField, text: string, shown: Shown<DayOrder>): ReadValue => {
  const read = readDayText(text)
  if (read === undefined) return undefined
  const [one, ...more] = new Set(
    [read.dayFirst, read.monthFirst].filter((day) => day !== undefined)
  )
  if (one === undefined) return { reason: 'invalid' }
  const order = oneWay(shown) ?? orderOfField(field)
  const value = dayInOrder(read, order) ?? (more.length === 0 ? one : undefined)
  return value === undefined ? { reason: 'unclear' } : { value }
}

const readingOf = <Way extends ColumnReading['as']>(
  given: readonly ColumnReading[],
  field: string,
  ways: readonly Way[]
): Way | undefined => {
  const as = given.find((reading) => reading.field === field)?.as
  return ways.find((way) => way === as)
}

const numbersOf = (
  field: ReadField,
  rows: readonly Row[],
  given: readonly ColumnReading[]
): ReadColumn => {
  const texts = rows.map((row) => {
    const text = textIn(row, field.name)
    return field.type === 'percentage' ? text?.replace(/\s*%$/, '') : text
  })
  const mark: Shown<DecimalMark> =
    readingOf(given, field.name, ['decimal-comma', 'decimal-point']) ??
    shownBy(texts.map((text) => (text === undefined ? undefined : markShownBy(text))))
  const as = oneWay(mark)
  return {
    field: field.name,
    ...(as === undefined ? {} : { as }),
    values: texts.map((text) => (text === undefined ? undefined : readNumber(field, text, mark))),
  }
}

const daysOf = (
  field: ReadField,
  rows: readonly Row[],
  given: readonly ColumnReading[]
): ReadColumn => {
  const texts = rows.map((row) => textIn(row, field.name))
  const order: Shown<DayOrder> =
    readingOf(given, field.name, ['day-first', 'month-first']) ??
    shownBy(texts.map((text) => (text === undefined ? undefined : readDayText(text)?.shows)))
  const as = oneWay(order)
  return {
    field: field.name,
    ...(as === undefined ? {} : { as }),
    values: texts.map((text) => (text === undefined ? undefined : readDay(field, text, order))),
  }
}

/** The boxes a word is written in; a value a script sends ticked or not stands. */
const boxesOf = (field: ReadField, rows: readonly Row[]): ReadColumn => ({
  field: field.name,
  values: rows.map((row) => {
    const text = textIn(row, field.name)
    if (text === undefined) return undefined
    const value = readBoxText(text)
    return value === undefined ? { reason: 'invalid' } : { value }
  }),
})

const columnsOf = (
  fields: readonly ReadField[],
  rows: readonly Row[],
  given: readonly ColumnReading[]
): readonly ReadColumn[] =>
  fields.flatMap((field): readonly ReadColumn[] => {
    if (NUMBER_TYPES.has(field.type)) return [numbersOf(field, rows, given)]
    if (CHECKBOX_FIELD_TYPES.has(field.type)) return [boxesOf(field, rows)]
    return DAY_TYPES.has(field.type) ? [daysOf(field, rows, given)] : []
  })

/**
 * The value an empty cell of `field` gives. None to a new record. A record the
 * row replaces has the field emptied, unless it has a default; the field that
 * recognises the record stays named, and nothing is recognised by it.
 */
const emptied = (
  field: ReadField,
  replaces: ReplacedRecords | undefined
): readonly (readonly [string, null])[] =>
  replaces === undefined || (field.name !== replaces.recognisedBy && hasUserDefault(field))
    ? []
    : // eslint-disable-next-line unicorn/no-null -- an emptied field is written as SQL NULL, where `undefined` would leave it as it was
      [[field.name, null]]

const isEmptyCell = (value: unknown): boolean => typeof value === 'string' && value.trim() === ''

/** `row` without its empty cells, or with what each gives the record it replaces. */
const withoutEmptyCells = (
  fields: ReadonlyMap<string, ReadField>,
  row: Row,
  replaces: ReplacedRecords | undefined
): Row => {
  const isSetAside = (name: string, value: unknown) => isEmptyCell(value) && fields.has(name)
  const entries = Object.entries(row)
  if (!entries.some(([name, value]) => isSetAside(name, value))) return row
  return Object.fromEntries(
    entries.flatMap(([name, value]): readonly (readonly [string, unknown])[] => {
      const field = isSetAside(name, value) ? fields.get(name) : undefined
      return field === undefined ? [[name, value]] : emptied(field, replaces)
    })
  )
}

/** How the rows are read, beside the fields they fill. */
export interface ReadingOptions {
  /** How the whole file writes its columns, when these rows are a part of it. */
  readonly given?: readonly ColumnReading[] | undefined
  /** The records the rows are written over, when they replace any. */
  readonly replaces?: ReplacedRecords | undefined
}

/**
 * Read the numbers, the days and the tick boxes of some rows, their empty
 * cells set aside. A column `given` does not name is settled from these rows
 * alone, and a field the table does not have is not looked at.
 */
export const readWrittenRows = (
  fields: readonly ReadField[],
  rows: readonly Row[],
  { given = [], replaces }: ReadingOptions = {}
): WrittenRows => {
  const columns = columnsOf(fields, rows, given)
  const byName = new Map(fields.map((field) => [field.name, field]))
  return {
    rows: rows.map((written, index) => {
      const row = withoutEmptyCells(byName, written, replaces)
      const read = columns.flatMap(
        ({ field, values }): readonly (readonly [string, string | boolean])[] => {
          const value = values[index]
          return value !== undefined && 'value' in value && value.value !== row[field]
            ? [[field, value.value]]
            : []
        }
      )
      return read.length === 0 ? row : { ...row, ...Object.fromEntries(read) }
    }),
    readings: columns.flatMap(({ field, as }) => (as === undefined ? [] : [{ field, as }])),
    unread: rows.flatMap((_, row) =>
      columns.flatMap(({ field, values }): readonly UnreadValue[] => {
        const value = values[row]
        return value !== undefined && 'reason' in value
          ? [{ row, field, reason: value.reason }]
          : []
      })
    ),
  }
}
