/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Repeating record templates (`tables[].templates[].repeat`): every minute, on
 * the server's one `CronScheduler`, run the templates whose cron names that
 * minute (`runDueTemplates`). The scheduler's layer acquires its jobs with
 * `Effect.acquireRelease`, so closing the server's scope interrupts a pass in
 * flight. Each run claims its minute in the repeat ledger in the same
 * transaction as its record, so a tick racing the token-gated
 * `POST /api/internal/tables/templates-due`, or a second server on the same
 * database, creates the minute's record once. A minute missed while the
 * server was stopped is not made up: nothing runs at boot.
 *
 * A cron callback carries no requirements, so the services a run reads are
 * captured from the registering fiber and provided to each tick. Registered
 * only when a template repeats.
 */

import { Clock, Effect } from 'effect'
import { CronScheduler } from '@/application/ports/services/cron-scheduler'
import { runDueTemplates } from '@/application/use-cases/tables/record-template-programs'
import { repeatingTemplatesOf } from '@/domain/models/app/tables/templates/record-template-service'
import { logError, logInfo } from '@/infrastructure/logging/logger'
import { armSweepSchedule } from './arm-sweep-schedule'
import type { App } from '@/domain/models/app'

/** Every minute: each run reads its own cron against that minute. */
const TEMPLATES_CRON_EXPRESSION = '* * * * *'

/** Stable scheduler job id so re-registration (config reload) is idempotent. */
const TEMPLATES_JOB_ID = 'record-templates'

type TemplateRunRequirements = Effect.Services<ReturnType<typeof runDueTemplates>>

/** One tick, its records logged, its failure absorbed so the timer re-arms. */
const tickOnce = (app: App): Effect.Effect<void, never, TemplateRunRequirements> =>
  Effect.gen(function* () {
    const at = new Date(yield* Clock.currentTimeMillis)
    const created = yield* runDueTemplates(app, at)
    const keys = Object.keys(created)
    if (keys.length > 0) {
      yield* Effect.sync(() => logInfo(`[record-templates] created ${keys.join(', ')}`))
    }
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[record-templates] repeat tick failed', cause))
    ),
    // effect-swallow: logged above; a failed tick never fails the server, and the timer re-arms in a minute.
    Effect.ignoreCause
  )

export const registerRecordTemplateScheduler = (
  app: App
): Effect.Effect<string | undefined, never, CronScheduler | TemplateRunRequirements> =>
  Effect.gen(function* () {
    if (repeatingTemplatesOf(app).length === 0) return undefined
    const services = yield* Effect.context<TemplateRunRequirements>()
    const scheduler = yield* CronScheduler
    return yield* armSweepSchedule(scheduler, {
      cronExpression: TEMPLATES_CRON_EXPRESSION,
      jobId: TEMPLATES_JOB_ID,
      armFailure: '[record-templates] failed to arm the repeating template tick',
      sweep: tickOnce(app).pipe(Effect.provide(services)),
    })
  }).pipe(Effect.withSpan('scheduling.register-record-templates'))
