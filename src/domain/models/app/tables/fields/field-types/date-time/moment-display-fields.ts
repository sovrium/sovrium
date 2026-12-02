/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * How a moment reads: the display options a `datetime` field carries, shared
 * with the moments the engine writes itself (`created-at`, `updated-at`,
 * `deleted-at`). One struct, so the four types offer the same options with the
 * same meaning, and a new option reaches all four at once.
 *
 * The legacy lower-case `timezone` of `datetime` is not part of it: it is not
 * extended to the stamp types.
 */
export const MomentDisplayFields = {
  format: Schema.optional(
    Schema.String.pipe(
      Schema.annotate({
        description:
          "A pattern the value is printed with wherever it is shown, in the page language and at the field's timeZone: yyyy, MM, MMM, MMMM, dd, d, HH, mm, ss, EEE, EEEE, and 'quoted' text. It wins over dateFormat and timeFormat. A pattern naming any other letter is refused when the app starts.",
        examples: ['d MMMM yyyy, HH:mm', 'yyyy-MM-dd HH:mm', "HH'h'mm"],
      })
    )
  ),
  dateFormat: Schema.optional(
    Schema.Literals(['US', 'European', 'ISO']).pipe(
      Schema.annotate({
        description:
          'Writes the date as numbers wherever the value is shown: US 11/20/2026, European 20/11/2026, ISO 2026-11-20.',
        examples: ['US', 'European', 'ISO'],
      })
    )
  ),
  weekday: Schema.optional(
    Schema.Literals(['short', 'long']).annotate({
      description:
        'Prints the day of the week before the date wherever the value is shown: `short` reads "Thu 24 Sep 2026", `long` reads "Thursday 24 September 2026", in the page language.',
      examples: ['short', 'long'],
    })
  ),
  timeFormat: Schema.optional(
    Schema.Literals(['12-hour', '24-hour']).pipe(
      Schema.annotate({
        description:
          'The clock the time is shown on wherever the value is shown, including a time-only reading: 12-hour (1:00 PM) or 24-hour (13:00).',
        examples: ['12-hour', '24-hour'],
      })
    )
  ),
  timeZone: Schema.optional(
    Schema.Union([Schema.Literal('local'), Schema.String]).pipe(
      Schema.annotate({
        description:
          "The zone the value is shown in: an IANA zone such as Europe/Paris, or local for each reader's own zone (drawn by the browser).",
        examples: ['local', 'America/New_York', 'Europe/Paris'],
      })
    )
  ),
} as const
