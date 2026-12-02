/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { BaseFieldSchema } from '../base-field'

/**
 * Date Field
 *
 * Stores date and optionally time values.
 * Supports custom date formats, timezone configuration, and time inclusion.
 * Can be marked as required or unique for efficient date-based queries.
 *
 * @example
 * ```typescript
 * const field = {
 *   id: 1,
 *   name: 'due_date',
 *   type: 'date',
 *   required: true,
 *   format: 'YYYY-MM-DD',
 *   includeTime: false
 * }
 * ```
 */
export const DateFieldSchema = BaseFieldSchema.pipe(
  Schema.fieldsAssign({
    type: Schema.Literal('date').pipe(
      Schema.annotate({
        description: "Constant value 'date' for type discrimination in discriminated unions",
      })
    ),
    format: Schema.optional(
      Schema.String.pipe(
        Schema.annotate({
          description: 'Date format string',
          examples: ['YYYY-MM-DD', 'MM/DD/YYYY', 'DD-MM-YYYY'],
        })
      )
    ),
    dateFormat: Schema.optional(
      Schema.Literals(['US', 'European', 'ISO']).pipe(
        Schema.annotate({
          description: 'Date display format preset',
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
          description: 'Time display format (12-hour with AM/PM or 24-hour)',
          examples: ['12-hour', '24-hour'],
        })
      )
    ),
    includeTime: Schema.optional(
      Schema.Boolean.annotate({
        description: 'Stores a time alongside the date and offers a time picker when editing.',
      })
    ),
    timezone: Schema.optional(
      Schema.String.pipe(
        Schema.annotate({
          description: 'Timezone for datetime fields',
          examples: ['UTC', 'America/New_York', 'Europe/London'],
        })
      )
    ),
    timeZone: Schema.optional(
      Schema.Union([Schema.Literal('local'), Schema.String]).pipe(
        Schema.annotate({
          description: 'Timezone setting (specific timezone or "local" for browser timezone)',
          examples: ['local', 'America/New_York', 'Europe/Paris'],
        })
      )
    ),
    default: Schema.optional(
      Schema.String.annotate({
        description:
          "Date a new record starts on: an ISO date, or a date written in the field's `format` (or `dateFormat` preset), which is stored as the date it names. `now` and `today` (or `$now` and `$today`) are filled by the server when the record is written; a sheet leaves the field empty until then. Any other text is kept as written, and `sovrium validate` and the start warn of it.",
      })
    ),
  }),
  Schema.annotate({
    title: 'Date Field',
    description:
      'Stores date and optionally time values. Supports custom formats, timezones, and time inclusion.',
    examples: [
      {
        id: 1,
        name: 'due_date',
        type: 'date',
        required: true,
        format: 'YYYY-MM-DD',
        includeTime: false,
      },
    ],
  })
)

export type DateField = Schema.Schema.Type<typeof DateFieldSchema>
