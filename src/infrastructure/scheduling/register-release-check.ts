/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { CronScheduler } from '@/application/ports/services/cron-scheduler'
import { EngineReleases } from '@/application/ports/services/engine-releases'
import { armHourlySweep } from './arm-sweep-schedule'
import type { App } from '@/domain/models/app'

/** Stable scheduler job ids so re-registration (config reload) is idempotent. */
const RELEASE_CHECK_JOB_ID = 'release-check'
const BOOT_CHECK_JOB_ID = 'release-check-boot'

/**
 * Check for a newer engine release and for advisories covering this one: once
 * now, in the background, then a day after the last check, whenever that was.
 *
 * The schedule ticks every HOUR and asks once a DAY: a tick inside the 24
 * hours does nothing. A daily tick would not do. One that woke a moment early
 * would find the day not over and skip to the next one, and a server started
 * at 14:00 would skip its first night tick, so checks would drift to two days
 * apart; an hourly one asks between 24 and 25 hours after the last.
 */
export const registerReleaseCheck = (
  app: App
): Effect.Effect<string | undefined, never, CronScheduler | EngineReleases> =>
  Effect.gen(function* () {
    const { checkWhenDue } = yield* EngineReleases
    const scheduler = yield* CronScheduler
    yield* scheduler.runOnce(() => checkWhenDue, { jobId: BOOT_CHECK_JOB_ID })
    return yield* armHourlySweep(scheduler, app.name, {
      jobId: RELEASE_CHECK_JOB_ID,
      armFailure: '[UPDATE] failed to arm the daily release check',
      sweep: checkWhenDue,
    })
  })
