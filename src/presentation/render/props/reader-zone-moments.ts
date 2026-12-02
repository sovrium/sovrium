/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { ReaderZoneReading } from './record-value-format'

/**
 * The key a page record carries its `timeZone: local` moments under, by field
 * name: the instant, its recipe and the page language, so a TEXT site writing
 * that field can wrap it in the element the browser writes again in its reader's
 * zone (`resolve/reader-zone-substitution.ts`). Absent when no such field holds
 * a value, so a record of any other table is unchanged.
 */
export const READER_ZONE_KEY = '_readerZone'

/** A `timeZone: local` moment a text site may wrap: how it reads, and in which language. */
export interface ReaderZoneMoment extends ReaderZoneReading {
  readonly locale: string
}

/**
 * The `timeZone: local` moments of one stored record, each read by `readingOf`
 * (a record-field's own reading, `readerZoneReadingOf`), or `undefined` when
 * none of its local fields holds a value.
 */
export const readerZoneMomentsOf = (
  stored: Readonly<Record<string, unknown>>,
  fields: readonly { readonly name: string }[],
  locale: string,
  readingOf: (value: unknown, fieldName: string) => ReaderZoneReading | undefined
): Readonly<Record<string, ReaderZoneMoment>> | undefined => {
  const moments = fields.flatMap((field): readonly [string, ReaderZoneMoment][] => {
    if ((field as { readonly timeZone?: unknown }).timeZone !== 'local') return []
    const reading = readingOf(stored[field.name], field.name)
    return reading === undefined ? [] : [[field.name, { ...reading, locale }]]
  })
  return moments.length === 0 ? undefined : Object.fromEntries(moments)
}
