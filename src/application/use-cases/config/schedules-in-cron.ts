/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { cronExpressionOf } from '@/domain/models/app/automations/trigger/schedule-phrase-service'
import type { App } from '@/domain/models/app'

/**
 * The app with every cron trigger's `expression` in cron syntax: a schedule
 * written in plain English (`every weekday at 9:30am`) is translated once,
 * when the config loads, so every reader of a cron trigger (the scheduler, its
 * next run, the routine classifier, idle exit, the description in words) reads
 * cron and none parses a phrase. An app with no phrase is returned as it is.
 */
export const withSchedulesInCron = (app: App): App => {
  const automations = app.automations ?? []
  const worded = automations.some((automation) =>
    automation.triggers.some(
      (trigger) =>
        trigger.type === 'cron' && cronExpressionOf(trigger.expression) !== trigger.expression
    )
  )
  if (!worded) return app
  return {
    ...app,
    automations: automations.map((automation) => ({
      ...automation,
      triggers: automation.triggers.map((trigger) =>
        trigger.type === 'cron'
          ? { ...trigger, expression: cronExpressionOf(trigger.expression) }
          : trigger
      ),
    })),
  }
}
