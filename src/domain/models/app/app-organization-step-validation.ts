/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import {
  belongsToOrganizations,
  customersRead,
  servesOrganizations,
} from './auth/organizations-service'
import { tablesWrittenBy } from './automations/open-trigger-service'
import { describeThrough, type ReachedStep } from './automations/reachable-steps-service'
import type { App } from './app'

/**
 * What a step of an automation may name, in an app serving organisations.
 *
 *  - a record step names an organisation (`props.organization`) only in an
 *    automation declaring `organizations: all`, and there every write to a
 *    customer table must: no job writes to an organisation by default. A table
 *    named by a template is judged when the step runs;
 *  - a run of one organisation changes nothing the others read: it may add a
 *    record to a shared table only staff read, and that is all;
 *  - opening, closing and erasing an organisation go through its own steps,
 *    never through the record that describes it;
 *  - no step puts an app holding customer tables back to its seed: a reset
 *    empties every table, those of every organisation included.
 */

type RawRecord = Readonly<Record<string, unknown>>
type Automation = Pick<NonNullable<App['automations']>[number], 'name' | 'organizations'>

const WRITING_OPERATORS: ReadonlySet<string> = new Set([
  'create',
  'update',
  'delete',
  'upsert',
  'batchCreate',
  'batchUpdate',
  'batchDelete',
  'batchUpsert',
])

/** The record writes that add records and touch none already there. */
const ADDING_OPERATORS: ReadonlySet<string> = new Set(['create', 'batchCreate'])

/** The record writes that add or remove a record, whatever else they do. */
const ADDING_OR_REMOVING_OPERATORS: ReadonlySet<string> = new Set([
  ...ADDING_OPERATORS,
  'upsert',
  'batchUpsert',
  'delete',
  'batchDelete',
])

/** The steps acting on whole organisations. */
const ORGANIZATION_OPERATORS: ReadonlySet<string> = new Set([
  'listOrganizations',
  'closeOrganization',
  'eraseOrganization',
])

const quoted = (name: string): string => JSON.stringify(name)

/** One step, read once for every rule. */
interface JudgedStep {
  /** `Automation "x", step "y"`, and what it was reached through. */
  readonly at: string
  readonly step: RawRecord
  readonly operator: string
  readonly isRecordStep: boolean
  /** The table it names literally, or `undefined` when none or a template. */
  readonly table: string | undefined
  readonly namesOrganization: boolean
}

const judged = (automation: Automation, { step, through }: ReachedStep): JudgedStep => {
  const props = isRecord(step['props']) ? step['props'] : {}
  const { table } = props
  return {
    at: `Automation ${quoted(automation.name)}, step ${quoted(String(step['name']))}${describeThrough(through)}`,
    step,
    operator: String(step['operator']),
    isRecordStep: step['type'] === 'record',
    table: typeof table === 'string' && !table.includes('{{') ? table : undefined,
    namesOrganization: props['organization'] !== undefined,
  }
}

/** Why a step may not act on organisations, or name one, outside a job serving them all. */
const outsideInstanceJob = ({ at, step, operator, namesOrganization }: JudgedStep) => {
  if (step['type'] === 'auth' && ORGANIZATION_OPERATORS.has(operator)) {
    return [
      `${at}: auth/${operator} acts on whole organisations, so it runs only in an automation declaring organizations: all.`,
    ]
  }
  return step['type'] === 'record' && namesOrganization
    ? [
        `${at} names an organisation, but the run already has the one it started in. Remove organization, or declare organizations: all on the automation.`,
      ]
    : []
}

/** Why a record step of a job serving every organisation is refused. */
const insideInstanceJob = (app: App, judgedStep: JudgedStep): readonly string[] => {
  const { at, operator, table, isRecordStep, namesOrganization } = judgedStep
  if (!isRecordStep || table === undefined) return []
  if (!belongsToOrganizations(app, table)) {
    return namesOrganization
      ? [
          `${at} names an organisation, but ${quoted(table)} is shared by every organisation. Remove organization.`,
        ]
      : []
  }
  return WRITING_OPERATORS.has(operator) && !namesOrganization
    ? [
        `${at} writes to the customers' table ${quoted(table)} without saying for which organisation. Add organization, for example '{{loop.item.organization}}'.`,
      ]
    : []
}

/** Why a run of one organisation may not make this write to a shared table. */
const sharedWriteRefusals = (app: App, judgedStep: JudgedStep): readonly string[] => {
  const { at, step, operator, isRecordStep } = judgedStep
  const adds = isRecordStep && ADDING_OPERATORS.has(operator)
  return tablesWrittenBy({ ...app }, step).flatMap((name) => {
    const table = (app.tables ?? []).find((candidate) => candidate.name === name)
    if (table === undefined || belongsToOrganizations(app, name)) return []
    if (adds && !customersRead(app, table)) return []
    return [
      `${at} ${adds ? 'adds to' : 'changes'} ${quoted(name)}, shared by every organisation, from a run of one of them. Only an automation declaring organizations: all may, or a run adding a record that only staff read.`,
    ]
  })
}

/** Why a step may not add or remove the record describing an organisation. */
const describedOrganizationRefusals = (app: App, judgedStep: JudgedStep): readonly string[] => {
  const { at, operator, table, isRecordStep } = judgedStep
  return isRecordStep &&
    table !== undefined &&
    table === app.auth?.organizations?.table &&
    ADDING_OR_REMOVING_OPERATORS.has(operator)
    ? [
        `${at} adds or deletes a record of ${quoted(table)}, which the engine creates and deletes with each organisation (auth.organizations.table). Update the record instead.`,
      ]
    : []
}

/** Why a step may not reset the app to its seed: that empties the tables of its customers. */
const customerResetRefusals = (app: App, { at, step, operator }: JudgedStep): readonly string[] => {
  const props = isRecord(step['props']) ? step['props'] : {}
  const resets = step['type'] === 'app' && operator === 'seed' && props['mode'] === 'reset'
  return resets && (app.tables ?? []).some(({ name }) => belongsToOrganizations(app, name))
    ? [
        `${at} uses mode reset, which empties every table, the records of every organisation included. Use mode if-empty or upsert, or seed one organisation at a time from the command line.`,
      ]
    : []
}

/**
 * The refusals of an automation's own steps. In an app serving no organisation,
 * naming one is all there is to refuse.
 */
export const validateOrganizationSteps = (
  app: App,
  automation: Automation,
  steps: readonly ReachedStep[]
): readonly string[] =>
  steps
    .map((step) => judged(automation, step))
    .flatMap((step) => {
      if (!servesOrganizations(app)) return outsideInstanceJob(step)
      const wherever = [
        ...describedOrganizationRefusals(app, step),
        ...customerResetRefusals(app, step),
      ]
      return automation.organizations === 'all'
        ? [...insideInstanceJob(app, step), ...wherever]
        : [...outsideInstanceJob(step), ...sharedWriteRefusals(app, step), ...wherever]
    })
