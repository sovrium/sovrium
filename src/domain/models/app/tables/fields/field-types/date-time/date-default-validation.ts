/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { formattedDateDefaultOf, momentDefaultOf } from './moment-default-service'

/** A calendar day or an instant written in ISO 8601, with or without a time and an offset. */
const ISO_DATE =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/

/** Whether a date or datetime `default` names a date: ISO, a moment, or the field's own format. */
const namesADate = (
  field: Readonly<Record<string, unknown>> & { readonly type: string }
): boolean => {
  const value = field['default']
  if (typeof value !== 'string' || value.trim() === '') return true
  if (momentDefaultOf(value) !== undefined) return true
  if (ISO_DATE.test(value.trim()) && !Number.isNaN(Date.parse(value.trim()))) return true
  return formattedDateDefaultOf(field, value) !== undefined
}

/** A table and its fields, as read off the raw config. */
interface RawTable {
  readonly name?: unknown
  readonly fields?: unknown
}

/**
 * One warning per date or datetime field whose `default` names no date: not an
 * ISO date, not a spelling of the moment of writing (`now`, `$now`) or of its
 * day (`today`, `$today`), and not a date written the way the field writes one
 * (its `format`, or its `dateFormat` preset), which is stored as the date it
 * names. Such a default is kept as written, as before, so it never stops a
 * config from loading: `sovrium validate` and the start name the table, the
 * field and the value, and how to write a date.
 */
export const collectDateDefaultWarnings = (
  config: unknown
): readonly { readonly message: string }[] => {
  const tables = (config as { readonly tables?: unknown } | undefined)?.tables
  if (!Array.isArray(tables)) return []
  return (tables as readonly RawTable[]).flatMap((table) => {
    const fields = Array.isArray(table.fields) ? table.fields : []
    return fields.flatMap((field: unknown) => {
      const declared = field as Readonly<Record<string, unknown>>
      const { type, name } = declared
      if ((type !== 'date' && type !== 'datetime') || namesADate({ ...declared, type })) return []
      return [
        {
          message: `Table '${String(table.name)}' field '${String(name)}': default "${String(declared['default'])}" is no date, and is kept as written. Write an ISO date (2027-01-31), a date in the field's format, now or $now for the moment the record is written, or today or $today for its day`,
        },
      ]
    })
  })
}
