/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the database functions step builds for an app, read from the config
 * alone: one context per app role some function's `call` names, holding a
 * view per table that role reads in full, or, when no function has a caller,
 * the one internal context. Its hash is what the fingerprint compares, so a
 * change of a role's reach (a table grant, a field rule, `auth.roles`) makes
 * the next start rebuild even when the block and the tables hash the same.
 */

import { createHash } from 'node:crypto'
import { sanitizeTableName } from '@/domain/kernel/sql/table-naming'
import { callerRolesOf } from '@/domain/models/app/postgres/functions/function-validation'
import { functionReachFor } from '@/domain/models/app/tables/function-reach-service'
import { functionContextName, INTERNAL_FUNCTION_CONTEXT } from './postgres-functions-ddl'
import type { App } from '@/domain/models/app'

/** The record key of the internal context, which no app role names. */
export const INTERNAL_CONTEXT_KEY = '#internal'

/** One view of a context: the relation it reads and the columns, or every column. */
export interface ContextViewPlan {
  readonly view: string
  readonly relation: string
  readonly fields: readonly string[] | 'all'
}

/** One context the step builds. */
export interface ContextPlan {
  /** The record key: the app role, or {@link INTERNAL_CONTEXT_KEY}. */
  readonly key: string
  /** The app role whose reach it holds; absent for the internal context. */
  readonly appRole: string | undefined
  readonly context: string
  readonly views: readonly ContextViewPlan[]
}

/** The view of every table, all columns: the internal context and the body check read through these. */
export const everyTableView = (app: App): readonly ContextViewPlan[] =>
  (app.tables ?? [])
    .filter((table) => table.source === undefined)
    .map((table) => ({
      view: sanitizeTableName(table.name),
      relation: sanitizeTableName(table.name),
      fields: 'all' as const,
    }))

/**
 * The functions a context holds: every declared function but those returning a
 * trigger, which live in the trigger context alone (`postgres-triggers-step.ts`).
 */
export const contextFunctionsOf = (
  app: App
): ReadonlyArray<NonNullable<NonNullable<App['postgres']>['functions']>[number]> =>
  (app.postgres?.functions ?? []).filter((declared) => declared.returns !== 'trigger')

/** The app roles some declared function's `call` names, in the order they first appear. */
export const callingRoles = (app: App): readonly string[] => [
  ...new Set(contextFunctionsOf(app).flatMap((declared) => callerRolesOf(declared, app))),
]

/** The contexts an app's functions live in; none without functions. */
export const planContexts = (app: App): readonly ContextPlan[] => {
  if (contextFunctionsOf(app).length === 0) return []
  const roles = callingRoles(app)
  if (roles.length === 0) {
    return [
      {
        key: INTERNAL_CONTEXT_KEY,
        appRole: undefined,
        context: INTERNAL_FUNCTION_CONTEXT,
        views: everyTableView(app),
      },
    ]
  }
  return roles.map((role) => ({
    key: role,
    appRole: role,
    context: functionContextName(role),
    views: functionReachFor(app, role).map((reach) => ({
      view: sanitizeTableName(reach.table),
      relation: sanitizeTableName(reach.table),
      fields: reach.fields,
    })),
  }))
}

/** The hash of the functions and of every context's plan: what a start that changes either rebuilds. */
export const functionsPlanHash = (app: App): string =>
  createHash('sha256')
    .update(JSON.stringify({ functions: contextFunctionsOf(app), contexts: planContexts(app) }))
    .digest('hex')
