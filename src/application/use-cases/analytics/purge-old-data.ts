/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { RetentionSweeps } from '@/application/ports/services/retention-sweeps'

/**
 * Run the analytics retention sweep once, on demand: the same sweep the daily
 * cron runs. Deletes the events of `appName` (and of the default app name)
 * older than `retentionDays`, 365 when unset, counted in calendar days of the
 * operator timezone. Answers how many events it deleted.
 */
export const purgeOldAnalyticsData = Effect.fn('analytics.purge-old-analytics-data')(function* (
  appName: string,
  retentionDays: number | undefined
) {
  const sweeps = yield* RetentionSweeps
  return yield* sweeps.purgeExpiredAnalyticsEvents(appName, retentionDays)
})
