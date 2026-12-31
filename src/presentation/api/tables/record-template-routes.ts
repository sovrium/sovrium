/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `POST /api/internal/tables/templates-due` — run the repeating record
 * templates whose cron names the minute `at`, and answer
 * `{ created: { "<table>.<template>": "<id>" } }`.
 *
 * The scheduler runs the same program once a minute on its own
 * (`register-record-templates.ts`); this route exists so a test can run a
 * minute deterministically. It is gated exactly like the retention sweep's
 * (`table-retention-routes.ts`): without a matching `X-Internal-Scheduler-Token`
 * — and always, when `INTERNAL_SCHEDULER_TOKEN` is unset, which is the
 * production posture — it answers 404 as if it did not exist.
 */

import { Effect } from 'effect'
import { runDueTemplates } from '@/application/use-cases/tables/record-template-programs'
import {
  templatesDueRequestSchema,
  templatesDueResponseSchema,
} from '@/domain/models/api/tables/record-templates'
import { validateRequest } from '@/presentation/api/runtime'
import {
  internalSchedulerNotFound,
  isInternalSchedulerRequest,
} from '@/presentation/api/runtime/internal-scheduler-gate'
import { respondWith, runHandlerEffect } from '@/presentation/api/runtime/run-effect'
import type { App } from '@/domain/models/app'
import type { Context, Hono } from 'hono'

/** Run one minute of the repeating templates; answers the records created. */
async function handleTemplatesDue(c: Context, app: App): Promise<Response> {
  if (!isInternalSchedulerRequest(c)) return internalSchedulerNotFound(c)
  const parsed = await validateRequest(c, templatesDueRequestSchema)
  if (!parsed.success) return parsed.response
  const at = new Date(parsed.data.at)
  return runHandlerEffect(
    c,
    respondWith(
      c,
      runDueTemplates(app, at).pipe(Effect.map((created) => ({ created }))),
      templatesDueResponseSchema
    )
  )
}

/**
 * Chain the repeating-template trigger route onto a Hono app. Registered
 * without a session requirement: the scheduler token IS the gate.
 */
export function chainRecordTemplateRoutes(honoApp: Hono, app: App): void {
  honoApp.post('/api/internal/tables/templates-due', (c) => handleTemplatesDue(c, app))
}
