/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { type Effect } from 'effect'
import {
  type ExecuteAutomationRunRequirements,
  type RunAutomationError,
  type RunAutomationResult,
} from '@/application/use-cases/automations/run-automation'
import { runCronAutomationOnDemand } from '@/application/use-cases/automations/run-cron-automation'
import { runManualAutomation } from '@/application/use-cases/automations/run-manual-automation'
import { hasTriggerOfType } from '@/domain/models/app/automations/trigger-entries-service'
import type { AutomationPauseRepository } from '@/application/ports/repositories/automations/automation-pause-repository'
import type { SelfCallInheritance } from '@/application/use-cases/automations/run/step-context'
import type { App } from '@/domain/models/app'

/**
 * Select the run program for the `POST /api/automations/:name/trigger`
 * endpoint.
 *
 * A `cron`-triggered automation is invocable ON DEMAND ("run now") here by an
 * authorized operator — it runs the action chain once immediately WITHOUT
 * touching the background schedule, reusing the existing cron runner
 * (`runCronAutomationOnDemand`) and mirroring the manual trigger's auth gate
 * (default 'admin'; anonymous → 404), on a session a passkey opened where the
 * app requires one of its administrators (`signInMethod`). An automation with a manual trigger —
 * among others or alone — routes to the manual path, under that trigger's role.
 */
export function selectTriggerProgram(input: {
  readonly name: string
  readonly app: App
  readonly userRole: string | undefined
  /** How the caller's session was opened: read by the "run now" of a schedule alone. */
  readonly signInMethod?: string | null | undefined
  readonly body: unknown
  readonly userId: string | undefined
  /** Told the run's id once its row lands. */
  readonly onPersisted?: (runId: string) => void
  /** Told once the run holds a slot and runs. */
  readonly onAdmitted?: (runId: string) => void
  /** Told instead of `onPersisted` when no row was recorded: the run never starts. */
  readonly onUnrecorded?: () => void
  /** A start a request the app sent to itself asked for (`selfCallOf`), on either program. */
  readonly selfCall?: SelfCallInheritance
}): Effect.Effect<
  RunAutomationResult,
  RunAutomationError,
  ExecuteAutomationRunRequirements | AutomationPauseRepository
> {
  const { name, app, userRole, body, userId, onPersisted, onAdmitted, onUnrecorded } = input
  const { selfCall } = input
  const shared = {
    name,
    app,
    userRole,
    ...(userId !== undefined ? { userId } : {}),
    ...(onPersisted === undefined ? {} : { onPersisted }),
    ...(onAdmitted === undefined ? {} : { onAdmitted }),
    ...(onUnrecorded === undefined ? {} : { onUnrecorded }),
    // The asking run is the relay of either start, whose depths and ledger it shares.
    ...(selfCall === undefined ? {} : { selfCall }),
  }
  // A manual entry answers this endpoint; a "run now" of the schedule only
  // when the automation has a cron entry and no manual one.
  const automation = app.automations?.find((a) => a.name === name)
  const runsNow =
    automation !== undefined &&
    !hasTriggerOfType(automation, 'manual') &&
    hasTriggerOfType(automation, 'cron')
  return runsNow
    ? runCronAutomationOnDemand({
        ...shared,
        signInMethod: input.signInMethod,
        triggerData: { body, type: 'cron', invokedOnDemand: true },
      })
    : runManualAutomation({
        ...shared,
        triggerData: { body },
        byName: true,
      })
}
