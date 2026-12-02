/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the database triggers step builds for an app, read from the config
 * alone: each declared trigger on the relation its table is stored in, the
 * functions they run, and the settings the guard watches. Its hash is what the
 * fingerprint compares, the guard's own text included, so a release that
 * changes the guard rebuilds it at the next start.
 */

import { createHash } from 'node:crypto'
import {
  secretSettingName,
  triggerSecretsOf,
} from '@/domain/models/app/postgres/secrets/secret-setting-service'
import { getPhysicalTableName } from '../lookup/lookup-field-kinds'
import {
  guardDigestFunctionDdl,
  guardEndFunctionDdl,
  guardStartFunctionDdl,
  watchedSettings,
} from './postgres-triggers-ddl'
import type { App } from '@/domain/models/app'

type Declared = NonNullable<NonNullable<App['postgres']>['functions']>[number]

/** One declared trigger, as the step creates it. */
export interface TriggerPlan {
  readonly name: string
  /** The table as the app declares it. */
  readonly table: string
  /** The relation its records are stored in. */
  readonly relation: string
  readonly timing: 'before' | 'after'
  readonly events: readonly string[]
  readonly functionName: string
}

/** The declared triggers, each on the relation its table is stored in. */
export const planTriggers = (app: App): readonly TriggerPlan[] =>
  (app.postgres?.triggers ?? []).flatMap((trigger) => {
    const table = (app.tables ?? []).find((candidate) => candidate.name === trigger.table)
    return table === undefined
      ? []
      : [
          {
            name: trigger.name,
            table: trigger.table,
            relation: getPhysicalTableName(table),
            timing: trigger.timing,
            events: trigger.events,
            functionName: trigger.function,
          },
        ]
  })

/**
 * The functions the declared triggers run, each created VOLATILE (validate
 * refuses one declaring `stable` or `immutable`). PostgreSQL fires a trigger
 * function from the executor, never inside a query, and this one reads no
 * table, so its volatility promises the planner nothing; all it would add is
 * PL/pgSQL's filter of statements other than SELECT, which is not a bound and
 * would stand in front of the ones that are: the trigger role and its guard.
 */
export const triggerFunctionsOf = (app: App): readonly Declared[] => {
  const named = new Set((app.postgres?.triggers ?? []).map((trigger) => trigger.function))
  return (app.postgres?.functions ?? [])
    .filter((declared) => declared.returns === 'trigger' && named.has(declared.name))
    .map((declared) => ({ ...declared, volatility: 'volatile' as const }))
}

/** The custom settings the guard watches by name, for this app's trigger functions and secrets. */
export const watchedSettingsOf = (app: App): readonly string[] =>
  watchedSettings(
    triggerFunctionsOf(app).map((declared) => declared.body),
    (app.postgres?.secrets ?? []).map((secret) => secretSettingName(secret.name))
  )

/** The settings the guard's end empties for the session: the secrets handed to triggers. */
export const resetSettingsOf = (app: App): readonly string[] =>
  triggerSecretsOf(app.postgres?.secrets).map((secret) => secretSettingName(secret.name))

/** The relations carrying at least one declared trigger, each once. */
export const guardedRelations = (plans: readonly TriggerPlan[]): readonly string[] => [
  ...new Set(plans.map((plan) => plan.relation)),
]

/** The hash of the triggers, their functions and the guard: what a start that changes any rebuilds. */
export const triggersPlanHash = (app: App): string =>
  createHash('sha256')
    .update(
      JSON.stringify({
        triggers: planTriggers(app),
        functions: triggerFunctionsOf(app),
        guard: [
          guardDigestFunctionDdl(watchedSettingsOf(app)),
          guardStartFunctionDdl(),
          guardEndFunctionDdl('sovrium_0000000000000000', resetSettingsOf(app)),
        ],
      })
    )
    .digest('hex')
