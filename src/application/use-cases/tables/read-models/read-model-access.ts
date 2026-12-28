/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a read model's reader may read of each table it names, judged once
 * per request through the records read plan: the table gate and the field
 * rules (`buildReadAccessPlan`), the row-level read rule as the records list
 * projects it (`projectRowRule`), and the rows the records list admits her
 * (`readerRowsOf`, the scope-table grants). Her identity (role, groups,
 * assignment roles) is read once, not once per table.
 *
 * Nothing here widens a read: a table the plan refuses is refused, a rule
 * that cannot be projected admits no row, and a field the plan restricts or
 * masks is not readable.
 */

import { Effect } from 'effect'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import { readSetClosureOf } from '@/domain/models/app/tables/answer-read-set-service'
import {
  buildReadAccessPlan,
  CANONICAL_READ_POLICY,
  type ReadAccessPlan,
} from '@/domain/models/app/tables/read-access-plan-service'
import { projectRowRule } from '@/domain/models/app/tables/row-level-rule-projection-service'
import { loadSessionIdentity, type CallerIdentity } from '../permissions/caller-write-authority'
import { loadCurrentUserContext, rowRuleScopeOf } from '../permissions/row-level-enforcement'
import { readerRowsOf } from '../row-read-admission'
import { tableEffectiveRoles } from '../user-groups'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type {
  QueryFilterNode,
  TableRepository,
} from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App, Table } from '@/domain/models/app'

/** A filter that admits no row (rendered `1 = 0`). */
export const NO_ROW: QueryFilterNode = { or: [] }

/** What the reader may read of one table. */
export interface TableAccess {
  readonly table: Table
  /** Whether she may read the field `name`. */
  readonly readable: (name: string) => boolean
  /** The rows she may read: `undefined` for every live row. */
  readonly rows: QueryFilterNode | undefined
}

/** Who reads, and what the conditions' `$currentUser` resolves to for her. */
export interface ReadModelReader {
  readonly session: Readonly<UserSession>
  readonly role: string
  /** Her groups (un-prefixed), for the conditions a link or a masked field rewrites. */
  readonly groups: readonly string[]
  readonly signedOut: boolean
}

type Requirements = AuthRepository | DataSourceRepository | TableRepository | OrganizationBoundary

/** The readable columns of a plan: neither restricted nor masked. */
const readableOf =
  (plan: ReadAccessPlan) =>
  (name: string): boolean =>
    !plan.restrictedColumns.has(name) && plan.maskedColumns?.has(name) !== true

/** Two filters ANDed, either possibly absent. */
export const andFilters = (
  ...nodes: readonly (QueryFilterNode | undefined)[]
): QueryFilterNode | undefined => {
  const present = nodes.filter((node): node is QueryFilterNode => node !== undefined)
  if (present.length === 0) return undefined
  return present.length === 1 ? present[0] : { and: present }
}

/** The row-level read rule as the records list projects it: nothing, a clause, or no row. */
const ruleClause = (table: Table, ctx: CallerIdentity['ctx']): QueryFilterNode | undefined => {
  const projected = projectRowRule(table.rowLevelPermissions, 'read', ctx)
  if (projected === 'bypass' || projected === 'no-rlp') return undefined
  if (projected === 'empty' || projected === undefined) return NO_ROW
  return projected as QueryFilterNode
}

/** One table, judged for a caller whose identity was read. */
const judgeTable = (
  caller: {
    readonly app: App
    readonly session: Readonly<UserSession>
    readonly identity: CallerIdentity
  },
  table: Table,
  identityTable: boolean
): Effect.Effect<TableAccess | undefined, never, Requirements> =>
  Effect.gen(function* () {
    const { app, session, identity } = caller
    const signedOut = isGuestSession(session.userId)
    // The identity's context was read for the first table's rule; another
    // table's rule is read in its own scope.
    const ctx =
      identityTable || table.rowLevelPermissions === undefined
        ? identity.ctx
        : yield* loadCurrentUserContext(
            {
              userId: session.userId,
              role: identity.role,
              isUnrestricted: !signedOut && isAdminEquivalent(identity.role, app),
            },
            table.rowLevelPermissions,
            rowRuleScopeOf(table, app.tables)
          )
    const effectiveRoles = signedOut
      ? identity.effectiveRoles
      : tableEffectiveRoles(table, identity)
    const plan = buildReadAccessPlan({
      app,
      table,
      principal: { role: identity.role, effectiveRoles, isAuthenticated: !signedOut },
      policy: CANONICAL_READ_POLICY,
      rowContext: ctx,
    })
    if (!plan.allowed) return undefined
    const reader = { session, role: identity.role, groups: identity.groups }
    const { admission } = yield* readerRowsOf(app, table.name, reader)
    if (admission.kind === 'no-row') return undefined
    const granted: QueryFilterNode | undefined =
      admission.kind === 'granted-rows'
        ? { field: 'id', operator: 'in', value: admission.ids }
        : undefined
    return { table, readable: readableOf(plan), rows: andFilters(ruleClause(table, ctx), granted) }
  })

/**
 * What `session` may read of each of `tables` (by name; `undefined` where the
 * table is refused her), and who she is. Every caller of an app without
 * sign-in is the visitor with no session, judged as the records API judges her
 * there: a table opens to her when its read is open to everyone, its row rule
 * and its field read grants still apply. An account that no longer stands is
 * refused every table.
 */
export const readModelAccess = (
  app: App,
  session: Readonly<UserSession>,
  tables: readonly Table[]
): Effect.Effect<
  {
    readonly reader: ReadModelReader
    readonly access: ReadonlyMap<string, TableAccess | undefined>
  },
  never,
  Requirements
> =>
  Effect.gen(function* () {
    const signedOut = isGuestSession(session.userId)
    const [first] = tables
    const identity =
      first === undefined ? undefined : yield* loadSessionIdentity(app, session.userId, first)
    if (identity === undefined) {
      const reader = { session, role: '', groups: [], signedOut }
      return { reader, access: new Map(tables.map((table) => [table.name, undefined] as const)) }
    }
    const judged = yield* Effect.forEach(tables, (table) =>
      Effect.map(
        judgeTable({ app, session, identity }, table, table === first),
        (access) => [table.name, access] as const
      )
    )
    const reader = { session, role: identity.role, groups: identity.groups, signedOut }
    return { reader, access: new Map(judged) }
  }).pipe(Effect.withSpan('tables.read-model-access'))

/**
 * The tables an answer naming `named` can carry data of, for this reader: the
 * tables named, then the tables of their schema closure she may read (a lookup
 * or a rollup's source, a linked record's label), in closure order. A table
 * she may not read stays out of her read set, as it stays out of her answer.
 */
export const readSetTablesFor = (
  app: App,
  session: Readonly<UserSession>,
  named: readonly string[]
): Effect.Effect<readonly string[], never, Requirements> =>
  Effect.gen(function* () {
    const reached = readSetClosureOf(app, named)
      .filter((name) => !named.includes(name))
      .flatMap((name): readonly Table[] => {
        const table = app.tables?.find((candidate) => candidate.name === name)
        return table === undefined ? [] : [table]
      })
    if (reached.length === 0) return named
    const { access } = yield* readModelAccess(app, session, reached)
    return [
      ...named,
      ...reached.filter((table) => access.get(table.name) !== undefined).map((table) => table.name),
    ]
  }).pipe(Effect.withSpan('tables.read-model-read-set-tables'))
