/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { organizationRolesHeldBy } from '@/application/use-cases/tables/caller-reach'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import { listAutomationsResponseSchema } from '@/domain/models/api/automations/runs'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import { answerFailures, runHandlerEffect, shapedJson } from '@/presentation/api/runtime/run-effect'
import { automationsListedTo } from './automation-listing-reach'
import { computeCronNextRunOverlay } from './cron-next-run-overlay'
import { redactTriggerSecrets } from './trigger-secret-redaction'
import type { App } from '@/domain/models/app'
import type { Context } from 'hono'

/**
 * Handle GET /api/automations — the automations the caller may act on
 * ({@link automationsListedTo}). Every secret field of a trigger
 * (`auth.*`, `verification.verifyToken`, a top-level `secret`) is replaced by
 * `[redacted]` before it is serialised — see {@link redactTriggerSecrets}.
 */
export function handleListAutomations(c: Context, app: App): Promise<Response> | Response {
  const userId = getSessionContext(c)?.userId
  if (userId === undefined) return answerAutomations(c, app, undefined, [])
  return runHandlerEffect(
    c,
    answerFailures(
      c,
      Effect.gen(function* () {
        const role = yield* getUserRole(userId, app)
        return answerAutomations(c, app, role, yield* organizationRolesHeldBy(userId))
      })
    )
  )
}

/** The listing the caller's role reaches, every secret field replaced. */
const answerAutomations = (
  c: Context,
  app: App,
  role: string | undefined,
  held: readonly string[]
) => {
  const env = requestEnv(c)
  const automations = automationsListedTo(app, role, held).map((automation) => {
    // Every secret field is replaced, `$env.X` reference or literal alike.
    const triggers = automation.triggers.map((entry) => {
      const trigger = entry as Record<string, unknown>
      return { ...redactTriggerSecrets(trigger), ...computeCronNextRunOverlay(trigger, env) }
    })
    // `trigger` is the first entry, as before `triggers` existed.
    return {
      name: automation.name,
      enabled: automation.enabled ?? true,
      trigger: triggers[0],
      triggers,
    }
  })
  return shapedJson(c, automations, listAutomationsResponseSchema)
}
