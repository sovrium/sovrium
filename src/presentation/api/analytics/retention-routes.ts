/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `POST /api/internal/analytics/retention-due` — run the analytics retention
 * sweep on demand, and answer `{ deleted: <events deleted> }`.
 *
 * The same sweep runs daily at 03:20 on its own
 * (`register-analytics-retention.ts`); this route exists so a test can run it
 * deterministically. It is gated exactly like its siblings
 * (`table-retention-routes.ts`): without a matching `X-Internal-Scheduler-Token`
 * — and always, when `INTERNAL_SCHEDULER_TOKEN` is unset, which is the
 * production posture — it answers 404 as if it did not exist.
 */

import { Effect } from 'effect'
import { purgeOldAnalyticsData } from '@/application/use-cases/analytics/purge-old-data'
import { analyticsRetentionResponseSchema } from '@/domain/models/api/analytics/analytics'
import {
  internalSchedulerNotFound,
  isInternalSchedulerRequest,
} from '@/presentation/api/runtime/internal-scheduler-gate'
import { respondWith, runHandlerEffect } from '@/presentation/api/runtime/run-effect'
import type { Context, Hono } from 'hono'

/** The slice of the analytics route config the sweep reads. */
interface RetentionRouteConfig {
  readonly appName: string
  readonly retentionDays?: number
}

/** Run the sweep once; answers how many events it deleted. */
async function handleRetentionDue(c: Context, config: RetentionRouteConfig): Promise<Response> {
  if (!isInternalSchedulerRequest(c)) return internalSchedulerNotFound(c)
  return runHandlerEffect(
    c,
    respondWith(
      c,
      purgeOldAnalyticsData(config.appName, config.retentionDays).pipe(
        Effect.map((deleted) => ({ deleted }))
      ),
      analyticsRetentionResponseSchema
    )
  )
}

/**
 * Chain the analytics retention trigger route onto a Hono app. Registered
 * without a session requirement: the scheduler token IS the gate.
 */
export function chainAnalyticsRetentionRoute(honoApp: Hono, config: RetentionRouteConfig): Hono {
  return honoApp.post('/api/internal/analytics/retention-due', (c) => handleRetentionDue(c, config))
}
