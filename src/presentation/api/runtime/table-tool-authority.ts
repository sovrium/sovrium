/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Who an AI table tool admits, judged once for every surface that has to say
 * it: the MCP tools themselves (`api/mcp/`), and the OAuth consent screen
 * (`api/auth/oauth-consent-routes.ts`), which tells the account, before it
 * signs a client in, which tables that client will reach as her.
 *
 * Both surfaces ask the SAME questions here, so the screen cannot name a table
 * the tools refuse her, nor leave out one they serve her through a group:
 *
 * - whose authority it is ({@link lookUpAuthority}): the account role, its
 *   group memberships and its assignment roles, each looked up only when some
 *   grant could make it count ({@link appGrantsReferenceGroups},
 *   {@link tablesCountAccessRoles});
 * - whether a table's `permissions` admit that authority to one tool's
 *   operation ({@link passesTablePermission}), through the records API's own
 *   evaluators over the records API's own effective roles;
 * - whether her list of the table answers her ({@link readerListsTable}): the
 *   read gate admits her and the list admits her at least one row, which is
 *   where a table none of whose fields she may read drops out;
 * - and so whether `tools/list` offers her a tool of the table
 *   ({@link tableToolIsOffered}).
 *
 * The decisions are pure. The lookups (her groups, her assignment roles, her
 * list's row admission) are handed in as effects, so each surface runs them on
 * its own runtime (the MCP tools on the domain runtime, the consent screen
 * inside its request's program).
 */

import { Effect } from 'effect'
import {
  extractGroupNames,
  toGroupReference,
} from '@/domain/models/app/auth/groups/group-reference'
import { isOrganizationReference } from '@/domain/models/app/auth/organizations-service'
import {
  hasCreatePermissionForRoles,
  hasDeletePermissionForRoles,
  hasReadPermissionForRoles,
  hasUpdatePermissionForRoles,
} from '@/domain/models/app/auth/permission-evaluator-service'
import { effectiveRolesOnTable } from '@/domain/models/app/tables/caller-record-gate-service'
import type { App, Table } from '@/domain/models/app'
import type { TableToolOperation } from '@/domain/models/app/auth/mcp-tool-name-service'
import type { TableGateScope } from '@/domain/models/app/auth/permission-evaluator-service'

export interface CallerAuthority {
  /** The account role the records API would see for this user. */
  readonly role: string
  /** `role` plus one `group:<name>` entry per membership. */
  readonly effectiveRoles: readonly string[]
  /** The group memberships themselves (un-prefixed), empty when none could matter. */
  readonly groups: readonly string[]
  /**
   * Every `user_access` role the caller holds — counted, as on the records
   * route, only on a table with row-level rules.
   */
  readonly accessRoles: readonly string[]
}

/** Table-level operations whose grants may name a group. */
const GROUP_BEARING_OPERATIONS = ['read', 'create', 'update', 'delete'] as const

/** The table's own grants, those of its `override` block, and its field read grants. */
const grantsOf = (table: Table): readonly unknown[] => {
  const permissions = table.permissions as Readonly<Record<string, unknown>> | undefined
  if (permissions === undefined) return []
  const override = permissions['override'] as Readonly<Record<string, unknown>> | undefined
  const fieldGrants = (
    (permissions['fields'] as readonly Readonly<Record<string, unknown>>[] | undefined) ?? []
  ).map((entry) => entry['read'])
  return [
    ...GROUP_BEARING_OPERATIONS.flatMap((operation) => [
      permissions[operation],
      override?.[operation],
    ]),
    // A field read grant may name a group too, and the records the tools hand
    // back are filtered by it.
    ...fieldGrants,
  ]
}

/** Whether a grant names a group, or a role held inside a customer organisation. */
const namesMembership = (grant: unknown): boolean =>
  extractGroupNames(grant).length > 0 ||
  (Array.isArray(grant) &&
    grant.some((entry) => typeof entry === 'string' && isOrganizationReference(entry)))

/**
 * True when some table-level or field read grant anywhere in the app names a
 * group or a role inside an organisation, which one lookup answers
 * (`getUserGroups`). Scanning every table rather than the called one keeps an `inherit`ed
 * grant covered without re-resolving the inheritance chain. When nothing names
 * either, the memberships cannot change any answer and the lookup is skipped.
 */
export const appGrantsReferenceGroups = (app: Readonly<App>): boolean =>
  (app.tables ?? []).some((table) => grantsOf(table).some(namesMembership))

/**
 * True when assignment roles can count on one of `tables`: they do only on a
 * table with row-level rules, as on the records route, so elsewhere the lookup
 * is skipped.
 */
export const tablesCountAccessRoles = (tables: readonly Table[]): boolean =>
  tables.some((table) => table.rowLevelPermissions !== undefined)

/** The authority of an account role with its looked-up memberships and assignment roles. */
export const callerAuthorityOf = (
  role: string,
  groups: readonly string[],
  accessRoles: readonly string[]
): CallerAuthority => ({
  role,
  effectiveRoles: [role, ...groups.map(toGroupReference)],
  groups,
  accessRoles,
})

/** Who an authority is looked up for: the account role, and the user when there is one. */
export interface AuthorityAccount {
  readonly role: string
  readonly userId: string | undefined
}

/** The two lookups an authority is read with, each run on the asking surface's own runtime. */
export interface AuthorityLookups<E, RGroups, RAccess = RGroups> {
  readonly groupsOf: (userId: string) => Effect.Effect<readonly string[], E, RGroups>
  readonly accessRolesOf: (userId: string) => Effect.Effect<readonly string[], E, RAccess>
}

/**
 * The account's authority over `tables`, looked up ONCE however many tables
 * are asked about: her groups only when some grant names one
 * ({@link appGrantsReferenceGroups}), her assignment roles only when one of the
 * tables has row-level rules ({@link tablesCountAccessRoles}), and neither for
 * an account with no user. Never cached: a withdrawn membership or assignment
 * counts no more on the next question. {@link authorityOnTable} narrows the
 * result to one table.
 */
export const lookUpAuthority = <E, RGroups, RAccess>(
  app: Readonly<App>,
  account: AuthorityAccount,
  tables: readonly Table[],
  lookups: AuthorityLookups<E, RGroups, RAccess>
): Effect.Effect<CallerAuthority, E, RGroups | RAccess> =>
  Effect.gen(function* () {
    const { userId } = account
    const groups =
      userId !== undefined && appGrantsReferenceGroups(app) ? yield* lookups.groupsOf(userId) : []
    const accessRoles =
      userId !== undefined && tablesCountAccessRoles(tables)
        ? yield* lookups.accessRolesOf(userId)
        : []
    return callerAuthorityOf(account.role, groups, accessRoles)
  })

const TABLE_PERMISSION_CHECKS: Readonly<
  Record<
    TableToolOperation,
    (table: Table, effectiveRoles: readonly string[], scope: TableGateScope) => boolean
  >
> = {
  read: hasReadPermissionForRoles,
  list: hasReadPermissionForRoles,
  create: hasCreatePermissionForRoles,
  update: hasUpdatePermissionForRoles,
  delete: hasDeletePermissionForRoles,
}

/**
 * The table's own `permissions` for the operation a tool performs — read and
 * list against `permissions.read`, the three writes against their own grant —
 * evaluated by the records API's evaluator over the records API's own
 * effective roles (assignment roles count on a table with row-level rules).
 * Every table has its five tools; this decides who may call each.
 */
export const passesTablePermission = (
  app: Readonly<App>,
  table: Table,
  operation: TableToolOperation,
  authority: CallerAuthority
): boolean =>
  TABLE_PERMISSION_CHECKS[operation](table, effectiveRolesOnTable(table, authority), app)

/** True for the operations of a table's READ tools: `list` and `read`. */
export const isReadOperation = (operation: TableToolOperation): boolean =>
  operation === 'list' || operation === 'read'

/**
 * The caller's authority on `table`, from an authority resolved WITH her
 * assignment roles: they count only on a table with row-level rules, as on
 * the records route, so elsewhere they are dropped.
 */
export const authorityOnTable = (authority: CallerAuthority, table: Table): CallerAuthority =>
  table.rowLevelPermissions === undefined && authority.accessRoles.length > 0
    ? { ...authority, accessRoles: [] }
    : authority

/** Who reads a table's list: the account role the records API sees, and its groups. */
export interface TableListReader {
  readonly role: string
  readonly groups: readonly string[]
}

/** The row admission of a reader's list, as the records API's `readerRowsOf` answers it. */
export interface ListRowAdmission {
  readonly admission: { readonly kind: string }
}

/**
 * Whether the records list answers an account with `authority` on `table`: the
 * table's read gate admits her, and her list of it admits her at least one row
 * (`rowsOf`, the records API's own row admission, asked only past the gate). A
 * list that admits no row is answered as a table that does not exist, and so
 * is one none of whose fields she may read.
 */
export const readerListsTable = <E, R>(
  app: Readonly<App>,
  table: Table,
  authority: CallerAuthority,
  rowsOf: (reader: TableListReader) => Effect.Effect<ListRowAdmission, E, R>
): Effect.Effect<boolean, E, R> =>
  passesTablePermission(app, table, 'read', authority)
    ? Effect.map(
        rowsOf({ role: authority.role, groups: authority.groups }),
        (rows) => rows.admission.kind !== 'no-row'
      )
    : Effect.succeed(false)

/**
 * Whether `tools/list` offers an account a tool of `table` for `operation`:
 * a read tool where her list of the table
 * answers her (`listsTable`, from {@link readerListsTable}); a write tool where
 * the table's `permissions` admit her to that write, so a table she may write
 * without reading keeps its write tools.
 */
export const tableToolIsOffered = (
  app: Readonly<App>,
  table: Table,
  operation: TableToolOperation,
  input: { readonly authority: CallerAuthority; readonly listsTable: boolean }
): boolean =>
  isReadOperation(operation)
    ? input.listsTable
    : passesTablePermission(app, table, operation, input.authority)
