/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, count, inArray, lt } from 'drizzle-orm'
import { zonedInstantDaysBefore } from '@/domain/kernel/time/zoned-calendar'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { analyticsEvents as analyticsEventsPg } from '@/infrastructure/database/drizzle/schema/analytics-events'
import { analyticsEvents as analyticsEventsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/analytics-events'
import {
  RetentionSweepFailure,
  inReadWriteTransaction,
} from '@/infrastructure/database/read-write-sweep'
import { logInfo } from '@/infrastructure/logging/logger'
import { resolveOperatorTimezone } from '@/infrastructure/process/operator-timezone'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

/**
 * The analytics retention EXECUTOR: deletes the analytics events older than
 * `analytics.retentionDays`.
 *
 * It runs from the daily sweep (`register-analytics-retention.ts`) and from its
 * token-gated trigger route, never from a visitor's request: a public beacon or
 * a page view must not pay for a delete over the whole events table.
 *
 * The window is counted in calendar days on the wall clock of the operator
 * timezone (`SOVRIUM_TIMEZONE`, UTC when unset), so a day across a DST change
 * is the 23 or 25 hours a clock shows.
 *
 * The scope is the app's name and the schema default `default` (rows written
 * without a name), as every analytics reader reads them.
 *
 * PHYSICAL delete, per standing rule S5. The rows due are counted, then
 * deleted, in one transaction opened READ WRITE (`read-write-sweep.ts`): the
 * count is the answer, so the delete never sends back every deleted id.
 */

const analyticsEvents = resolveDialectSchema(analyticsEventsPg, analyticsEventsSqlite)

/** How long events are kept when the app sets no `retentionDays`. */
const DEFAULT_ANALYTICS_RETENTION_DAYS = 365

/**
 * Delete the events of `appName` (and of `default`) older than
 * `retentionDays` calendar days before `now`.
 *
 * @returns the number of events deleted.
 */
export async function purgeExpiredAnalyticsEvents(
  database: DatabaseService,
  appName: string,
  retentionDays: number | undefined,
  now: Date = new Date()
): Promise<number> {
  const days = retentionDays ?? DEFAULT_ANALYTICS_RETENTION_DAYS
  const cutoff = zonedInstantDaysBefore(now, resolveOperatorTimezone(process.env), days)
  const expired = and(
    inArray(analyticsEvents.appName, [appName, 'default']),
    lt(analyticsEvents.timestamp, cutoff)
  )
  const deleted = await inReadWriteTransaction(database, async (tx) => {
    const [due] = await tx.select({ n: count() }).from(analyticsEvents).where(expired)
    const attempted = Number(due?.n ?? 0)
    if (attempted === 0) return 0
    try {
      await tx.delete(analyticsEvents).where(expired)
    } catch (cause: unknown) {
      throw new RetentionSweepFailure({ table: 'system.analytics_events', attempted, cause })
    }
    return attempted
  })
  logInfo(
    `[analytics-retention] Deleted ${String(deleted)} analytics event(s) older than ${cutoff.toISOString()}`
  )
  return deleted
}
