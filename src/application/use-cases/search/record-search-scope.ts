/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * How far the RECORD half of a command-palette search reaches for one caller:
 * which tables it scans, which of their searchable columns, and which rows —
 * each answered as the records API answers the same reader.
 */

import { Effect } from 'effect'
import { buildSyntheticSession } from '@/application/use-cases/automations/build-guest-session'
import { judgeTableGrant } from '@/application/use-cases/tables/permissions/authorize-record-verbs'
import { loadCurrentUserContext } from '@/application/use-cases/tables/permissions/row-level-enforcement'
import { rowRuleScopeOf } from '@/application/use-cases/tables/permissions/row-rule-chain-matches'
import { readerRowsOf } from '@/application/use-cases/tables/row-read-admission'
import { tableEffectiveRoles } from '@/application/use-cases/tables/user-groups'
import { servesNoAuthVisitor } from '@/domain/models/app/auth/anonymous-grant-service'
import { GUEST_USER_ID } from '@/domain/models/app/auth/guest-session'
import { SIGNED_OUT_VISITOR_ROLE } from '@/domain/models/app/auth/permission-evaluation'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import { effectiveRolesOnTable } from '@/domain/models/app/tables/caller-record-gate-service'
import {
  admitsNothing,
  buildReadAccessPlan,
  CANONICAL_READ_POLICY,
  type ReadAccessPlan,
  type ReadPrincipal,
  type TableLike,
} from '@/domain/models/app/tables/read-access-plan-service'
import { searchableTextColumns } from '@/domain/models/app/tables/searchable-text-columns'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { DataSourceRepository } from '@/application/ports/repositories/tables/data-source-repository'
import type { QueryFilterNode } from '@/application/ports/repositories/tables/table-repository'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { App } from '@/domain/models/app'
import type { RecordSearchReader } from '@/domain/models/app/pages/record-search-box-service'
import type { CurrentUserContext } from '@/domain/models/app/tables/row-level-evaluator-service'
import type { RowReadAdmission } from '@/domain/models/app/tables/row-read-admission-service'

/**
 * The text column names of a table that are searchable as text.
 *
 * Delegates to the shared domain definition so this list and the one the FTS
 * index is built over cannot drift — see `domain/utils/database/
 * searchable-text-columns.ts` for why a divergence would fail closed.
 */
const searchableColumns = (table: NonNullable<App['tables']>[number]): readonly string[] =>
  searchableTextColumns(table.fields)

/**
 * A signed-in reader, as the records route resolves her for a table gate: her
 * account role, the groups she belongs to (un-prefixed), and every role her
 * `user_access` assignments give her.
 */
export interface RecordReader {
  readonly userId: string
  readonly role: string
  readonly groups: readonly string[]
  readonly accessRoles: readonly string[]
}

/**
 * How far the RECORD half of a palette search may reach.
 *
 * The palette answers with two kinds of result and they carry different risk.
 * PAGE results are declared static pages and `contentDir` markdown, filtered by
 * the page-access check the router applies — so an anonymous reader searching a
 * public documentation site is a legitimate, load-bearing use, and a gated page
 * answers only a reader who may open it. RECORD results are table rows, whose
 * `label` is a raw value from whichever text column matched. One gate for both
 * made the endpoint an anonymous read primitive over the whole database; gating
 * it on a session would break the public docs search. Hence three.
 */
export type RecordSearchScope =
  /**
   * No `auth`: a visitor with no session, as the records API reads her — the
   * tables opening `read` to everyone (`anonymousGrant`), and those whose
   * `readPassword` she typed on a page, narrowed by each one's row-level read
   * rule and field read grants for her.
   */
  | { readonly kind: 'visitor'; readonly unlockedReadPasswords?: ReadonlySet<string> }
  /** Auth IS configured and the caller has no session: pages only, no rows. */
  | { readonly kind: 'pages-only' }
  /** A signed-in caller: rows scoped by the composed read plan. */
  | { readonly kind: 'scoped'; readonly reader: RecordReader }

/** What one table's scan may match for THIS caller. */
export interface TableScan {
  readonly columns: readonly string[]
  readonly rowFilter: QueryFilterNode | undefined
}

/**
 * A visitor with no session, as the records route resolves her: the guest
 * placeholder, under which no `$currentUser` value resolves.
 */
const VISITOR: RecordReader = {
  userId: GUEST_USER_ID,
  role: GUEST_USER_ID,
  groups: [],
  accessRoles: [],
}

/**
 * The reader's row-level context for a table, only when its read rule needs one:
 * the records route's own lookup, scope and admin-equivalent bypass.
 */
const rowContextFor = (
  app: App,
  table: NonNullable<App['tables']>[number],
  reader: RecordReader
): Effect.Effect<
  CurrentUserContext | undefined,
  never,
  DataSourceRepository | AuthRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const rlp = table.rowLevelPermissions
    if (rlp?.read?.when === undefined) return undefined
    return yield* loadCurrentUserContext(
      {
        userId: reader.userId,
        role: reader.role,
        isUnrestricted: isAdminEquivalent(reader.role, app),
      },
      rlp,
      rowRuleScopeOf(table, app.tables)
    )
  })

/**
 * Whether the records search answers `table` for `reader`, by the table read
 * verdict: a signed-in reader by her role, groups and (on a table with
 * row-level rules) access assignments; a visitor by what opens to everyone and
 * the table passwords she typed. The page drawing a records search box asks
 * the same verdict through `recordSearchTableOpen`
 * (`record-search-scope.test.ts` pins that both answer alike).
 */
export const endpointTableOpen = (
  app: App,
  table: NonNullable<App['tables']>[number],
  reader: RecordSearchReader
): boolean => {
  if (table.source !== undefined) return false
  const { signedIn, unlockedReadPasswords } = reader
  const caller =
    signedIn === undefined
      ? // The role the records route judges a request with no session by: in an app with
        // sign-in the visitor, whom `authenticated` refuses; without, the `guest` placeholder.
        {
          effectiveRoles: [servesNoAuthVisitor(app) ? GUEST_USER_ID : SIGNED_OUT_VISITOR_ROLE],
          signedOut: true,
          unlockedReadPasswords,
        }
      : { effectiveRoles: effectiveRolesOnTable(table, signedIn), signedOut: false }
  return judgeTableGrant(table, 'read', { ...caller, allTables: app })._tag === 'Allowed'
}

/**
 * What a visitor with no session may match in a table of an app with no `auth`
 * block: a table opening `read` to everyone, or whose `readPassword` she typed
 * on a page, under the plan and row-level rule of a reader with no session.
 */
const visitorScan = (
  app: App,
  table: NonNullable<App['tables']>[number],
  columns: readonly string[],
  scope: Extract<RecordSearchScope, { readonly kind: 'visitor' }>
): Effect.Effect<
  TableScan | undefined,
  never,
  DataSourceRepository | AuthRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const { unlockedReadPasswords } = scope
    // The one predicate the page drawing a records search box asks too.
    if (!endpointTableOpen(app, table, { unlockedReadPasswords })) return undefined
    return scanOfPlan(
      columns,
      buildReadAccessPlan({
        app,
        table: table as TableLike,
        principal: { role: '', effectiveRoles: [''], isAuthenticated: false },
        policy: CANONICAL_READ_POLICY,
        rowContext: yield* rowContextFor(app, table, VISITOR),
        unlockedReadPasswords,
      })
    )
  }).pipe(Effect.withSpan('command-search.visitor-scan'))

/**
 * What THIS caller may match in a table: its searchable columns she may read,
 * and the row-level rule her rows must pass — or `undefined` when the table is
 * not scanned at all (she cannot read it, the rule admits nothing, or records
 * are out of scope entirely).
 *
 * Every answer is the records API's: with no `auth`, `anonymousGrant` and the
 * plan and row-level rule of a reader with no session; else the
 * table gate over the effective roles the records route builds (assignment
 * roles count where the table has row-level rules) and the composed read plan.
 */
export const tableScanFor = (
  app: App,
  table: NonNullable<App['tables']>[number],
  scope: RecordSearchScope
): Effect.Effect<
  TableScan | undefined,
  never,
  DataSourceRepository | AuthRepository | OrganizationBoundary
> =>
  Effect.gen(function* () {
    if (scope.kind === 'pages-only') return undefined
    const columns = searchableColumns(table)
    if (columns.length === 0) return undefined
    if (scope.kind === 'visitor') return yield* visitorScan(app, table, columns, scope)
    const { reader } = scope
    const principal: ReadPrincipal = {
      role: reader.role,
      effectiveRoles: tableEffectiveRoles(table, reader),
      isAuthenticated: true,
    }
    // The table gate first, so a table she cannot read costs no assignment lookup: the one
    // predicate the page drawing a records search box asks too.
    if (!endpointTableOpen(app, table, { signedIn: reader })) return undefined
    const rowContext = yield* rowContextFor(app, table, reader)
    const scan = scanOfPlan(
      columns,
      buildReadAccessPlan({
        app,
        table: table as TableLike,
        principal,
        policy: CANONICAL_READ_POLICY,
        rowContext,
      })
    )
    if (scan === undefined) return undefined
    // The rows her records list admits her: a scan never matches a row it hides.
    const { admission } = yield* readerRowsOf(app, table.name, {
      session: buildSyntheticSession(reader.userId),
      role: reader.role,
      groups: reader.groups,
    })
    return narrowScanToAdmission(scan, admission)
  }).pipe(Effect.withSpan('command-search.table-scan-for'))

/**
 * `scan` narrowed to the rows `admission` admits: unchanged for every row,
 * `id IN` the granted rows, and not scanned at all when it admits none.
 */
const narrowScanToAdmission = (
  scan: TableScan,
  admission: RowReadAdmission
): TableScan | undefined => {
  if (admission.kind === 'every-row') return scan
  if (admission.kind === 'no-row') return undefined
  const granted: QueryFilterNode = { field: 'id', operator: 'in', value: admission.ids }
  return {
    ...scan,
    rowFilter: scan.rowFilter === undefined ? granted : { and: [scan.rowFilter, granted] },
  }
}

/**
 * What a composed read plan lets a scan match: its readable searchable columns
 * and its row-level filter, or `undefined` when it admits no row or no column.
 */
const scanOfPlan = (columns: readonly string[], plan: ReadAccessPlan): TableScan | undefined => {
  if (!plan.allowed || admitsNothing(plan.rowPredicate)) return undefined
  // A restricted column is not matched against, so its values cannot surface as
  // a result `label` — the palette must not become an oracle over a column the
  // records API strips from the response.
  // A column she reads masked is neither matched nor used as a label either: its
  // stored text would answer a guess at the masked value.
  const readable = columns.filter(
    (column) => !plan.restrictedColumns.has(column) && plan.maskedColumns?.has(column) !== true
  )
  if (readable.length === 0) return undefined
  const { rowPredicate } = plan
  return {
    columns: readable,
    rowFilter:
      rowPredicate === 'none' || rowPredicate === 'bypass'
        ? undefined
        : (rowPredicate as QueryFilterNode),
  }
}
