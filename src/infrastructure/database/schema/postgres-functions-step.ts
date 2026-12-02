/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The database functions of an app's `postgres` block, rebuilt by every start
 * that migrates, inside the boot's one transaction:
 *
 *  1. BEFORE the tables ({@link clearFunctionContexts}): in each context the
 *     engine recorded, an object it never makes refuses the start; then its
 *     functions and views are dropped, so no table change meets them. A context
 *     whose catalogue no longer matches its fingerprint was changed by hand.
 *  2. AFTER the views ({@link buildFunctionContexts}): under a 10-second lock
 *     timeout, every body is checked once against views of every table; then
 *     for each app role `call` names, its database role (no attribute, no
 *     membership), its context schema, a view per table it reads in full and
 *     every function, `SECURITY DEFINER` and owned by that role; then what the
 *     config no longer names is dropped, and the fence is checked.
 *
 * Any refusal rolls the whole start back. `functionsCurrent`
 * (`postgres-functions-fence.ts`) is the check a start that migrates nothing
 * runs instead.
 */

import { Effect } from 'effect'
import { logInfo } from '@/infrastructure/logging/logger'
import { refuseBoot } from '../sql/single-statement-execution'
import { executeSQL, type SQLExecutionError, type TransactionLike } from '../sql/sql-execution'
import {
  catalogFunctionNames,
  contextFingerprint,
  mayCreateRoles,
  publicColumns,
  roleExists,
  schemaExists,
  serverFacts,
} from './postgres-functions-catalog'
import {
  ddl,
  LOCK_SECONDS,
  lockRefusal,
  messageOf,
  recordedContexts,
  wasHandEdited,
} from './postgres-functions-clear'
import {
  commentContextDdl,
  commentRoleDdl,
  createContextDdl,
  createContextViewDdl,
  createFunctionDdl,
  createFunctionRoleDdl,
  dropContextDdl,
  dropOwnedDdl,
  dropRoleDdl,
  functionOwnerDdl,
  functionRoleName,
  grantMembershipDdl,
  grantSchemaDdl,
  grantViewDdl,
  quoteName,
  revokeFunctionFromPublicDdl,
  revokeSchemaCreateDdl,
} from './postgres-functions-ddl'
import { functionsOfRole, refuseWiderRoles } from './postgres-functions-fence'
import {
  callingRoles,
  contextFunctionsOf,
  everyTableView,
  functionsPlanHash,
  planContexts,
  type ContextPlan,
  type ContextViewPlan,
} from './postgres-functions-plan'
import {
  forgetPostgresObject,
  readPostgresObjects,
  recordedOfKind,
  recordPostgresObject,
  type PostgresObjectRow,
} from './postgres-objects-record'
import type { App } from '@/domain/models/app'

type Declared = NonNullable<NonNullable<App['postgres']>['functions']>[number]

const REBUILT_LINE =
  'Rebuilt the database functions of this app: the database held a change made outside its configuration.'

/** The transient schema every body is checked in, against views of every table. */
const CHECK_CONTEXT = 'sovrium_fn_check'

/** One view of a context, over the columns its table holds and the plan admits. */
const createView = (
  tx: TransactionLike,
  context: string,
  view: ContextViewPlan,
  role: string | undefined
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const held = yield* publicColumns(tx, view.relation)
    if (held.length === 0) return
    const allowed = view.fields === 'all' ? undefined : new Set(view.fields)
    const columns = held.filter(
      (column) =>
        (allowed === undefined || allowed.has(column.name)) &&
        /^[a-z_][a-z0-9_]{0,62}$/.test(column.name)
    )
    if (columns.length === 0 || !/^[a-z_][a-z0-9_]{0,62}$/.test(view.view)) return
    const statement = createContextViewDdl({
      context,
      view: view.view,
      relation: view.relation,
      columns,
      softDeleted: held.some((column) => column.name === 'deleted_at'),
    })
    yield* ddl(tx, statement, lockRefusal(view.relation))
    if (role !== undefined) yield* ddl(tx, grantViewDdl(context, view.view, role))
  })

/** Where {@link createFunctions} creates functions: the context, its role, and whether the context is on their path. */
export interface FunctionTarget {
  readonly context: string
  readonly role: string | undefined
  readonly contextOnPath?: boolean
}

/** Every declared function in `context`, in declaration order; a body the database refuses refuses the start. */
export const createFunctions = (
  tx: TransactionLike,
  functions: readonly Declared[],
  { context, role, contextOnPath }: FunctionTarget
): Effect.Effect<void, SQLExecutionError> =>
  Effect.forEach(
    functions,
    (declared) =>
      Effect.gen(function* () {
        yield* ddl(
          tx,
          createFunctionDdl(
            declared,
            context,
            contextOnPath === undefined ? {} : { contextOnPath }
          ),
          (error) =>
            lockRefusal(context)(error) ??
            `The database refused the function "${declared.name}": ${messageOf(error).replace(/\.$/, '')}.`
        )
        yield* ddl(tx, revokeFunctionFromPublicDdl(declared, context))
        if (role === undefined) return
        // Owning needs CREATE on the schema; granted for the change of owner only.
        yield* ddl(tx, grantSchemaDdl(context, role, 'CREATE'))
        yield* ddl(tx, functionOwnerDdl(declared, context, role))
        yield* ddl(tx, revokeSchemaCreateDdl(context, role))
      }),
    { discard: true }
  )

/** One fenced schema: a function context (per app role, or the internal one) or the trigger context. */
export interface FencedContext {
  /** The record key: the app role, {@link INTERNAL_CONTEXT_KEY}, or the trigger context's key. */
  readonly key: string
  readonly kind: 'function-context' | 'trigger-context'
  readonly context: string
  /** The `COMMENT ON SCHEMA` the schema is created with. */
  readonly commentDdl: string
}

/** A function context as {@link ensureContext} takes it. */
const functionContextOf = (plan: ContextPlan): FencedContext => ({
  key: plan.key,
  kind: 'function-context',
  context: plan.context,
  commentDdl: commentContextDdl(plan.context, plan.appRole),
})

/** The context schema, created when missing; one the engine did not record refuses the start. */
export const ensureContext = (
  tx: TransactionLike,
  fenced: FencedContext,
  recorded: ReadonlyMap<string, string | null>
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const exists = yield* schemaExists(tx, fenced.context)
    if (exists && recorded.get(fenced.key) !== fenced.context) {
      return yield* refuseBoot(
        `The database already holds a schema "${fenced.context}" that this app did not create: drop it, or rename it.`
      )
    }
    if (!exists) {
      yield* ddl(tx, createContextDdl(fenced.context, tx.dialect))
      yield* ddl(tx, fenced.commentDdl)
    }
    yield* recordPostgresObject(tx, { kind: fenced.kind, name: fenced.key, detail: fenced.context })
  })

/** One fenced role: the role running an app role's functions, or the trigger role. */
export interface FencedRole {
  /** The record key: the app role, or the trigger role's key. */
  readonly key: string
  readonly kind: 'function-role' | 'trigger-role'
  readonly role: string
  /** The `COMMENT ON ROLE` the role is created with, which names its database. */
  readonly commentDdl: string
}

/** The role, created when missing; one the engine did not record refuses the start. */
export const ensureRole = (
  tx: TransactionLike,
  fenced: FencedRole,
  membershipOptions: boolean,
  recorded: ReadonlyMap<string, string | null>
): Effect.Effect<string, SQLExecutionError> =>
  Effect.gen(function* () {
    const { role } = fenced
    const exists = yield* roleExists(tx, role)
    if (exists && recorded.get(fenced.key) !== role) {
      return yield* refuseBoot(
        `The database already holds a role "${role}" that this app did not create: drop it, or rename it.`
      )
    }
    if (!exists) {
      yield* ddl(tx, createFunctionRoleDdl(role))
      yield* ddl(tx, fenced.commentDdl)
      yield* ddl(tx, grantMembershipDdl(role, membershipOptions))
    }
    yield* recordPostgresObject(tx, { kind: fenced.kind, name: fenced.key, detail: role })
    return role
  })

/** Check every body once, in a transient schema holding a view of every table, then drop it. */
const checkBodies = (tx: TransactionLike, app: App): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    if (yield* schemaExists(tx, CHECK_CONTEXT)) {
      return yield* refuseBoot(
        `The database already holds a schema "${CHECK_CONTEXT}" that this app did not create: drop it, or rename it.`
      )
    }
    yield* ddl(tx, createContextDdl(CHECK_CONTEXT, tx.dialect))
    yield* Effect.forEach(
      everyTableView(app),
      (view) => createView(tx, CHECK_CONTEXT, view, undefined),
      {
        discard: true,
      }
    )
    yield* createFunctions(tx, contextFunctionsOf(app), {
      context: CHECK_CONTEXT,
      role: undefined,
    })
    yield* executeSQL(tx, `DROP SCHEMA ${quoteName(CHECK_CONTEXT)} CASCADE`)
  })

/** Drop the contexts and roles the config no longer names, and forget them. */
const dropUnplanned = (
  tx: TransactionLike,
  plans: readonly ContextPlan[],
  rows: readonly PostgresObjectRow[]
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const planned = new Set(plans.map((plan) => plan.key))
    for (const [key, schema] of recordedContexts(rows)) {
      if (planned.has(key)) continue
      if (schema !== null) yield* ddl(tx, dropContextDdl(schema))
      yield* forgetPostgresObject(tx, 'function-context', key)
      yield* forgetPostgresObject(tx, 'function-fingerprint', key)
    }
    for (const [appRole, role] of recordedOfKind(rows, 'function-role')) {
      if (planned.has(appRole)) continue
      if (role !== null && (yield* roleExists(tx, role))) {
        yield* ddl(tx, dropOwnedDdl(role))
        yield* ddl(tx, dropRoleDdl(role))
      }
      yield* forgetPostgresObject(tx, 'function-role', appRole)
    }
  })

/** Build one planned context: its role, schema, views and functions, and its fingerprint. */
const buildContext = (
  tx: TransactionLike,
  input: {
    readonly app: App
    readonly plan: ContextPlan
    readonly facts: { readonly database: string; readonly membershipOptions: boolean }
    readonly rows: readonly PostgresObjectRow[]
    readonly planHash: string
  }
): Effect.Effect<string | undefined, SQLExecutionError> =>
  Effect.gen(function* () {
    const { plan, rows } = input
    const { database, membershipOptions } = input.facts
    const role =
      plan.appRole === undefined
        ? undefined
        : yield* ensureRole(
            tx,
            {
              key: plan.appRole,
              kind: 'function-role',
              role: functionRoleName(database, plan.appRole),
              commentDdl: commentRoleDdl(
                functionRoleName(database, plan.appRole),
                database,
                plan.appRole
              ),
            },
            membershipOptions,
            recordedOfKind(rows, 'function-role')
          )
    yield* ensureContext(tx, functionContextOf(plan), recordedContexts(rows))
    if (role !== undefined) yield* ddl(tx, grantSchemaDdl(plan.context, role, 'USAGE'))
    yield* Effect.forEach(plan.views, (view) => createView(tx, plan.context, view, role), {
      discard: true,
    })
    yield* createFunctions(tx, contextFunctionsOf(input.app), { context: plan.context, role })
    const catalogue = yield* contextFingerprint(tx, plan.context)
    yield* recordPostgresObject(tx, {
      kind: 'function-fingerprint',
      name: plan.key,
      detail: `${input.planHash}:${catalogue}`,
    })
    return role
  })

/** Refuse functions named like PostgreSQL's own, and a caller the connecting role cannot serve. */
const preflight = (tx: TransactionLike, app: App): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    const names = (app.postgres?.functions ?? []).map((declared) => declared.name)
    const [builtIn] = yield* catalogFunctionNames(tx, names)
    if (builtIn !== undefined) {
      return yield* refuseBoot(
        `The function "${builtIn}" has the name of a function PostgreSQL provides: choose another name.`
      )
    }
    if (callingRoles(app).length > 0 && !(yield* mayCreateRoles(tx))) {
      return yield* refuseBoot(
        'This app declares database functions that roles call, which run under database roles Sovrium creates: the role DATABASE_URL connects with cannot create roles. Give it CREATEROLE, or remove call from postgres.functions.'
      )
    }
  })

/** Step 2: rebuild every context from the config, drop what it no longer names, check the fence. */
export const buildFunctionContexts = (
  tx: TransactionLike,
  app: App
): Effect.Effect<void, SQLExecutionError> =>
  Effect.gen(function* () {
    if (tx.dialect !== 'postgres') return
    const rows = yield* readPostgresObjects(tx)
    const plans = planContexts(app)
    if (plans.length === 0 && recordedContexts(rows).size === 0) return
    const previous = yield* executeSQL(tx, `SELECT current_setting('lock_timeout') AS "value"`)
    yield* executeSQL(tx, `SELECT set_config('lock_timeout', $1, true)`, [
      `${String(LOCK_SECONDS)}s`,
    ])
    yield* preflight(tx, app)
    const facts = yield* serverFacts(tx)
    const planHash = functionsPlanHash(app)
    if (plans.some((plan) => plan.appRole !== undefined)) yield* checkBodies(tx, app)
    // A body is checked once, above; in a role's context it may name what that role does not read.
    yield* executeSQL(tx, `SELECT set_config('check_function_bodies', 'off', true)`)
    const roles = yield* Effect.forEach(plans, (plan) =>
      Effect.map(buildContext(tx, { app, plan, facts, rows, planHash }), (role) =>
        role === undefined || plan.appRole === undefined
          ? []
          : [{ role, context: plan.context, runs: functionsOfRole(plan.appRole) }]
      )
    )
    yield* executeSQL(tx, `SELECT set_config('check_function_bodies', 'on', true)`)
    yield* dropUnplanned(tx, plans, rows)
    yield* refuseWiderRoles(tx, roles.flat())
    const restored = String((previous[0] as { readonly value?: unknown } | undefined)?.value ?? '0')
    yield* executeSQL(tx, `SELECT set_config('lock_timeout', $1, true)`, [restored])
    if (wasHandEdited(tx) && plans.length > 0) logInfo(REBUILT_LINE)
  }).pipe(Effect.withSpan('schema.postgres-functions-build'))
