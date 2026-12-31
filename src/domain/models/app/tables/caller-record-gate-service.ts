/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * THE caller-record gate: may this reader read rows of this table, and which?
 *
 * A record reaches a person through several doors — the records API, a page
 * that draws it, a hosted form that names it as the record its page showed —
 * and if each assembled the reader on its own, from whatever it happened to
 * have (the page from the full session, the hosted form from an id and a role,
 * the records API from a session with no email), each assembly would answer a
 * different question, with access defects in both directions: the app's top
 * role refused a record its page showed it, a rule naming the reader's email
 * refusing her own rows and serving blank ones, and a role a `user_access`
 * assignment gives opening, on a page, tables the records API keeps shut.
 *
 * So the reader is ONE shape — {@link CallerReader}, everything a read decision
 * reads about a person — and the decision is ONE function over it,
 * {@link callerTableGate}: the table's read grant over the roles that count on
 * that table ({@link effectiveRolesOnTable}) — judged by the one table-level
 * read verdict every door asks ({@link judgeTableReadGrant}) — then its
 * row-level read rule for that reader. How the reader is gathered differs by runtime (a page has the
 * session in hand, a use-case reads the account through its ports), so each
 * door builds it once per request; what it is, and what is decided from it,
 * does not differ.
 */

import {
  servesMountedOperator,
  servesNoAuthVisitor,
} from '@/domain/models/app/auth/anonymous-grant-service'
import { isGroupReference, toGroupReference } from '@/domain/models/app/auth/groups/group-reference'
import { isOrganizationReference } from '@/domain/models/app/auth/organizations-service'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import {
  judgeTableReadGrant,
  judgeVisitorTableReadGrant,
  type ReadGrantTable,
} from '@/domain/models/app/auth/table-read-grant-service'
import {
  buildReadAccessPlan,
  CANONICAL_READ_POLICY,
  fullAccessReadPlan,
  type ReadAccessPlan,
  type ReadPrincipal,
  type TableLike,
} from './read-access-plan-service'
import { readerRowRule, type ReaderRowRule } from './reader-row-rule-service'
import { isWriteOnlyField } from './write-only-field-service'
import type { ReaderFacts } from './row-level-evaluator-service'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'

type RecordRow = Readonly<Record<string, unknown>>

/** Everything a read decision reads about one signed-in person. */
export interface CallerReader {
  readonly userId: string
  /** The account role. */
  readonly role: string
  /** The address `$currentUser.email` resolves to; absent when the account has none. */
  readonly email?: string | undefined
  /** The groups she belongs to, un-prefixed. */
  readonly groups: readonly string[]
  /** Every role her `user_access` assignments give her — counted only where rules govern rows. */
  readonly accessRoles: readonly string[]
  /** The app's top role (or the built-in `admin`): reads every row a rule would scope. */
  readonly isUnrestricted: boolean
}

/**
 * The roles one table's grant is asked about for a caller: her account role
 * (first), a `group:<name>` entry per group, and — on a table that declares
 * `rowLevelPermissions`, and only there — the roles her assignments give her.
 * The records API's own set: an assignment opens the rows its rule picks, and
 * on a table with no rule there is nothing for it to pick.
 */
export const effectiveRolesOnTable = (
  table: Readonly<{ rowLevelPermissions?: unknown }> | undefined,
  caller: Readonly<{
    role: string
    groups: readonly string[]
    accessRoles?: readonly string[] | undefined
  }>
): readonly string[] => {
  const overlay = table?.rowLevelPermissions === undefined ? [] : (caller.accessRoles ?? [])
  return [...new Set([caller.role, ...caller.groups.map(toGroupReference), ...overlay])]
}

/**
 * The reader a server-rendered page holds: its session, as the request
 * hydrated it. The page's `user_access` overlay (`effectiveRoles`, which its
 * own `access` guard reads) is the account role plus the assignment roles, so
 * those are the entries that are neither the account role nor a group.
 */
export const callerReaderFromSession = (
  session: SessionInfo | undefined,
  app: Pick<App, 'auth'>
): CallerReader | undefined =>
  session === undefined
    ? undefined
    : {
        userId: session.userId,
        role: session.role,
        email: session.email,
        groups: session.groups ?? [],
        accessRoles: (session.effectiveRoles ?? []).filter(
          (entry) =>
            entry !== session.role && !isGroupReference(entry) && !isOrganizationReference(entry)
        ),
        isUnrestricted: isAdminEquivalent(session.role, app),
      }

/** The principal a table's read plan is built for, the reader's roles counted as on that table. */
export const tableReadPrincipal = (
  table: Readonly<{ rowLevelPermissions?: unknown }> | undefined,
  reader: CallerReader | undefined
): ReadPrincipal =>
  reader === undefined
    ? { role: '', effectiveRoles: [''], isAuthenticated: false }
    : {
        role: reader.role,
        effectiveRoles: effectiveRolesOnTable(table, reader),
        isAuthenticated: true,
      }

/**
 * One table's read gates for one reader, asked before any row of it is read:
 *
 *  - `refused` — she may read no row of it: the read grant refuses her, it is
 *    not a declared table, or its rule names the signed-in person and she is
 *    not signed in;
 *  - `open` — `rule` says whether a row is hers (`all` admits every row; a
 *    `check` is asked with her assignments), and `plan` names the columns she
 *    may not read.
 *
 * An app with no `auth` block has no signed-in reader: every reader is a
 * visitor with no session, judged as the records API judges her. A table that
 * does not open `read` to everyone (`anonymousGrant`) is refused; one that does
 * is read under the plan of a reader with no session (her field read grants,
 * the write-only columns withheld) and the table's row-level read rule for
 * her ({@link readerRowRule}: a rule naming the signed-in person admits no
 * row). Nobody is unrestricted there. The one exception is the operator
 * console mounted into an app ({@link servesMountedOperator}), whose reader the
 * host app's sign-in has already admitted: every row, less the write-only
 * columns ({@link fullAccessReadPlan}). A name the app does not declare is open
 * with no plan.
 */
export type CallerTableGate =
  | { readonly kind: 'refused' }
  | {
      readonly kind: 'open'
      readonly plan: ReadAccessPlan | undefined
      readonly rule: Exclude<ReaderRowRule, { readonly kind: 'none' }>
    }

/**
 * {@link callerTableGate} in an app with no `auth` block: the mounted console's
 * full access, else the gate of a visitor with no session.
 */
const noAuthTableGate = (
  app: App,
  table: TableLike | undefined,
  unlockedReadPasswords: ReadonlySet<string> | undefined
): CallerTableGate => {
  if (table === undefined) return { kind: 'open', plan: undefined, rule: { kind: 'all' } }
  if (servesMountedOperator(app)) {
    return { kind: 'open', plan: fullAccessReadPlan(app, table), rule: { kind: 'all' } }
  }
  // A visitor holds only the tables that open `read` to everyone, and those
  // whose `readPassword` she typed on a page that asks for it.
  if (judgeVisitorTableReadGrant(table, unlockedReadPasswords, app)._tag !== 'Allowed') {
    return { kind: 'refused' }
  }
  const rule = readerRowRule(table, undefined, app)
  if (rule.kind === 'none') return { kind: 'refused' }
  return { kind: 'open', plan: visitorReadPlan(app, table, unlockedReadPasswords), rule }
}

/** The read plan of a reader with no session, as the records API builds it. */
const visitorReadPlan = (
  app: App,
  table: TableLike,
  unlockedReadPasswords?: ReadonlySet<string>
): ReadAccessPlan =>
  buildReadAccessPlan({
    app,
    table,
    principal: tableReadPrincipal(table, undefined),
    policy: CANONICAL_READ_POLICY,
    unlockedReadPasswords,
  })

export const callerTableGate = (
  app: App,
  tableName: string,
  reader: CallerReader | undefined,
  /** The table passwords a visitor typed on a page; counted for a reader with no session. */
  unlockedReadPasswords?: ReadonlySet<string>
): CallerTableGate => {
  const table = (app.tables ?? []).find((t) => t.name === tableName) as TableLike | undefined
  if (!app.auth) return noAuthTableGate(app, table, unlockedReadPasswords)
  if (table === undefined) return { kind: 'refused' }
  const principal = tableReadPrincipal(table, reader)
  const signedOut = !principal.isAuthenticated
  const caller = { effectiveRoles: principal.effectiveRoles, signedOut, unlockedReadPasswords }
  if (judgeTableReadGrant(table as ReadGrantTable, caller, app)._tag !== 'Allowed') {
    return { kind: 'refused' }
  }
  const policy = CANONICAL_READ_POLICY
  const plan = buildReadAccessPlan({ app, table, principal, policy, unlockedReadPasswords })
  const rule = readerRowRule(table, reader, app)
  return rule.kind === 'none' ? { kind: 'refused' } : { kind: 'open', plan, rule }
}

/**
 * May the visitor of an app with no `auth` block read every one of `fields` of
 * `tableName`? The table must be open to her ({@link callerTableGate}: it opens
 * `read` to everyone and its row-level read rule does not name the signed-in
 * person), and no field withheld by her field read grants nor write-only,
 * which no one reads. A name the app does not declare, and the operator
 * console mounted into an app, are not refused but for a write-only column.
 * Asked only of an app with no `auth` block.
 */
export const noAuthColumnsReadable = (
  app: App,
  tableName: string,
  fields: readonly string[]
): boolean => {
  const gate = callerTableGate(app, tableName, undefined)
  if (gate.kind === 'refused') return false
  const withheld = gate.plan?.restrictedColumns
  return fields.every(
    (f) => !isWriteOnlyField(app, tableName, f) && (withheld === undefined || !withheld.has(f))
  )
}

/**
 * The read plan of an app with no `auth` block for `table`: the plan of a
 * reader with no session, as the records API builds it (refused when the table
 * does not open `read` to everyone; her field read grants and the write-only
 * columns withheld otherwise), or the mounted console's full access
 * ({@link fullAccessReadPlan}); `undefined` for a table the app does not
 * declare. Rows are not part of a plan: the row-level rule is
 * {@link callerTableGate}'s.
 */
export const noAuthReadPlan = (
  app: App,
  table: TableLike | undefined,
  /** The table passwords the visitor typed on a page, which open a table naming one. */
  unlockedReadPasswords?: ReadonlySet<string>
): ReadAccessPlan | undefined => {
  if (table === undefined) return undefined
  return servesNoAuthVisitor(app)
    ? visitorReadPlan(app, table, unlockedReadPasswords)
    : fullAccessReadPlan(app, table)
}

/**
 * Whether the gate admits `record`, judged against the reader's loaded context
 * (`loadCurrentUserContext`). A gate that refused admits nothing.
 */
export const gateAdmitsRecord = (
  gate: CallerTableGate,
  record: RecordRow,
  context: ReaderFacts
): boolean => {
  if (gate.kind === 'refused') return false
  return gate.rule.kind === 'all' || gate.rule.admits(record, context)
}
