/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, type SQL } from 'drizzle-orm'
import type { GroupInterval } from './crud-group'
import type { Dialect } from '@/infrastructure/database/drizzle/layer'

/**
 * The calendar bucket a grouped read puts a date or a datetime in, on each
 * engine, so a level grouped by `month` names the same buckets on both.
 */

const INTERVALS: ReadonlySet<GroupInterval> = new Set(['day', 'week', 'month', 'quarter', 'year'])

/**
 * PostgreSQL: the bucket's first day, as ISO date text — or, for an hour or a
 * minute, its first UTC instant as an ISO timestamp. The unit is spliced as a
 * literal — it comes from a closed list, checked here — because a bound
 * parameter leaves `date_trunc`'s overload to be guessed.
 */
const pgBucket = (column: Readonly<SQL>, interval: GroupInterval): Readonly<SQL> => {
  if (interval === 'hour') {
    return sql`to_char(date_trunc('hour', ${column} AT TIME ZONE 'UTC'), 'YYYY-MM-DD"T"HH24:00:00.000"Z"')`
  }
  if (interval === 'minute') {
    return sql`to_char(date_trunc('minute', ${column} AT TIME ZONE 'UTC'), 'YYYY-MM-DD"T"HH24:MI:00.000"Z"')`
  }
  const unit = INTERVALS.has(interval) ? interval : 'day'
  // sql-literal: keyword -- `unit` is checked against the closed INTERVALS list above
  return sql`to_char(date_trunc(${sql.raw(`'${unit}'`)}, ${column}), 'YYYY-MM-DD')`
}

/**
 * SQLite: the bucket's first day, as ISO date text (a week starts on Monday, as
 * on PostgreSQL) — or an hour's or a minute's first UTC instant, as stored.
 */
const sqliteBucket = (column: Readonly<SQL>, interval: GroupInterval): Readonly<SQL> => {
  if (interval === 'hour') return sql`strftime('%Y-%m-%dT%H:00:00.000Z', ${column})`
  if (interval === 'minute') return sql`strftime('%Y-%m-%dT%H:%M:00.000Z', ${column})`
  if (interval === 'day') return sql`date(${column})`
  if (interval === 'month') return sql`strftime('%Y-%m-01', ${column})`
  if (interval === 'year') return sql`strftime('%Y-01-01', ${column})`
  if (interval === 'week') {
    return sql`date(${column}, '-' || ((CAST(strftime('%w', ${column}) AS INTEGER) + 6) % 7) || ' days')`
  }
  return sql`printf('%s-%02d-01', strftime('%Y', ${column}), ((CAST(strftime('%m', ${column}) AS INTEGER) - 1) / 3) * 3 + 1)`
}

/** The bucket of `column` under `interval`: its first day, or its first UTC instant. */
export const calendarBucket = (
  dialect: Dialect,
  column: Readonly<SQL>,
  interval: GroupInterval
): Readonly<SQL> =>
  dialect.sql.byEngine({
    sqlite: () => sqliteBucket(column, interval),
    postgres: () => pgBucket(column, interval),
  })()
