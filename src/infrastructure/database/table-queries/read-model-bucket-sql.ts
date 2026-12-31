/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The bucket a date falls in, as `YYYY-MM-DD` text of the bucket's first day,
 * alike on PostgreSQL and SQLite.
 *
 * A date-time is cut at midnight in the zone the plan names, never in the
 * database session's: PostgreSQL reads the instant `AT TIME ZONE` the zone
 * (bound as a value); SQLite, which has no zone database, shifts the stored
 * instant by the zone's offset at that instant, read from the zone's offset
 * transitions (computed once per zone from the runtime's own zone data and
 * bound as one JSON value). A plain date has no zone and is cut as stored. A
 * week starts on Monday on both engines.
 */

import { sql, type SQL } from 'drizzle-orm'
import { canonicalZoneOf, zoneOffsetMs } from '@/domain/kernel/format/icalendar-zones'
import type { ReadModelBucket } from '@/application/ports/repositories/tables/read-model-query-repository'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

/** PostgreSQL's names of the periods, as constant text: a period is a keyword, never a value. */
const PG_PERIODS: Readonly<Record<ReadModelBucket, SQL>> = {
  day: sql`'day'`,
  week: sql`'week'`,
  month: sql`'month'`,
  quarter: sql`'quarter'`,
  year: sql`'year'`,
}

const MINUTE_MS = 60_000
const WEEK_MS = 7 * 24 * 60 * MINUTE_MS
const FIRST_SCANNED = Date.UTC(1970, 0, 1)
const LAST_SCANNED = Date.UTC(2100, 0, 1)
/** The start of the first offset: earlier than any instant a record holds. */
const BEFORE_EVERYTHING = -62_135_596_800

/** The offset of `zone` at `epochMs`, in whole minutes. */
const offsetMinutes = (epochMs: number, zone: string): number =>
  Math.round(zoneOffsetMs(epochMs, zone) / MINUTE_MS)

/** The minute an offset change between `from` (old offset) and `to` happens at. */
const changeAt = (from: number, to: number, zone: string, before: number): number => {
  let low = from
  let high = to
  while (high - low > MINUTE_MS) {
    const middle = low + Math.floor((high - low) / 2 / MINUTE_MS) * MINUTE_MS
    if (offsetMinutes(middle, zone) === before) low = middle
    else high = middle
  }
  return high
}

const TRANSITIONS = new Map<string, readonly (readonly [number, number])[]>()

/**
 * Each offset `zone` takes, from the second (Unix time) it starts, 1970 to
 * 2100 scanned week by week, then each change found to the minute. Computed
 * once per zone and kept: a zone's rules do not change while the process runs.
 */
export const zoneTransitions = (zone: string): readonly (readonly [number, number])[] => {
  const kept = TRANSITIONS.get(zone)
  if (kept !== undefined) return kept
  const first = offsetMinutes(FIRST_SCANNED, zone)
  const weeks = Math.ceil((LAST_SCANNED - FIRST_SCANNED) / WEEK_MS)
  const found = Array.from({ length: weeks }, (_, week) => FIRST_SCANNED + week * WEEK_MS).reduce<
    readonly (readonly [number, number])[]
  >(
    (transitions, at) => {
      const previous = transitions.at(-1)?.[1] ?? first
      const next = offsetMinutes(at + WEEK_MS, zone)
      if (next === previous) return transitions
      const change = changeAt(at, at + WEEK_MS, zone, previous)
      return [...transitions, [Math.floor(change / 1000), offsetMinutes(change, zone)] as const]
    },
    [[BEFORE_EVERYTHING, first]]
  )
  TRANSITIONS.set(zone, found)
  return found
}

/**
 * A stored instant read on SQLite as the wall clock of `zone`, as
 * `YYYY-MM-DD HH:MM:SS`. `value` must be qualified: the transitions' own
 * columns are named `key` and `value`.
 */
const sqliteWallClock = (value: SQL, zone: string): SQL => {
  const transitions = zoneTransitions(zone)
  const [only] = transitions
  if (transitions.length === 1 && only !== undefined) {
    return sql`datetime(${value}, ${`${only[1] >= 0 ? '+' : ''}${String(only[1])} minutes`})`
  }
  const at = sql`CAST(strftime('%s', ${value}) AS INTEGER)`
  const zoneRow = (name: string): SQL => sql`${sql.identifier('__rm_tz')}.${sql.identifier(name)}`
  const offset = sql`(SELECT json_extract(${zoneRow('value')}, '$[1]') FROM json_each(${JSON.stringify(transitions)}) AS ${sql.identifier('__rm_tz')} WHERE json_extract(${zoneRow('value')}, '$[0]') <= ${at} ORDER BY ${zoneRow('key')} DESC LIMIT 1)`
  return sql`datetime(${value}, printf('%+d minutes', ${offset}))`
}

/** The day, month, year, Monday-started week or quarter of a SQLite date or date-time text. */
const sqliteBucket = (value: SQL, bucket: ReadModelBucket): SQL => {
  if (bucket === 'day') return sql`date(${value})`
  if (bucket === 'month') return sql`strftime('%Y-%m-01', ${value})`
  if (bucket === 'year') return sql`strftime('%Y-01-01', ${value})`
  if (bucket === 'week') return sql`date(${value}, '-6 days', 'weekday 1')`
  return sql`strftime('%Y-', ${value}) || CASE WHEN CAST(strftime('%m', ${value}) AS INTEGER) <= 3 THEN '01' WHEN CAST(strftime('%m', ${value}) AS INTEGER) <= 6 THEN '04' WHEN CAST(strftime('%m', ${value}) AS INTEGER) <= 9 THEN '07' ELSE '10' END || '-01'`
}

/**
 * The bucket `value` falls in: a date-time (`zone` given) at the wall clock of
 * that zone, a date as stored. A zone the runtime does not know reads as UTC.
 */
export const bucketOf = (
  dialect: DatabaseDialect,
  value: SQL,
  bucket: ReadModelBucket,
  zone: string | undefined
): SQL => {
  const canonical = zone === undefined ? undefined : (canonicalZoneOf(zone) ?? 'UTC')
  if (dialect === 'postgres') {
    const moment =
      canonical === undefined ? sql`${value}::timestamp` : sql`(${value} AT TIME ZONE ${canonical})`
    return sql`to_char(date_trunc(${PG_PERIODS[bucket]}, ${moment}), 'YYYY-MM-DD')`
  }
  return sqliteBucket(canonical === undefined ? value : sqliteWallClock(value, canonical), bucket)
}
