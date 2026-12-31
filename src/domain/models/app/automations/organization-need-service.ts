/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  belongsToOrganizations,
  isOrganizationReference,
  servesOrganizations,
} from '../auth/organizations-service'
import { requiredManualTriggerRole } from './manual-trigger-role-service'
import { tablesWrittenBy } from './open-trigger-service'
import { stepWalkerOf } from './reachable-steps-service'
import { hasTriggerOfType } from './trigger-entries-service'
import type { App } from '../app'

/**
 * Why an automation can only work inside one customer organisation: a run of it
 * started in none would refuse everybody, or find no record, and print that as
 * a result.
 *
 *  - Whoever starts it must hold a role inside an organisation.
 *  - It reaches records that each belong to one, itself, through a template or
 *    through an automation it calls. A table named by a template may be any.
 *
 * One declaring `organizations: all` reaches the records of them all, and an
 * app serving no organisations has nothing to name.
 */

type Automation = NonNullable<App['automations']>[number]

const quoted = (name: string): string => JSON.stringify(name)

/** The first role inside an organisation a start of the automation asks for. */
const organizationRoleAskedBy = (app: App, automation: Automation): string | undefined => {
  const { trigger } = automation.permissions ?? {}
  const webhookRoles = automation.triggers.map((entry) =>
    entry.type === 'webhook' && isRecord(entry.auth) ? entry.auth['requiredRole'] : undefined
  )
  return [
    ...(hasTriggerOfType(automation, 'manual') ? [requiredManualTriggerRole(automation, app)] : []),
    ...[trigger].flat(),
    ...webhookRoles,
  ].find((role): role is string => typeof role === 'string' && isOrganizationReference(role))
}

/** The first table of customers' records a run of the automation reads or writes. */
const customerTableReachedBy = (app: App, automation: Automation): string | undefined =>
  stepWalkerOf(app)
    .fromAutomation(automation)
    .flatMap(({ step }) => [
      isRecord(step['props']) ? step['props']['table'] : undefined,
      ...tablesWrittenBy({ ...app }, step),
    ])
    .filter((table): table is string => typeof table === 'string')
    .find((table) => table.includes('{{') || belongsToOrganizations(app, table))

/** Why a run of `automation` needs an organisation to work in, or `undefined` when it needs none. */
export const organizationNeedOf = (app: App, automation: Automation): string | undefined => {
  if (!servesOrganizations(app) || automation.organizations === 'all') return undefined
  const role = organizationRoleAskedBy(app, automation)
  if (role !== undefined) return `asks for the role ${quoted(role)}`
  const table = customerTableReachedBy(app, automation)
  if (table === undefined) return undefined
  return table.includes('{{')
    ? 'reaches a table named by a template, which may hold the records of customer organisations'
    : `reaches ${quoted(table)}, which holds the records of customer organisations`
}
