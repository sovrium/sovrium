/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `refresh.schedule` on a materialized view: recompute the view on its cron, on
 * the server's one `CronScheduler`, read like a cron trigger (five fields, or
 * six with seconds first, in the operator timezone). The scheduler's layer
 * acquires its jobs with `Effect.acquireRelease`, so closing the server's scope
 * stops every recompute; nothing here owns a timer.
 *
 * A recompute that fails keeps the rows the view held (PostgreSQL refreshes in
 * one statement): it is logged with its cause and the next tick tries again.
 * PostgreSQL only: on SQLite the view is a plain view, always current, and
 * nothing is armed.
 */

import { Effect } from 'effect'
import { CronScheduler } from '@/application/ports/services/cron-scheduler'
import { materializedViewsOf, tickDecision } from '@/domain/models/app/tables/views/refresh-service'
import { Database } from '@/infrastructure/database/drizzle/layer'
import { getPgDb } from '@/infrastructure/database/drizzle/portable-db'
import {
  describeRefreshFailure,
  refreshMaterializedView,
} from '@/infrastructure/database/views/materialized-view-refresh'
import { logError, logWarning } from '@/infrastructure/logging/logger'
import { armSweepSchedule } from './arm-sweep-schedule'
import type { App } from '@/domain/models/app'

/**
 * Arm one recompute per materialized view declaring `refresh.schedule`.
 * Yields the armed job ids (a schedule that cannot be armed is logged and
 * left out, never failing the boot).
 */
export const registerMaterializedViewRefreshScheduler = (
  app: App
): Effect.Effect<readonly string[], never, CronScheduler | Database> =>
  Effect.gen(function* () {
    const scheduled = materializedViewsOf(app).filter((view) => view.schedule !== undefined)
    if (scheduled.length === 0) return []
    const database = yield* Database
    if (database.dialect.kind !== 'postgres') return []
    const client = getPgDb(database)
    const scheduler = yield* CronScheduler
    // The views whose recompute runs now: a tick arriving meanwhile is skipped.
    const running = new Set<string>()
    const recompute = (view: (typeof scheduled)[number]) =>
      refreshMaterializedView(client, view).pipe(
        Effect.tapError((error) =>
          Effect.sync(() => logWarning(`[views] ${describeRefreshFailure(error)}`))
        ),
        Effect.tapCause((cause) =>
          Effect.sync(() => logError(`[views] the refresh of "${view.viewId}" failed`, cause))
        ),
        // effect-swallow: logged above; a failed recompute keeps the previous rows, and the next tick tries again.
        Effect.ignoreCause,
        Effect.ensuring(Effect.sync(() => running.delete(view.viewId)))
      )
    const tick = (view: (typeof scheduled)[number]) =>
      Effect.suspend(() => {
        const decision = tickDecision(running, view.viewId)
        if (!decision.run) return Effect.sync(() => logWarning(`[views] ${decision.sentence}`))
        running.add(view.viewId)
        return recompute(view)
      })
    const armed = yield* Effect.forEach(scheduled, (view) =>
      armSweepSchedule(scheduler, {
        cronExpression: view.schedule ?? '',
        jobId: `materialized-view-refresh:${view.tableName}:${view.viewId}`,
        armFailure: `[views] failed to arm the refresh schedule of the materialized view "${view.viewId}"`,
        sweep: tick(view),
      })
    )
    return armed.filter((id): id is string => id !== undefined)
  }).pipe(Effect.withSpan('scheduling.register-materialized-view-refresh'))
