/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { validateOrganizationSteps } from './app-organization-step-validation'
import { admitsCustomers, belongsToOrganizations } from './auth/organizations-service'
import { isOpenToEveryone } from './auth/permission-evaluation'
import { isAdminEquivalent } from './auth/roles/role'
import {
  describeThrough,
  stepWalkerOf,
  type ReachedStep,
  type StepWalker,
} from './automations/reachable-steps-service'
import type { App } from './app'

/**
 * Who starts an automation decides whose records it may touch.
 *
 * AN AUTOMATION SERVING EVERY ORGANISATION (`organizations: all`) is the
 * operator's own job. It starts on a schedule, on an event of a record, on a
 * call checking a secret, or by an administrator; never directly by a
 * customer, whose act reaches it through a record she writes. It acts as the
 * system, so `runAs` has nothing to add.
 *
 * EVERY OTHER AUTOMATION runs inside the organisation of whoever or whatever
 * started it. One whose start belongs to none (a schedule, an inbound call or
 * message, a visitor) has no customer record to touch.
 *
 * Neither calls the other: a call would carry a customer's run into every
 * organisation, or the operator's into none.
 *
 * What each step may name is judged by `validateOrganizationSteps`.
 */

type Automation = NonNullable<App['automations']>[number]
type Trigger = Automation['triggers'][number]

const quoted = (name: string): string => JSON.stringify(name)

/** The webhook checks a customer never passes: each compares a secret the operator gave. */
const SECRET_CHECKS: ReadonlySet<string> = new Set(['bearer', 'apiKey', 'hmac', 'basic'])

/** The starts that are never a customer's own hand on the automation. */
const OPERATOR_STARTS: ReadonlySet<string> = new Set([
  'cron',
  'config-applied',
  'automation-failure',
  'automation-call',
  'record',
  'comment',
  'auth',
])

/** Whether an administrator alone passes a declared role; an absent one is not enough. */
const isStaffRole = (app: App, role: unknown): boolean =>
  typeof role === 'string' && isAdminEquivalent(role, app)

/** Why a trigger may not start a job serving every organisation, or `undefined`. */
const directStartOf = (app: App, trigger: Trigger): string | undefined => {
  if (OPERATOR_STARTS.has(trigger.type)) return undefined
  if (trigger.type === 'manual') {
    return isStaffRole(app, trigger.requiredRole)
      ? undefined
      : 'a manual trigger without an administrator role in requiredRole (write requiredRole: admin)'
  }
  if (trigger.type !== 'webhook') return `a trigger of type '${trigger.type}'`
  const { auth }: { readonly auth?: unknown } = trigger
  const type = isRecord(auth) ? String(auth['type']) : 'none'
  if (SECRET_CHECKS.has(type)) return undefined
  if (type === 'session') {
    return isRecord(auth) && isStaffRole(app, auth['requiredRole'])
      ? undefined
      : 'a session webhook without an administrator role in requiredRole'
  }
  return 'a webhook that checks no secret (use auth type bearer, apiKey, hmac or basic)'
}

/** Why a trigger brings no organisation to a run, or `undefined` when it brings one. */
const startWithoutOrganization = (app: App, trigger: Trigger): string | undefined => {
  if (trigger.type === 'record' || trigger.type === 'comment') {
    return belongsToOrganizations(app, trigger.table)
      ? undefined
      : `an event of ${quoted(trigger.table)}, a table shared by every organisation`
  }
  if (trigger.type === 'webhook') {
    const { auth }: { readonly auth?: unknown } = trigger
    return isRecord(auth) && auth['type'] === 'session'
      ? undefined
      : 'an inbound webhook, which no signed-in person sends'
  }
  if (trigger.type === 'form') return openFormStart(app, trigger)
  return NO_ORGANIZATION_STARTS[trigger.type]
}

/** The starts that never belong to one organisation. */
const NO_ORGANIZATION_STARTS: Readonly<Partial<Record<Trigger['type'], string>>> = {
  cron: 'a schedule',
  'config-applied': 'a configuration change',
  'automation-failure': 'the failure of another automation',
  email: 'an inbound message',
  folder: 'a file arriving in a folder',
  auth: 'an account event',
}

function openFormStart(app: App, trigger: Extract<Trigger, { readonly type: 'form' }>) {
  const form = (app.forms ?? []).find((candidate) => candidate.name === trigger.form)
  const require = form?.access?.require
  return form !== undefined && (require === undefined || isOpenToEveryone(require))
    ? `form ${quoted(form.name)}, which a visitor may send`
    : undefined
}

/** What an automation serving every organisation is refused for, its steps apart. */
const instanceJobRefusals = (app: App, automation: Automation): readonly string[] => {
  const at = `Automation ${quoted(automation.name)} serves every organisation (organizations: all)`
  const starts = automation.triggers
    .map((trigger) => directStartOf(app, trigger))
    .filter((reason) => reason !== undefined)
    .map(
      (reason) =>
        `${at}, so a customer may not start it directly: remove ${reason}, or let the customer add a record and start the automation on that record event.`
    )
  const opened = admitsCustomers(app, automation.permissions?.trigger)
    ? [
        `${at}, so permissions.trigger may name only an admin role. Let the customer add a record, and start the automation on that record event.`,
      ]
    : []
  const actsAs =
    automation.runAs === undefined
      ? []
      : [`${at}, so it acts as the system for all of them. Remove runAs.`]
  return [...starts, ...opened, ...actsAs]
}

/** The tables of an automation's own reach that hold customers' records. */
const customerTableReached = (app: App, steps: readonly ReachedStep[]): string | undefined =>
  steps
    .map(({ step }) => (isRecord(step['props']) ? step['props']['table'] : undefined))
    .filter((table): table is string => typeof table === 'string')
    .find((table) => table.includes('{{') || belongsToOrganizations(app, table))

/** Why an ordinary automation, whose start belongs to no organisation, is refused. */
const startRefusals = (
  app: App,
  automation: Automation,
  steps: readonly ReachedStep[]
): readonly string[] => {
  const table = customerTableReached(app, steps)
  if (table === undefined) return []
  return automation.triggers
    .map((trigger) => startWithoutOrganization(app, trigger))
    .filter((reason) => reason !== undefined)
    .map(
      (reason) =>
        `Automation ${quoted(automation.name)} starts on ${reason}, which belongs to no organisation, but reaches ${table.includes('{{') ? 'a table named by a template' : `the customers' table ${quoted(table)}`}. Add organizations: all and name the organisation on each write.`
    )
}

/** Every call from an automation to one of the other kind. */
const crossingCalls = (
  app: App,
  automation: Automation,
  steps: readonly ReachedStep[]
): readonly string[] => {
  const servesAll = new Map(
    (app.automations ?? []).map(({ name, organizations }) => [name, organizations === 'all'])
  )
  const own = automation.organizations === 'all'
  return steps
    .filter(({ step }) => step['type'] === 'automation' && step['operator'] === 'call')
    .flatMap(({ step, through }) => {
      const name = isRecord(step['props']) ? step['props']['name'] : undefined
      const other = typeof name === 'string' ? servesAll.get(name) : undefined
      if (other === undefined || other === own) return []
      return [
        `Automation ${quoted(automation.name)} calls ${quoted(String(name))}${describeThrough(through)}, but only one of the two declares organizations: all. A run stays on one side: give both the same, or pass the work through a record.`,
      ]
    })
}

/** The steps an automation runs itself, through templates but not through calls. */
const ownStepsOf = (walker: StepWalker, automation: Automation): readonly ReachedStep[] =>
  walker
    .fromAutomation(automation)
    .filter(({ through }) => through.every((owner) => owner.kind === 'template'))

/** The refusals of every automation, for the organisations the app serves. */
export const validateOrganizationAutomations = (app: App): readonly string[] => {
  const walker = stepWalkerOf(app)
  const serves = app.auth?.organizations !== undefined
  return (app.automations ?? []).flatMap((automation) => {
    const steps = ownStepsOf(walker, automation)
    const inSteps = validateOrganizationSteps(app, automation, steps)
    if (!serves) {
      return automation.organizations === undefined
        ? inSteps
        : [
            `Automation ${quoted(automation.name)} declares organizations: all, but the app declares no auth.organizations, so it already covers every record. Remove organizations.`,
          ]
    }
    const own =
      automation.organizations === 'all'
        ? instanceJobRefusals(app, automation)
        : startRefusals(app, automation, steps)
    return [...own, ...crossingCalls(app, automation, steps), ...inSteps]
  })
}
