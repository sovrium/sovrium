/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { BaseFieldSchema } from '../base-field'
import { MomentDisplayFields } from './moment-display-fields'

/**
 * DateTime Field
 *
 * Stores timezone-aware timestamps (PostgreSQL TIMESTAMPTZ).
 * Used for event times, deadlines, and appointments.
 * Returns ISO 8601 format in API responses.
 *
 * @example
 * ```typescript
 * const field = {
 *   id: 1,
 *   name: 'starts_at',
 *   type: 'datetime',
 *   required: true,
 *   timezone: 'UTC'
 * }
 * ```
 */
export const DateTimeFieldSchema = BaseFieldSchema.pipe(
  Schema.fieldsAssign({
    type: Schema.Literal('datetime').pipe(
      Schema.annotate({
        description: "Constant value 'datetime' for type discrimination in discriminated unions",
      })
    ),
    ...MomentDisplayFields,
    timezone: Schema.optional(
      Schema.String.pipe(
        Schema.annotate({
          description: 'Timezone for datetime values',
          examples: ['UTC', 'America/New_York', 'Europe/London'],
        })
      )
    ),
    default: Schema.optional(
      Schema.String.pipe(
        Schema.annotate({
          description:
            "Default datetime value: an ISO 8601 instant, or a date and time written in the field's `format` (or `dateFormat` preset), which is stored as the instant it names. `now` (or `$now`) is filled by the server when the record is written; a sheet leaves the field empty until then. `today` (or `$today`) is the start of the day the record is written. Any other text is kept as written, and `sovrium validate` and the start warn of it.",
          examples: ['2025-01-01T00:00:00Z', 'now', '$now', 'today'],
        })
      )
    ),
  }),
  Schema.annotate({
    title: 'DateTime Field',
    description:
      'Stores timezone-aware timestamps. Used for event times, deadlines, and appointments with ISO 8601 format.',
    examples: [
      {
        id: 1,
        name: 'starts_at',
        type: 'datetime',
        required: true,
        timezone: 'UTC',
      },
    ],
  })
)

export type DateTimeField = Schema.Schema.Type<typeof DateTimeFieldSchema>
