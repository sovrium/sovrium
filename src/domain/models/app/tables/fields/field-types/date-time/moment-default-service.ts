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
const patternOf = (field: DatedField): string | undefined => {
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
  const pattern = patternOf(field)
  if (pattern === undefined) return undefined
  const read = parseWithTokens(value.trim(), pattern, { timezone: zoneOf(field) })
  if (!read.ok) return undefined
  const iso = read.value.toISOString()
  return field.type === 'date' ? iso.slice(0, 10) : iso
}
