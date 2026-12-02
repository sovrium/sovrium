/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Resume, once at start-up and in the background, the AI-field refinements a
 * stopped server left owed: every field a write marked `pending` whose
 * refinement never ran (`resume-refinements.ts`). It belongs to the
 * scheduler's scope, so a server that stops mid-sweep interrupts it; the
 * fields it had not reached stay marked and are resumed at the next start.
 * On PostgreSQL the notification listener opens once per start, so this is
 * also the pass that follows the listener opening again.
 *
 * Registered only when the app declares an AI-compute field.
 */

import { Effect } from 'effect'
import { CronScheduler } from '@/application/ports/services/cron-scheduler'
import { resumePendingRefinements } from '@/application/use-cases/ai/resume-refinements'
import { isAiComputeFieldType } from '@/domain/models/app/tables/fields/field-types/ai/ai-field-types'
import { logDebug, logError, logInfo } from '@/infrastructure/logging/logger'
import type { AiComputeStatusRepository } from '@/application/ports/repositories/ai/ai-compute-status-repository'
import type { AiService } from '@/application/ports/services/ai-service'
import type { RefinementPacing } from '@/application/ports/services/refinement-pacing'
import type { App } from '@/domain/models/app'

/** The id the start-up pass's failures are logged under. */
const RESUME_JOB_ID = 'ai-refinement-resume-boot'

export const registerRefinementResume = (
  app: App
): Effect.Effect<
  undefined,
  never,
  CronScheduler | AiService | AiComputeStatusRepository | RefinementPacing
> =>
  Effect.gen(function* () {
    const declaresAiField = (app.tables ?? []).some((table) =>
      table.fields.some((field) => isAiComputeFieldType(field.type))
    )
    if (!declaresAiField) return undefined
    const services = yield* Effect.context<
      AiService | AiComputeStatusRepository | RefinementPacing
    >()
    const scheduler = yield* CronScheduler
    const pass = resumePendingRefinements(app).pipe(
      Effect.tap((resumed) =>
        Effect.sync(() => {
          const message = `[ai-compute] resumed ${String(resumed)} pending refinement(s) at start-up`
          return resumed === 0 ? logDebug(message) : logInfo(message)
        })
      ),
      Effect.tapCause((cause) =>
        Effect.sync(() => logError('[ai-compute] resuming pending refinements failed', cause))
      ),
      // effect-swallow: logged above; the marks stay pending and the next start resumes them.
      Effect.catchCause(() => Effect.void),
      Effect.asVoid,
      Effect.provide(services)
    )
    yield* scheduler.runOnce(() => pass, { jobId: RESUME_JOB_ID })
    return undefined
  })
