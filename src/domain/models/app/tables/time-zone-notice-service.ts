/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A field naming a time zone that is not a known IANA zone: its values are
 * shown and grouped in UTC. `sovrium validate` warns about each, and the
 * config still loads; a refusal would stop configs that load today, so it
 * waits for the rule on removing what loads now (warned first, refused no
 * earlier than the next minor release). Pure.
 */

import { canonicalZoneOf } from '@/domain/kernel/format/icalendar-zones'

/** The part of an app this service reads. */
export interface TimeZoneAppShape {
  readonly tables?:
    | ReadonlyArray<{
        readonly name: string
        readonly fields: ReadonlyArray<{ readonly name: string; readonly timeZone?: unknown }>
      }>
    | undefined
}

/** Whether `zone` is a known IANA zone, or `local` (each reader's own). */
export const isKnownTimeZone = (zone: string): boolean =>
  zone === 'local' || canonicalZoneOf(zone) !== undefined

/** One warning per field naming a time zone that is not a known IANA zone. */
export const unknownTimeZoneNotices = (app: TimeZoneAppShape): readonly string[] =>
  (app.tables ?? []).flatMap((table) =>
    table.fields.flatMap((field) =>
      typeof field.timeZone === 'string' && !isKnownTimeZone(field.timeZone)
        ? [
            `Field '${field.name}' of table '${table.name}' names time zone '${field.timeZone}', which is not a known IANA zone: its values are shown and grouped in UTC.`,
          ]
        : []
    )
  )
