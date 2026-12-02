/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { visitorReadJudgesOf } from '@/domain/models/app/tables/write-receipt-service'
import { provideDomain } from '@/infrastructure/logging/request-effect'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import {
  readRuleOf,
  resolveCaller,
  resolveHandshakeGrant,
  subscriptionGrantOf,
} from './subscription-grant'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { App } from '@/domain/models/app'
import type { RowReadRule } from '@/domain/models/app/tables/realtime-row-scope-service'
import type { Table } from '@/domain/models/app/tables/table'
import type { TableReadJudges } from '@/domain/models/app/tables/write-receipt-service'
import type { Context } from 'hono'

/**
 * How the caller of a write reads each table its answer may name: the grant a
 * table subscription of hers would be opened under (`subscription-grant.ts`),
 * so the receipt judges a table and a row exactly as realtime judges them for
 * a subscriber. The caller is the session the request carries, whatever the
 * entry point's own `auth`; a request with none is judged as a visitor.
 */

/** A signed-in caller: her grant on each table, a table she may not read left out. */
const sessionJudges = async (
  c: Context,
  app: App,
  session: Readonly<UserSession>,
  tables: readonly Table[]
): Promise<TableReadJudges> => {
  const caller = await resolveCaller(c, session.userId, app)
  const judged = await Promise.all(
    tables.map(async (table) => {
      // A grant that cannot be read leaves the table out, as a subscription refuses it.
      const grant = await resolveHandshakeGrant(c, session, caller, { table, app })
      return grant?.plan.allowed === true && grant.rows.kind !== 'no-row'
        ? [[table.name, readRuleOf(table, grant)] as const]
        : []
    })
  )
  return new Map<string, RowReadRule | undefined>(judged.flat())
}

/**
 * Whether a table's grant resolves with no database read once the caller's
 * role is known: no row rule (whose caller the guard loads) and no grants
 * kept for it (`auth.scopeTables`).
 */
const resolvesInMemory = (app: App, table: Table): boolean =>
  table.rowLevelPermissions === undefined && !(app.auth?.scopeTables ?? []).includes(table.name)

/** A caller as a subscription grant reads her: her account role and her groups. */
type GuardCaller = Parameters<typeof subscriptionGrantOf>[1]

/** The caller's role and groups, when the table middleware already resolved them for `c`. */
const resolvedCallerOf = (c: Context): GuardCaller | undefined => {
  const userRole: unknown = c.get('userRole')
  const userGroups: unknown = c.get('userGroups')
  return typeof userRole === 'string'
    ? { userRole, userGroups: Array.isArray(userGroups) ? (userGroups as readonly string[]) : [] }
    : undefined
}

/**
 * The grants a signed-in caller's tables resolve to in memory, the same
 * grant programs a subscription runs, run on the request's services at once.
 */
const inMemoryJudges = (
  c: Context,
  app: App,
  signedIn: { readonly session: Readonly<UserSession>; readonly caller: GuardCaller },
  tables: readonly Table[]
): TableReadJudges =>
  new Map<string, RowReadRule | undefined>(
    tables.flatMap((table) => {
      const grant = Effect.runSync(
        provideDomain(c, subscriptionGrantOf(signedIn.session, signedIn.caller, { table, app }))
      )
      return grant.plan.allowed && grant.rows.kind !== 'no-row'
        ? [[table.name, readRuleOf(table, grant)] as const]
        : []
    })
  )

/**
 * The judges of the tables named, for the caller of `c`: at once when they
 * need no database read (a visitor, or a caller whose role the request already
 * resolved, on tables with no row rule), otherwise as a read to run.
 */
export const writeReceiptJudgesOf =
  (app: App) =>
  (
    c: Context,
    tableNames: readonly string[]
  ): TableReadJudges | (() => Promise<TableReadJudges>) => {
    const tables = (app.tables ?? []).filter((table) => tableNames.includes(table.name))
    const session = getSessionContext(c)
    if (session === undefined || isGuestSession(session.userId))
      return visitorReadJudgesOf(app, tables)
    const caller = resolvedCallerOf(c)
    return caller !== undefined && tables.every((table) => resolvesInMemory(app, table))
      ? inMemoryJudges(c, app, { session, caller }, tables)
      : () => sessionJudges(c, app, session, tables)
  }
