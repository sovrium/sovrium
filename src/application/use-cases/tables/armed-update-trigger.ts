/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isAutomationOperationallyEnabled } from '@/domain/models/app/automations/automation-operational-state'
import { listensToRecordEvent } from '@/domain/models/app/automations/record-view-entry-service'
import { triggersOfType } from '@/domain/models/app/automations/trigger-entries-service'
import type { App } from '@/domain/models/app'

/** Whether a live (not paused) record-update automation targets this table. */
export function hasArmedUpdateTrigger(
  { app, tableName }: { readonly app: App; readonly tableName: string },
  pausedNames: ReadonlySet<string>
): boolean {
  return (app.automations ?? []).some(
    (automation) =>
      isAutomationOperationallyEnabled(automation, pausedNames) &&
      triggersOfType(automation, 'record').some(
        (trigger) => trigger.table === tableName && listensToRecordEvent(trigger, 'update')
      )
  )
}
