/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who a chat read answers to, and which rows of a table it may answer with.
 *
 * A chat read — a record query, a `query_<table>` / `count_<table>` tool call,
 * the tool list advertised to the model — answers exactly what the records API
 * answers the same caller. It asks the records API's own gates rather than
 * re-deriving them:
 *
 *  - which tables, through {@link chatTableRoles}: the ONE effective-role set
 *    every table gate asks (`tableEffectiveRoles`) — the account role, a
 *    `group:<name>` entry per group and, on a table with row-level rules, every
 *    role an assignment (`user_access`) gives her;
 *  - which rows, through `resolveChatRowScope` (`chat-row-scope.ts`): the
 *    records read gate for a named caller (`callerReadScope`), whose row-level
 *    read rule is ANDed onto the read in SQL — over the live rows only
 *    (`readScopeOf`): a row in the trash is never listed, counted, summed or
 *    averaged — and only over the rows the records list admits her
 *    (`chatReaderRows`): on a table whose fields she may not read, the rows a
 *    grant admits, or none at all.
 *
 * A declared agent reads under its declared role and has no user identity: its
 * reach is a property of the config, so no row rule narrows it here. When it
 * answers a signed-in person, though, it reads the INTERSECTION of that reach
 * and hers ({@link ChatReader.answering}): a table both may read, rows both row
 * rules admit, columns both may read. Every gate below asks both principals, so
 * the narrowing lives here once rather than in each tool. A caller with no
 * identity under a table's row-level rule reads the rows the records API lists
 * a request with no session: a rule naming no one applies as written, in SQL,
 * and one naming the signed-in person, or that cannot be resolved, admits none.
 *
 * A visitor signed in to nothing is a person too ({@link signedOutReader}): an
 * agent open to everyone answers her within what the records API serves a
 * signed-out request — the tables whose resolved read is `'all'`, their public
 * fields, their live rows.
 */

import { Effect } from 'effect'
import { isSignedOut } from '@/application/use-cases/agents/chat-turn/reader-rows'
import { judgeTableGrant } from '@/application/use-cases/tables/permissions/authorize-record-verbs'
import {
  buildEffectiveRoles,
  getUserAccessRoles,
  getUserGroups,
  tableEffectiveRoles,
  type TableGateCaller,
} from '@/application/use-cases/tables/user-groups'
import { getUserRole } from '@/application/use-cases/tables/user-role'
import { relatedValuesRefusedTo } from '@/domain/models/app/tables/lookup-link-service'
import {
  admitsSignedOut,
  type ReadPrincipal,
} from '@/domain/models/app/tables/read-access-plan-service'
import { getSessionContext } from '@/presentation/api/runtime/context-helpers'
import { readableColumnsForTable, type ProjectedTable } from './chat-table-projection'
import type {
  AuthDatabaseError,
  AuthRepository,
} from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import type { App, Table } from '@/domain/models/app'
import type { TableGateScope } from '@/domain/models/app/auth/permission-evaluator-service'
import type { Context } from 'hono'

/** The principal a chat turn reads as. */
export interface ChatReader extends TableGateCaller {
  /** The signed-in user the records gate judges rows for; absent for no one. */
  readonly userId?: string | undefined
  /** True for a declared agent, which reads under its declared role. */
  readonly agent?: boolean | undefined
  /**
   * The signed-in person a declared agent is answering. The agent then never
   * shows her more than she may read herself: every gate asks her too, and the
   * answer is what BOTH may read.
   */
  readonly answering?: ChatReader | undefined
}

/** What a chat read needs from the server to judge a reader's rows. */
export type ChatReadRequirements = AuthRepository | DataSourceRepository | TableRepository

/** A reader holding only `role` — a declared agent, or a caller with no session. */
export const roleOnlyReader = (role: string, agent: boolean): ChatReader => ({
  role,
  groups: [],
  accessRoles: [],
  agent,
})

/**
 * A caller signed in to nothing, in an app with sign-in or one without. The
 * empty role is the read plan's "no session" ({@link ReadPrincipal}): a table
 * whose resolved read is `'all'`, its public fields, and the rows its row-level
 * rule admits a request with no session. A new object per turn: a turn's
 * answers are kept on its reader (`chatReaderRows`), so a shared one would
 * outlive the turn.
 */
export const signedOutReader = (): ChatReader => roleOnlyReader('', false)

/**
 * A declared agent's reader: its declared role alone, narrowed to `caller`'s
 * reach when it answers a person — signed in, or signed in to nothing
 * ({@link signedOutReader}). A schedule has no caller.
 */
export const agentReader = (role: string, caller: ChatReader | undefined): ChatReader => ({
  ...roleOnlyReader(role, true),
  ...(caller !== undefined && { answering: caller }),
})

/** The effective roles the records route asks of `reader` on `tableName`. */
export const chatTableRoles = (
  app: App | undefined,
  tableName: string,
  reader: ChatReader
): readonly string[] =>
  tableEffectiveRoles(
    app?.tables?.find((table) => table.name === tableName),
    reader
  )

/**
 * The table's read verdict for `reader`, over the records route's effective roles
 * for it — and for the person it answers, when it answers one. A signed-out
 * reader passes only where the records API admits a signed-out request
 * (`admitsSignedOut`): the evaluator alone answers `'authenticated'` for every
 * role, the empty one included.
 */
export const passesChatTableGate = (
  app: App | undefined,
  tables: ReadonlyArray<{ readonly name: string; readonly permissions?: unknown }>,
  table: { readonly name: string; readonly permissions?: unknown },
  reader: ChatReader
): boolean =>
  judgeTableGrant(table as Table, 'read', {
    effectiveRoles: chatTableRoles(app, table.name, reader),
    allTables: (app === undefined ? tables : { auth: app.auth, tables }) as TableGateScope,
    // A signed-out reader is judged by `admitsSignedOut` below, as the records API judges her.
    signedOut: false,
  })._tag === 'Allowed' &&
  (app === undefined ||
    !isSignedOut(reader) ||
    admitsSignedOut(app, table as Parameters<typeof admitsSignedOut>[1])) &&
  (reader.answering === undefined || passesChatTableGate(app, tables, table, reader.answering))

/**
 * The columns `reader` alone may read in `table`: those its field read rules
 * admit, less every lookup, rollup or count into a related table or field she
 * may not read and every formula over one ({@link relatedValuesRefusedTo}) —
 * the records API leaves each of them out of her read, so no tool advertises,
 * returns or filters on one.
 */
const ownReadableColumns = (
  app: App | undefined,
  table: ProjectedTable,
  reader: ChatReader
): ReadonlyArray<string> => {
  const principal: ReadPrincipal = {
    role: reader.role,
    effectiveRoles: chatTableRoles(app, table.name, reader),
    isAuthenticated: reader.role !== '',
  }
  const readable = readableColumnsForTable(app, table, principal)
  if (app === undefined) return readable
  const refused = relatedValuesRefusedTo(app, table.name, {
    role: reader.role,
    groups: reader.groups,
    signedOut: isSignedOut(reader),
  })
  return readable.filter((column) => !refused.has(column))
}

/**
 * The columns a chat read of `table` may answer with: the reader's own, and for
 * an agent answering a person, only those she may read too — with the columns
 * that narrowing withholds from the agent's own reach.
 */
export const chatReadableColumns = (
  app: App | undefined,
  table: ProjectedTable,
  reader: ChatReader
): {
  readonly readableColumns: ReadonlyArray<string>
  readonly withheldColumns?: ReadonlyArray<string>
} => {
  const own = ownReadableColumns(app, table, reader)
  if (reader.answering === undefined) return { readableColumns: own }
  const theirs = new Set(chatReadableColumns(app, table, reader.answering).readableColumns)
  return {
    readableColumns: own.filter((column) => theirs.has(column)),
    withheldColumns: own.filter((column) => !theirs.has(column)),
  }
}

/**
 * Resolve the current user's role AND group memberships from the authenticated
 * session, returning both the bare role and the effective-role list that table
 * RBAC is evaluated against.
 *
 * The stored role is judged against the app's declared roles: a name the app
 * no longer declares grants nothing, exactly as on the records API.
 *
 * Groups matter here because a table permission may name `group:<name>`, which
 * a bare role string can never match. Unlike the HTTP table routes there is no
 * `enrichUserRole` middleware on this path, so the lookup is made explicitly —
 * `getUserGroups` is documented as a plain async lookup with no request
 * context for exactly this caller shape, and never throws.
 *
 * The assignment roles are resolved too, and count on a table with row-level
 * rules exactly as on the records route (`chatTableRoles`); the user's id goes
 * with them, so the records read gate can judge her rows.
 */
export const resolveUserPrincipal = (
  c: Context,
  app: App | undefined
): Effect.Effect<ChatPrincipal, AuthDatabaseError, AuthRepository | DataSourceRepository> =>
  Effect.gen(function* () {
    const session = getSessionContext(c)
    // No session is the anonymous visitor: she reads, counts and triggers only
    // what the records API and the trigger route serve a request with no session.
    if (session === undefined) {
      return { userRole: '', effectiveRoles: [''], reader: signedOutReader() }
    }
    // The records route's own lookups: the assignment roles fail closed (an
    // unreadable overlay grants nothing) and only count on a table with
    // row-level rules (`chatTableRoles`).
    const [userRole, userGroups, accessRoles] = yield* Effect.all([
      getUserRole(session.userId, app ?? {}),
      getUserGroups(session.userId),
      getUserAccessRoles(session.userId),
    ])
    return {
      userRole,
      effectiveRoles: buildEffectiveRoles(userRole, userGroups),
      reader: { role: userRole, groups: userGroups, accessRoles, userId: session.userId },
    }
  })

/** The caller a chat turn reads as: her bare role, her effective roles, and her reader. */
export interface ChatPrincipal {
  readonly userRole: string
  readonly effectiveRoles: readonly string[]
  readonly reader: ChatReader
}

/**
 * The person a declared agent answers: the signed-in caller, or
 * {@link signedOutReader} for a visitor signed in to nothing — in an app with
 * sign-in, and in one without, where every caller is that visitor and holds
 * only the tables that open `read` to everyone. The agent never shows her more
 * than its declared reach and hers both admit.
 */
export const agentCaller = (
  c: Context,
  app: App
): Effect.Effect<ChatReader, AuthDatabaseError, AuthRepository | DataSourceRepository> =>
  getSessionContext(c) === undefined
    ? Effect.sync(signedOutReader)
    : Effect.map(resolveUserPrincipal(c, app), (principal) => principal.reader)
