/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * When a materialized view is recomputed besides the migration that creates it,
 * and the columns that identify one of its rows.
 *
 * Read only when the view sets `materialized: true`. A view naming its `key` is
 * always recomputed without blocking its readers. On SQLite a materialized view
 * is a plain view and always current, so these keys are accepted and nothing
 * is scheduled.
 */
export const ViewRefreshSchema = Schema.Struct({
  schedule: Schema.optional(
    Schema.String.annotate({
      description:
        'A cron expression on which the view is recomputed, read like a cron trigger: five fields, or six with seconds first, in the operator timezone.',
    }).check(Schema.isMinLength(1))
  ),
  key: Schema.optional(
    Schema.Array(
      Schema.String.annotate({ description: 'One column of the view rows.' }).check(
        Schema.isMinLength(1)
      )
    )
      .annotate({
        description:
          'The columns that identify one row of the view. A unique index is created on them, and every recompute then runs without blocking the people reading the view; a recompute that would give two rows one key fails and keeps the previous rows.',
      })
      .check(Schema.isMinLength(1))
  ),
}).pipe(
  Schema.annotate({
    title: 'Stored view refresh',
    description:
      'When a view that stores its rows (materialized: true) is recomputed besides the migrations that change it: on a schedule, and without blocking its readers once it names its key. sovrium refresh recomputes it on demand.',
    examples: [{ schedule: '0 * * * *', key: ['customer_id'] }],
  })
)

export type ViewRefresh = Schema.Schema.Type<typeof ViewRefreshSchema>
