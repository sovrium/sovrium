/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'

/**
 * The windows a records list answers beside its rows: how many groups a
 * bounded grouping holds, and the days a day-window read counted.
 */

/** With `groupLimit`: how many groups the first level holds. */
export const groupTotalSchema = Schema.Int.annotate({
  description: 'With groupLimit: how many groups the first level holds, before the limit',
}).pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0)))

/** One day of a day-window read (`?dayField=` with `?days=`), as the database counted it. */
export const dayFigureSchema = Schema.Struct({
  day: Schema.String.annotate({ description: 'The day, `YYYY-MM-DD`' }),
  count: Schema.Int.annotate({
    description: 'Every record covering the day that the caller may read',
  }).pipe(Schema.check(Schema.isGreaterThanOrEqualTo(0))),
  ids: Schema.Array(Schema.Union([Schema.String, Schema.Finite])).annotate({
    description: 'The ids of the answered records covering the day',
  }),
})

/** With `dayField` and `days`: each day holding a record. */
export const dayFiguresSchema = Schema.Array(dayFigureSchema).annotate({
  description: 'With dayField and days: each day holding a record, counted by the database',
})
