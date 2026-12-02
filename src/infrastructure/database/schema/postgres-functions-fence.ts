/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The fence of the database functions, checked on every start: each function
 * role has no attribute, is a member of no role, and reads no relation
 * outside its context schema; and, on a start that migrates nothing, whether
 * every context still matches the config's plan and its fingerprint.
 */

import { SQL } from 'bun'
import { Effect } from 'effect'
import { postgresClientOptions } from '../sql/postgres-client-options'
import { refuseBoot } from '../sql/single-statement-execution'
import {
  postgresTransactionLike,
  type SQLExecutionError,
  type TransactionLike,
} from '../sql/sql-execution'
import { contextFingerprint, widerThanTheFence } from './postgres-functions-catalog'
import { functionsPlanHash, planContexts } from './postgres-functions-plan'
import { readPostgresObjects, recordedOfKind } from './postgres-objects-record'
import type { App } from '@/domain/models/app'
import type { DatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'

/** What a function role runs, as the fence's refusal names it. */
export const functionsOfRole = (appRole: string): string =>
  `this app's functions for the role "${appRole}"`

/**
 * Refuse the start when a fenced role (a function role, or the trigger role)
 * can do more than the fence allows. `runs` names what the role runs.
 */
export const refuseWiderRoles = (
  tx: TransactionLike,
  roles: ReadonlyArray<{
    readonly role: string
    readonly context: string
    readonly runs: string
    /** Whether what the role can write or create is read too: the trigger role's. */
    readonly writes?: boolean
  }>
): Effect.Effect<void, SQLExecutionError> =>
  Effect.forEach(
    roles,
    ({ role, context, runs, writes }) =>
      Effect.flatMap(widerThanTheFence(tx, role, context, writes), (clause) =>
        clause === undefined
          ? Effect.void
          : Effect.fail(
              refuseBoot(
                `The database role ${role}, which runs ${runs}, ${clause}, which this app does not grant it: revoke that grant first.`
              )
            )
      ),
    { discard: true }
  )

/**
 * On a start that migrates nothing: whether every context still matches the
 * config's plan and its own fingerprint (`false` sends the start down the
 * full migration, which rebuilds), and, when it does, the fence checked; a
 * function role that can do more refuses the start.
 */
export const functionsCurrent = (
  config: DatabaseDialectConfig,
  app: App
): Effect.Effect<boolean, SQLExecutionError> =>
  config.dialect !== 'postgres'
    ? Effect.succeed(true)
    : Effect.acquireUseRelease(
        Effect.sync(() => new SQL(postgresClientOptions(config.databaseUrl, { max: 1 }))),
        (db) =>
          Effect.gen(function* () {
            const tx = postgresTransactionLike(db)
            const rows = yield* readPostgresObjects(tx)
            const plans = planContexts(app)
            const recorded = recordedOfKind(rows, 'function-context')
            if (plans.length === 0) return recorded.size === 0
            if (recorded.size !== plans.length) return false
            const planHash = functionsPlanHash(app)
            const fingerprints = recordedOfKind(rows, 'function-fingerprint')
            const roles = recordedOfKind(rows, 'function-role')
            for (const plan of plans) {
              if (recorded.get(plan.key) !== plan.context) return false
              const current = yield* contextFingerprint(tx, plan.context)
              if (fingerprints.get(plan.key) !== `${planHash}:${current}`) return false
            }
            yield* refuseWiderRoles(
              tx,
              plans.flatMap((plan) => {
                const role = plan.appRole === undefined ? undefined : roles.get(plan.appRole)
                return plan.appRole === undefined || role === undefined || role === null
                  ? []
                  : [{ role, context: plan.context, runs: functionsOfRole(plan.appRole) }]
              })
            )
            return true
          }),
        // effect-promise: total -- `SQL.close()` resolves once the pool is drained and has no rejection path.
        (db) => Effect.promise(() => db.close())
      )
