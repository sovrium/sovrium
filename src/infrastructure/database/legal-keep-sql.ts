/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How a statement asks whether the years of a record kept by law are over, on
 * both engines: the one reading behind the daily sweep of what an erased
 * organisation left, and behind the erasure of an account.
 */

import { sql, type SQL } from 'drizzle-orm'
import { zonedIsoDate, zonedStartOfDayYearsBefore } from '@/domain/kernel/time/zoned-calendar'
import { resolveOperatorTimezone } from '@/infrastructure/process/operator-timezone'
import type { Dialect } from './drizzle/layer'
import type { LegalKeepPlan } from '@/domain/models/app/tables/legal-keep-service'

/**
 * Whether the date `field` holds is `absent`, and whether its years are `over`
 * at `now`: from the first day after them, in the operator's timezone.
 */
export const keptYearsRead = (
  dialect: Dialect,
  { years, compare, field }: Pick<LegalKeepPlan, 'years' | 'compare'> & { readonly field: SQL },
  now: Readonly<Date>
): { readonly absent: SQL; readonly over: SQL } => {
  const zone = resolveOperatorTimezone(process.env)
  const start = zonedStartOfDayYearsBefore(now, zone, years)
  const instant = start.toISOString()
  const day = zonedIsoDate(start, zone)
  if (dialect.kind === 'sqlite') {
    return {
      // SQLite keeps a cleared date as an empty string on some roads: it is no date.
      absent: sql`(${field} IS NULL OR ${field} = '')`,
      over:
        compare === 'day'
          ? sql`date(${field}) < ${day}`
          : sql`julianday(${field}) < julianday(${instant})`,
    }
  }
  return {
    absent: sql`${field} IS NULL`,
    over:
      compare === 'day'
        ? sql`${field} < CAST(${day} AS date)`
        : sql`${field} < CAST(${instant} AS timestamptz)`,
  }
}

/**
 * The records still within their years when an account is erased. One whose
 * date is empty, or cannot be read, is counted from that very day, so it is.
 */
export const isStillKept = (
  dialect: Dialect,
  plan: LegalKeepPlan,
  now: Readonly<Date> = new Date()
): SQL => {
  if (plan.column === undefined) return sql`1 = 1`
  const { absent, over } = keptYearsRead(
    dialect,
    { ...plan, field: sql`${sql.identifier(plan.column)}` },
    now
  )
  return sql`(CASE WHEN NOT ${absent} AND ${over} THEN 0 ELSE 1 END = 1)`
}
