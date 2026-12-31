/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A date or datetime `default` that names a moment rather than a value: the
 * moment a record is written (`now`) or its day (`today`). Each has its
 * spellings, read without regard to case: `now`, `$now` (the record-template
 * spelling), `NOW()` and `CURRENT_TIMESTAMP`; `today`, `$today` and
 * `CURRENT_DATE`. The server fills such a default when the record is written,
 * on every road that leaves the field out, so a record sheet never pre-fills
 * it as text.
 */

import { parseWithTokens } from '@/domain/kernel/format/date-tokens'
import { dayZoneOf } from '@/domain/kernel/time/now-token'
import { zonedIsoDate, zonedStartOfIsoDate } from '@/domain/kernel/time/zoned-calendar'

/** The moment a default names. */
export type MomentDefault = 'now' | 'today'

const MOMENT_SPELLINGS: Readonly<Record<string, MomentDefault>> = {
  now: 'now',
  $now: 'now',
  'now()': 'now',
  current_timestamp: 'now',
  today: 'today',
  $today: 'today',
  current_date: 'today',
}

/** The field types whose `default` may name a moment. */
export const MOMENT_DEFAULT_FIELD_TYPES: ReadonlySet<string> = new Set(['date', 'datetime'])

/** The moment a default spells, or `undefined` when it spells none. */
export const momentDefaultOf = (value: unknown): MomentDefault | undefined =>
  typeof value === 'string' ? MOMENT_SPELLINGS[value.trim().toLowerCase()] : undefined

/** Whether a field's `default` is a moment the server fills (a date or datetime field only). */
export const isMomentDefault = (fieldType: unknown, value: unknown): boolean =>
  typeof fieldType === 'string' &&
  MOMENT_DEFAULT_FIELD_TYPES.has(fieldType) &&
  momentDefaultOf(value) !== undefined

/** The pattern each `dateFormat` preset writes a date with. */
const PRESET_PATTERNS: Readonly<Record<string, string>> = {
  US: 'MM/dd/yyyy',
  European: 'dd/MM/yyyy',
  ISO: 'yyyy-MM-dd',
}

/** A date or datetime field as its default is read: its type and how it writes a date. */
export interface DatedField {
  readonly type: string
  readonly format?: unknown
  readonly dateFormat?: unknown
  readonly timeZone?: unknown
  readonly timezone?: unknown
}

/**
 * The zone a datetime field's clock time is read in: its own `timeZone` (or
 * `timezone`), unless it is `local`, which is the reader's and so no zone a
 * stored default can take; UTC otherwise. A date field is always read in UTC.
 */
const zoneOf = (field: DatedField): string => {
  if (field.type !== 'datetime') return 'UTC'
  const zone = [field.timeZone, field.timezone].find(
    (candidate): candidate is string =>
      typeof candidate === 'string' && candidate !== '' && candidate !== 'local'
  )
  return zone ?? 'UTC'
}

/** The pattern the field writes a date with: its `format`, else its `dateFormat` preset. */
export const writtenPatternOf = (field: DatedField): string | undefined => {
  if (typeof field.format === 'string' && field.format !== '') return field.format
  return typeof field.dateFormat === 'string' ? PRESET_PATTERNS[field.dateFormat] : undefined
}

/**
 * The ISO date (a date field) or instant (a datetime field) a default written
 * the way the field writes a date names, a day written `DD/MM/YYYY` read as
 * that day in ISO form. `undefined` when the field writes no pattern, the default is no
 * text, or the pattern does not read it. A default already ISO is read by the
 * column as it is, and needs no conversion.
 */
export const formattedDateDefaultOf = (field: DatedField, value: unknown): string | undefined => {
  if (!MOMENT_DEFAULT_FIELD_TYPES.has(field.type) || typeof value !== 'string') return undefined
  const pattern = writtenPatternOf(field)
  if (pattern === undefined) return undefined
  const read = parseWithTokens(value.trim(), pattern, { timezone: zoneOf(field) })
  if (!read.ok) return undefined
  const iso = read.value.toISOString()
  return field.type === 'date' ? iso.slice(0, 10) : iso
}

/**
 * The moment a write is made at, as the engine reads it: its clock (the one
 * `SOVRIUM_DEV_CLOCK` pins) and the operator timezone (`SOVRIUM_TIMEZONE`).
 */
export interface WriteMoment {
  readonly now: Readonly<Date>
  readonly zone: string
}

/** A table field as {@link withMomentDefaults} reads it. */
interface DefaultedField {
  readonly name: string
  readonly type: string
  readonly default?: unknown
  readonly timeZone?: unknown
  readonly timezone?: unknown
}

/**
 * The zone a field's day is read in: its own `timeZone` (or `timezone`) when
 * it names a real zone, else the operator timezone (`local`, the reader's
 * browser, and an unknown name fall back to it).
 */
const ownDayZoneOf = (field: DefaultedField, instanceZone: string): string => {
  const declared = [field.timeZone, field.timezone].find(
    (candidate): candidate is string => typeof candidate === 'string' && candidate !== ''
  )
  return dayZoneOf(
    { type: field.type, ...(declared === undefined ? {} : { timeZone: declared }) },
    instanceZone
  )
}

/**
 * The instant the day of `moment` starts in `zone`: its midnight, or the first
 * instant of that calendar day where the zone skips midnight (a day that
 * begins at 01:00 when summer time starts at midnight).
 */
const startOfMomentDay = (moment: WriteMoment, zone: string): string =>
  zonedStartOfIsoDate(zonedIsoDate(moment.now, zone), zone).toISOString()

/**
 * The value a moment default stands for at `moment`: a `date` takes the day of
 * the moment (`today` and `now` alike, since a date holds a day) in the field's
 * own `timeZone`, else the operator timezone; a `datetime` defaulting to `now`
 * takes the instant, and one defaulting to `today` the instant its day starts
 * in its own zone (`timeZone` or `timezone`), else the operator timezone.
 * `undefined` for any other default.
 */
const momentValueOf = (field: DefaultedField, moment: WriteMoment): string | undefined => {
  const named = isMomentDefault(field.type, field.default)
    ? momentDefaultOf(field.default)
    : undefined
  if (named === undefined) return undefined
  if (field.type === 'date') {
    const timeZone = typeof field.timeZone === 'string' ? field.timeZone : undefined
    const zone = dayZoneOf(
      { type: 'date', ...(timeZone === undefined ? {} : { timeZone }) },
      moment.zone
    )
    return zonedIsoDate(moment.now, zone)
  }
  return named === 'now'
    ? moment.now.toISOString()
    : startOfMomentDay(moment, ownDayZoneOf(field, moment.zone))
}

/**
 * A new record's values with every `date` or `datetime` it leaves out whose
 * default names a moment filled by the engine, at `moment`. The database's own
 * default reads its machine's clock and zone; the engine's reads the operator
 * timezone and the engine clock, so a record filed at 10:30 in Auckland is
 * filed on the Auckland day. A value the write names, `null` included, is kept.
 */
export const withMomentDefaults = (
  tableFields: readonly DefaultedField[] | undefined,
  fields: Readonly<Record<string, unknown>>,
  moment: WriteMoment
): Readonly<Record<string, unknown>> => {
  const filled = (tableFields ?? []).flatMap((field) => {
    if (Object.hasOwn(fields, field.name) && fields[field.name] !== undefined) return []
    const value = momentValueOf(field, moment)
    return value === undefined ? [] : [[field.name, value] as const]
  })
  return filled.length === 0 ? fields : { ...fields, ...Object.fromEntries(filled) }
}

/** The fields a row of an upsert writes, given the record it matched (`undefined`: it inserts). */
type UpsertRowDraft = (
  fields: Readonly<Record<string, unknown>>,
  matched: Readonly<Record<string, unknown>> | undefined
) => Readonly<Record<string, unknown>>

/**
 * An upsert's row draft (`draft`, or the row as written) with
 * {@link withMomentDefaults} applied to the rows it inserts, never to the rows
 * it updates: a matched record keeps the day it was filed on. Whether a row
 * inserts is known only once the write has matched it, so the moment is fixed
 * here and the choice is made per row.
 */
export const insertMomentDefaults =
  (
    tableFields: readonly DefaultedField[] | undefined,
    moment: WriteMoment,
    draft?: UpsertRowDraft
  ): UpsertRowDraft =>
  (fields, matched) => {
    const written = draft?.(fields, matched) ?? fields
    return matched === undefined ? withMomentDefaults(tableFields, written, moment) : written
  }
