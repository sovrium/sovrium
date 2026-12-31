/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  admitsCustomers,
  belongsToOrganizations,
  servesOrganizations,
} from './auth/organizations-service'
import { describeThrough, stepWalkerOf } from './automations/reachable-steps-service'
import type { App } from './app'

/**
 * Code the engine does not write itself, in an app serving organisations.
 *
 * The engine limits every statement it builds to one organisation. It cannot
 * limit what an author writes, so author code reaches customers' records in one
 * place: an automation declaring `organizations: all`, where each write made
 * through `context.actions` names its organisation.
 *
 *  - In every other automation a code step computes: it is given its
 *    `inputData`, `env`, `log` and `run`, and no `actions`. A code step naming
 *    `actions` is refused here; one reaching it another way finds nothing there
 *    when it runs. Fetch the records with a record step and pass them in.
 *  - An agent running code is refused, and so is an agent on a schedule holding
 *    customers' tables: neither has an organisation to work in.
 *  - A database function a customer may call, and a database trigger on a
 *    customers' table, run outside every check of the engine.
 */

/** The word through which a code step reaches records. */
const NAMES_ACTIONS = /\bactions\b/

const CODE_TOOL = 'code.runTypescript'

const quoted = (name: string): string => JSON.stringify(name)

const codeStepRefusals = (app: App): readonly string[] => {
  const walker = stepWalkerOf(app)
  return (app.automations ?? [])
    .filter(({ organizations }) => organizations !== 'all')
    .flatMap((automation) =>
      walker
        .fromAutomation(automation)
        .filter(({ through }) => through.every((owner) => owner.kind === 'template'))
        .filter(({ step }) => {
          const code = isRecord(step['props']) ? step['props']['code'] : undefined
          return step['type'] === 'code' && typeof code === 'string' && NAMES_ACTIONS.test(code)
        })
        .map(
          ({ step, through }) =>
            `Automation ${quoted(automation.name)}, step ${quoted(String(step['name']))}${describeThrough(through)}: its code uses actions, which only an automation declaring organizations: all is given, because the engine cannot limit author code to one organisation. Read and write with record steps and pass their results in inputData.`
        )
    )
}

const agentRefusals = (app: App): readonly string[] =>
  (app.agents ?? []).flatMap((agent) => {
    const at = `Agent ${quoted(agent.name)}`
    const runsCode = (agent.tools?.actions ?? []).some((action) => action === CODE_TOOL)
      ? [
          `${at} lists ${CODE_TOOL}, which the engine cannot limit to one organisation. Remove it, and run the code in an automation declaring organizations: all.`,
        ]
      : []
    const held = (agent.tools?.tables ?? []).find((table) => belongsToOrganizations(app, table))
    const scheduled =
      agent.schedule !== undefined && held !== undefined
        ? [
            `${at} runs on a schedule, which belongs to no organisation, but holds the customers' table ${quoted(held)}. Remove the schedule or the table.`,
          ]
        : []
    return [...runsCode, ...scheduled]
  })

const databaseRefusals = (app: App): readonly string[] => [
  ...(app.postgres?.functions ?? [])
    .filter(({ call }) => admitsCustomers(app, call))
    .map(
      ({ name }) =>
        `Database function ${quoted(name)} may be called by customers, but the engine cannot limit its body to one organisation. Reserve call to an admin role.`
    ),
  ...(app.postgres?.triggers ?? [])
    .filter(({ table }) => belongsToOrganizations(app, table))
    .map(
      ({ name, table }) =>
        `Database trigger ${quoted(name)} runs on ${quoted(table)}, whose records each belong to one organisation, but the engine cannot limit its body to one. Use an automation with a record trigger.`
    ),
]

/** The refusals of author code that could reach the records of several organisations. */
export const validateOrganizationCode = (app: App): readonly string[] =>
  servesOrganizations(app)
    ? [...codeStepRefusals(app), ...agentRefusals(app), ...databaseRefusals(app)]
    : []
