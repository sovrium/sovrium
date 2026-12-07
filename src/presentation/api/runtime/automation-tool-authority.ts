/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who an AI automation tool admits, judged once for every surface that has to
 * say it: `tools/list` (`api/mcp/`), and the consent screen and connected apps
 * (`api/auth/`), which name the automations a client may start as a person.
 *
 * An automation with a manual trigger is a tool for exactly the accounts the
 * trigger route admits by name ({@link mayStartAutomationByName}: the manual
 * trigger's `requiredRole`, admins when unset, narrowed by
 * `permissions.trigger`), while it is neither switched off in config nor
 * paused by an operator. Pure.
 */

import { isAutomationOperationallyEnabled } from '@/domain/models/app/automations/automation-operational-state'
import { mayStartAutomationByName } from '@/domain/models/app/automations/manual-trigger-role-service'
import type { App } from '@/domain/models/app'
import type { Automation } from '@/domain/models/app/automations'

/**
 * Whether an account whose role the records API sees as `role` is offered the
 * tool of `automation`: it has a manual trigger, it is running (not
 * `enabled: false`, not in `pausedNames`), and the trigger admits the role by
 * name, as `POST /api/automations/:name/trigger` does.
 */
export const automationToolIsOfferedTo = (
  app: App,
  automation: Automation,
  role: string | undefined,
  pausedNames: ReadonlySet<string>
): boolean =>
  isAutomationOperationallyEnabled(automation, pausedNames) &&
  mayStartAutomationByName(automation, app, role)

/** The names of the automations whose tools an account with `role` is offered, in config order. */
export const automationsOfferedTo = (
  app: App,
  role: string | undefined,
  pausedNames: ReadonlySet<string>
): readonly string[] =>
  (app.automations ?? [])
    .filter((automation) => automationToolIsOfferedTo(app, automation, role, pausedNames))
    .map((automation) => automation.name)
