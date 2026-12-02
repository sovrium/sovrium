/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The database triggers of an app's `postgres` block, rebuilt by every start
 * that migrates, inside the boot's one transaction:
 *
 *  1. BEFORE the tables ({@link clearDatabaseTriggers}): a trigger of the
 *     engine's `_sovrium_` name shape the engine did not record refuses the
 *     start; a catalogue that no longer matches its fingerprint was changed by
 *     hand; then every declared trigger and guard is dropped, so no table
 *     change and no data a migration rewrites meets them.
 *  2. AFTER the database functions ({@link buildDatabaseTriggers}): under a
 *     10-second lock timeout, the trigger role (no attribute, no membership),
 *     its context schema holding the trigger functions and nothing else, each
 *     function `SECURITY DEFINER` and owned by that role, each trigger, and
 *     the guard around every table carrying one; then the fence is checked,
 *     and what the config no longer names is dropped.
 *
 * The trigger role and its context reuse the database functions' own helpers
 * (`ensureRole`, `ensureContext`, `createFunctions`, `refuseWiderRoles`): a
 * context with no view is how « reads no table » is enforced. Any refusal
 * rolls the whole start back. {@link triggersCurrent} is the check a start
 * that migrates nothing runs instead.
 */

import { SQL } from 'bun'
import { Effect } from 'effect'
import { registerDeclaredTriggers } from '@/infrastructure/logging/declared-trigger-log'
import { logInfo } from '@/infrastructure/logging/logger'
import { postgresClientOptions } from '../sql/postgres-client-options'
import { refuseBoot } from '../sql/single-statement-execution'
import {
  executeSQL,
  postgresTransactionLike,
  type SQLExecutionError,
  type TransactionLike,
} from '../sql/sql-execution'
import {
  contextFunctions,
  mayCreateRoles,
  roleExists,
  schemaExists,
  serverFacts,
} from './postgres-functions-catalog'
import { ddl, LOCK_SECONDS, lockRefusal } from './postgres-functions-clear'
import { dropContextDdl, dropOwnedDdl, dropRoleDdl, grantSchemaDdl } from './postgres-functions-ddl'
import { refuseWiderRoles } from './postgres-functions-fence'
import { createFunctions, ensureContext, ensureRole } from './postgres-functions-step'
import {
  forgetPostgresObject,
  readPostgresObjects,
  recordedOfKind,
  recordPostgresObject,
  type PostgresObjectRow,
} from './postgres-objects-record'
import { engineShapedTriggers, triggersCatalogue } from './postgres-triggers-catalog'
import {
  commentTriggerContextDdl,
  commentTriggerRoleDdl,
  createGuardTriggerDdl,
  createTriggerDdl,
  DECLARED_TRIGGER_PREFIX,
  dropGuardFunctionDdl,
  dropTriggerDdl,
  GUARD_END,
  GUARD_FUNCTIONS,
  GUARD_START,
  grantTriggerFunctionDdl,
  guardDigestFunctionDdl,
  guardEndFunctionDdl,
  guardStartFunctionDdl,
  triggerContextName,
  triggerRoleName,
} from './postgres-triggers-ddl'
import {
  guardedRelations,
  planTriggers,
  resetSettingsOf,
  triggerFunctionsOf,
  triggersPlanHash,
  watchedSettingsOf,
  type TriggerPlan,
} from './postgres-triggers-plan'
import type { App } from '@/domain/models/app'
import type { DatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'

const REBUILT_LINE =
  'Rebuilt the database triggers of this app: the database held a change made outside its configuration.'

const CREATEROLE_REFUSAL =
  'This app declares database triggers, which run under a database role Sovrium creates: the role DATABASE_URL connects with cannot create roles. Give it CREATEROLE, or remove postgres.triggers.'

/** What the trigger role runs, as the fence's refusal names it. */
const RUNS = { runs: "this app's triggers", writes: true } as const

/** The record keys of the trigger role, its context and the fingerprint. */
const ROLE_KEY = 'role'
const CONTEXT_KEY = 'context'
const FINGERPRINT_KEY = 'triggers'

/** The transactions whose start found the triggers changed by hand, for the line said after the rebuild. */
const handEdited = new WeakMap<TransactionLike, boolean>()

/** What the record holds of the triggers. */
const recordedTriggers = (rows: readonly PostgresObjectRow[]) => ({
  role: recordedOfKind(rows, 'trigger-role').get(ROLE_KEY) ?? undefined,
  context: recordedOfKind(rows, 'trigger-context').get(CONTEXT_KEY) ?? undefined,
  fingerprint: recordedOfKind(rows, 'trigger-fingerprint').get(FINGERPRINT_KEY) ?? undefined,
  triggers: recordedOfKind(rows, 'trigger'),
})

/** Whether the record holds anything of the triggers. */
const recordsTriggers = (recorded: ReturnType<typeof recordedTriggers>): boolean =>
  recorded.role !== undefined || recorded.context !== undefined || recorded.triggers.size > 0

/** Whether a `_sovrium_` trigger is one the engine recorded: a declared trigger, or a guard. */
const isRecorded = (
  trigger: { readonly name: string; readonly relation: string },
  recorded: ReadonlyMap<string, string | null>
): boolean => {
  const relations = new Set(recorded.values())
  if (trigger.name === GUARD_START || trigger.name === GUARD_END) {
    return relations.has(trigger.relation)
  }
  return (
    trigger.name.startsWith(DECLARED_TRIGGER_PREFIX) &&
    recorded.get(trigger.name.slice(DECLARED_TRIGGER_PREFIX.length)) === trigger.relation
  )
}

/**
 * Step 1: refuse a `_sovrium_` trigger the engine did not record, note a
 * catalogue changed by hand, then drop every declared trigger and guard.
 */
export const clearDatabaseTriggers = (
  tx: TransactionLike,
  app: App
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    if (tx.dialect !== 'postgres') return
    const recorded = recordedTriggers(yield* readPostgresObjects(tx))
    if (planTriggers(app).length === 0 && !recordsTriggers(recorded)) return
    const existing = yield* engineShapedTriggers(tx)
    const stranger = existing.find((trigger) => !isRecorded(trigger, recorded.triggers))
    if (stranger !== undefined) {
      return yield* refuseBoot(
        `The database already holds a trigger "${stranger.name}" on "${stranger.relation}" that this app did not create: drop it, or rename it.`
      )
    }
    if (recorded.fingerprint !== undefined) {
      const current = yield* triggersCatalogue(tx, recorded.context ?? undefined)
      if (!recorded.fingerprint.endsWith(`:${current}`)) handEdited.set(tx, true)
    }
    yield* Effect.forEach(
      existing,
      (trigger) =>
        ddl(
          tx,
          dropTriggerDdl(trigger.name, trigger.relation),
          lockRefusal(trigger.relation, 'triggers')
        ),
      { discard: true }
    )
  }).pipe(Effect.withSpan('schema.postgres-triggers-clear'))

/** Every function left in the trigger context, dropped (the schema's owner may). */
const emptyContext = (
  tx: TransactionLike,
  context: string
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    if (!(yield* schemaExists(tx, context))) return
    const functions = yield* contextFunctions(tx, context)
    yield* Effect.forEach(functions, (declared) => ddl(tx, `DROP FUNCTION ${declared.signature}`), {
      discard: true,
    })
  })

/** The trigger role, its context and the guard's functions dropped, and the record forgotten. */
const removeTriggers = (
  tx: TransactionLike,
  recorded: ReturnType<typeof recordedTriggers>
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    if (recorded.role !== undefined && (yield* roleExists(tx, recorded.role))) {
      yield* ddl(tx, dropOwnedDdl(recorded.role))
    }
    if (recorded.context !== undefined) yield* ddl(tx, dropContextDdl(recorded.context))
    if (recorded.role !== undefined) yield* ddl(tx, dropRoleDdl(recorded.role))
    yield* Effect.forEach(GUARD_FUNCTIONS, (name) => ddl(tx, dropGuardFunctionDdl(name)), {
      discard: true,
    })
    yield* forgetPostgresObject(tx, 'trigger-role', ROLE_KEY)
    yield* forgetPostgresObject(tx, 'trigger-context', CONTEXT_KEY)
    yield* forgetPostgresObject(tx, 'trigger-fingerprint', FINGERPRINT_KEY)
    yield* Effect.forEach(
      [...recorded.triggers.keys()],
      (name) => forgetPostgresObject(tx, 'trigger', name),
      { discard: true }
    )
    if (recorded.context !== undefined) registerDeclaredTriggers(recorded.context, [])
  })

/**
 * The trigger functions in the context, owned by the trigger role, each made
 * callable by the app's role for the creation of its triggers (PostgreSQL
 * checks that right when a trigger is created, never when it fires).
 */
const createTriggerFunctions = (
  tx: TransactionLike,
  app: App,
  context: string,
  role: string
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const functions = triggerFunctionsOf(app)
    // Off the path: an error inside one then names it `<context>.<name>()`.
    yield* createFunctions(tx, functions, { context, role, contextOnPath: false })
    const current = yield* executeSQL(tx, `SELECT current_user AS "name"`)
    const appRole = String((current[0] as Readonly<Record<string, unknown>> | undefined)?.['name'])
    // Only the owner may grant: the app's role takes the trigger role for the
    // grants alone, transaction-locally, then returns to itself.
    yield* executeSQL(tx, `SELECT set_config('role', $1, true)`, [role])
    yield* Effect.forEach(
      functions,
      (declared) => ddl(tx, grantTriggerFunctionDdl(context, declared.name, appRole)),
      { discard: true }
    )
    yield* executeSQL(tx, `SELECT set_config('role', 'none', true)`)
  })

/** The triggers, then the guard around every relation carrying one. */
const createTriggers = (
  tx: TransactionLike,
  input: {
    readonly plans: readonly TriggerPlan[]
    readonly context: string
    readonly role: string
    readonly app: App
  }
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    yield* ddl(tx, guardDigestFunctionDdl(watchedSettingsOf(input.app)))
    yield* ddl(tx, guardStartFunctionDdl())
    yield* ddl(tx, guardEndFunctionDdl(input.role, resetSettingsOf(input.app)))
    yield* Effect.forEach(
      input.plans,
      (plan) =>
        ddl(
          tx,
          createTriggerDdl({ ...plan, context: input.context }),
          lockRefusal(plan.relation, 'triggers')
        ),
      { discard: true }
    )
    yield* Effect.forEach(
      guardedRelations(input.plans),
      (relation) =>
        Effect.andThen(
          ddl(tx, createGuardTriggerDdl('start', relation), lockRefusal(relation, 'triggers')),
          ddl(tx, createGuardTriggerDdl('end', relation), lockRefusal(relation, 'triggers'))
        ),
      { discard: true }
    )
  })

/** Record what was built, forget what the config no longer names, and register the log's names. */
const recordTriggers = (
  tx: TransactionLike,
  input: {
    readonly app: App
    readonly plans: readonly TriggerPlan[]
    readonly context: string
    readonly recorded: ReadonlyMap<string, string | null>
  }
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const planned = new Set(input.plans.map((plan) => plan.name))
    yield* Effect.forEach(
      input.plans,
      (plan) =>
        recordPostgresObject(tx, { kind: 'trigger', name: plan.name, detail: plan.relation }),
      { discard: true }
    )
    yield* Effect.forEach(
      [...input.recorded.keys()].filter((name) => !planned.has(name)),
      (name) => forgetPostgresObject(tx, 'trigger', name),
      { discard: true }
    )
    const catalogue = yield* triggersCatalogue(tx, input.context)
    yield* recordPostgresObject(tx, {
      kind: 'trigger-fingerprint',
      name: FINGERPRINT_KEY,
      detail: `${triggersPlanHash(input.app)}:${catalogue}`,
    })
    registerDeclaredTriggers(input.context, input.plans)
  })

/** Build every planned trigger, its role, context, functions and guard. */
const buildPlanned = (
  tx: TransactionLike,
  app: App,
  plans: readonly TriggerPlan[],
  recorded: ReturnType<typeof recordedTriggers>
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    if (!(yield* mayCreateRoles(tx))) return yield* refuseBoot(CREATEROLE_REFUSAL)
    const { database, membershipOptions } = yield* serverFacts(tx)
    const role = yield* ensureRole(
      tx,
      {
        key: ROLE_KEY,
        kind: 'trigger-role',
        role: triggerRoleName(database),
        commentDdl: commentTriggerRoleDdl(triggerRoleName(database), database),
      },
      membershipOptions,
      recorded.role === undefined ? new Map() : new Map([[ROLE_KEY, recorded.role]])
    )
    const context = triggerContextName(database)
    yield* ensureContext(
      tx,
      {
        key: CONTEXT_KEY,
        kind: 'trigger-context',
        context,
        commentDdl: commentTriggerContextDdl(context),
      },
      recorded.context === undefined ? new Map() : new Map([[CONTEXT_KEY, recorded.context]])
    )
    yield* ddl(tx, grantSchemaDdl(context, role, 'USAGE'))
    yield* emptyContext(tx, context)
    yield* createTriggerFunctions(tx, app, context, role)
    yield* createTriggers(tx, { plans, context, role, app })
    yield* refuseWiderRoles(tx, [{ role, context, ...RUNS }])
    yield* recordTriggers(tx, { app, plans, context, recorded: recorded.triggers })
  })

/** Step 2: rebuild every declared trigger from the config, or take them all back when it names none. */
export const buildDatabaseTriggers = (
  tx: TransactionLike,
  app: App
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    if (tx.dialect !== 'postgres') return
    const recorded = recordedTriggers(yield* readPostgresObjects(tx))
    const plans = planTriggers(app)
    if (plans.length === 0 && !recordsTriggers(recorded)) return
    const previous = yield* executeSQL(tx, `SELECT current_setting('lock_timeout') AS "value"`)
    yield* executeSQL(tx, `SELECT set_config('lock_timeout', $1, true)`, [
      `${String(LOCK_SECONDS)}s`,
    ])
    yield* plans.length === 0
      ? removeTriggers(tx, recorded)
      : buildPlanned(tx, app, plans, recorded)
    const restored = String((previous[0] as { readonly value?: unknown } | undefined)?.value ?? '0')
    yield* executeSQL(tx, `SELECT set_config('lock_timeout', $1, true)`, [restored])
    if (handEdited.get(tx) === true && plans.length > 0) logInfo(REBUILT_LINE)
  }).pipe(Effect.withSpan('schema.postgres-triggers-build'))

/**
 * On a start that migrates nothing: whether the triggers still match the
 * config's plan and their fingerprint (`false` sends the start down the full
 * migration, which rebuilds them), and, when they do, the fence checked; a
 * trigger role that can do more refuses the start.
 */
export const triggersCurrent = (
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
            const recorded = recordedTriggers(yield* readPostgresObjects(tx))
            const plans = planTriggers(app)
            if (plans.length === 0) return !recordsTriggers(recorded)
            const { database } = yield* serverFacts(tx)
            const context = triggerContextName(database)
            if (recorded.context !== context || recorded.role === undefined) return false
            const catalogue = yield* triggersCatalogue(tx, context)
            if (recorded.fingerprint !== `${triggersPlanHash(app)}:${catalogue}`) return false
            yield* refuseWiderRoles(tx, [{ role: recorded.role, context, ...RUNS }])
            registerDeclaredTriggers(context, plans)
            return true
          }),
        // effect-promise: total -- `SQL.close()` resolves once the pool is drained and has no rejection path.
        (db) => Effect.promise(() => db.close())
      )
