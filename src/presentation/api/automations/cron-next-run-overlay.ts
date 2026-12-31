/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Cron, DateTime, Result } from 'effect'
import { resolveOperatorTimezone } from '@/infrastructure/process/operator-timezone'
import type { ProcessEnvShape } from '@/application/ports/services/process-env'

/**
 * For a `cron`-typed trigger, derive a `{ nextRunAt }` overlay (ISO 8601)
 * from the cron expression + timezone using Effect's `Cron` module. Schema
 * validation already guaranteed both fields parse, so the failure branches
 * here are defensive (DST edge cases, future Effect API drift) and silently
 * elided.
 *
 * Returns an empty object for non-cron triggers (and for cron triggers
 * whose parse defensively fails) so callers can spread it unconditionally
 * into the redacted trigger response.
 *
 * The `Cron.parse + zoneMakeNamedUnsafe` triplet is duplicated here, in the
 * domain Schema filter (`cron.ts`), and in `cron-scheduler-live.ts`. Kept
 * inline at each site because the failure contracts diverge: the schema
 * filter wants a string error, the scheduler wants a tagged `CronSchedulerError`
 * that preserves the original throw, and this overlay must absorb failures
 * silently to keep the public listing endpoint response shape stable.
 */
export const computeCronNextRunOverlay = (
  trigger: Readonly<Record<string, unknown>>,
  env: ProcessEnvShape
): Record<string, string> => {
  if (trigger['type'] !== 'cron') return {}
  const expr = String(trigger['expression'])
  // The listing reports the EFFECTIVE zone: the schema carries no default, so
  // an omitted `timezone` is shown as the operator timezone it runs in.
  const tz = String(trigger['timezone'] ?? resolveOperatorTimezone(env))
  const zone = Result.try({
    try: () => DateTime.zoneMakeNamedUnsafe(tz),
    catch: () => undefined,
  })
  if (Result.isFailure(zone)) return {}
  const parsed = Cron.parse(expr, zone.success)
  if (Result.isFailure(parsed)) return {}
  return { timezone: tz, nextRunAt: Cron.next(parsed.success, new Date()).toISOString() }
}
