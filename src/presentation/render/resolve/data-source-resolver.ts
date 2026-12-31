/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The per-component data-source resolution pass over a page.
 *
 * `resolvePageDataSources` walks a page's components and hands each one to
 * `resolveComponent`, which is the ORDER the stages run in: desugar the binding,
 * stamp a nested island, resolve the render plan, validate the prerequisites,
 * then dispatch to the mode resolver. The `$currentUser` filters of the whole
 * tree are resolved once, before the walk (`current-user-filter-pass.ts`). Each
 * stage lives in a sibling module — the shared vocabulary in
 * `data-source-contracts.ts`, `$record` substitution in `record-substitution.ts`,
 * the per-row expansion and island stamps in `data-source-rows.ts`, the mode
 * resolvers in `data-source-modes.ts` — so this file is the sequence and the
 * page-level walk, and nothing else.
 */

import {
  drawsThroughViewRoute,
  readsThroughDeclaredView,
} from '@/domain/models/app/pages/bound-component-service'
import { labelsFollowingChildren } from '@/domain/models/app/pages/component-prune-service'
import { componentRenderPlan } from '@/domain/models/app/pages/component-read-plan-service'
import { renderDateClock } from '@/presentation/render/page/render-clock'
import { isComponentReferenceNode } from '@/presentation/render/resolve/component-reference'
import { bindAuthSource, bindAuthSourcesInTree } from './auth-source-binding'
import { withCallerTableView } from './caller-table-stamp'
import {
  componentField,
  entryAsComponent,
  rewriteComponent,
  tableBindingOf,
} from './component-rewrite'
import { resolveCurrentUserFiltersInTree } from './current-user-filter-pass'
import { scopeTablesOf } from './current-user-resolver'
import {
  desugarSystemSourceRef,
  SINGLE_RECORD_NOT_FOUND,
  UNAUTHORIZED,
  type DataSourceDb,
  type DataSourceSectionResult,
} from './data-source-contracts'
import { checkFieldErrors, resolveByMode } from './data-source-modes'
import { resolveIslandShortCircuit, stampNestedIslands } from './data-source-rows'
import { drawnForReader, readsRecordHere } from './drawn-for-reader'
import { spreadFollowers } from './followed-by-siblings'
import { isSentinel, resolvePlacedLists, type PageSentinel } from './nested-placements'
import { drawsOwnRows, resolveRowNestedLists } from './nested-row-lists'
import {
  gateBoundComponents,
  gateNestedInheritedRecord,
  withGatedTemplateLists,
} from './nested-table-gates'
import { holdsInheritedRecord, validateDataSourcePrereqs, withShareGroups } from './read-plan-gates'
import { withRecordSearchTables } from './record-search-box-tables'
import { bindRouteParams } from './route-param-binding'
import { stampRowsForReader } from './row-caller-stamp'
import { withSsoProviders } from './sso-provider-stamp'
import { withViewNewRecordConditions } from './view-new-record-conditions'
import { isDroppedWithheld } from './withheld-component'
import { withExportCourtesy, withWritePermissionGates } from './write-permission-gates'
import type { NestedListBatch } from './nested-list-batch'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type {
  ComponentReference,
  SimpleComponentReference,
} from '@/domain/models/app/components/reference'
import type { Page } from '@/domain/models/app/pages'
import type { Component } from '@/domain/models/app/pages/components'
import type { TableLike } from '@/domain/models/app/tables/read-access-plan-service'

async function resolveComponent(
  item: Component | SimpleComponentReference | ComponentReference,
  ctx: {
    readonly app: App
    readonly routeParams: Readonly<Record<string, string>>
    readonly session: SessionInfo | undefined
    readonly cookies: Readonly<Record<string, string>> | undefined
    readonly db: DataSourceDb
    /** The one read a copy of a list nested in each row of another list draws from. */
    readonly nestedListBatch?: NestedListBatch | undefined
    /** A copy nested in each row of another component: drawn with the smaller bound. */
    readonly nestedInRows?: boolean | undefined
  }
): Promise<DataSourceSectionResult> {
  const { app, routeParams, session, db } = ctx
  // Value-keyed, for the reason given on `stampNestedChild`: a top-level
  // `specimen` must reach the island walk below rather than being mistaken for
  // a template reference. It carries no `dataSource` of its own, so all it
  // gains is the descent — the type page draws its specimen here.
  if (isComponentReferenceNode(item)) return item
  // Desugar a `{ systemSource: <name> }` catalog reference into the inline `{
  // system: <entry> }` binding FIRST, so the rest of resolution (and every
  // downstream island) only ever deals with the inline system shape. Then fill
  // the matched route segments into the binding — the endpoint's `:placeholder`
  // (`system.param`) and any `$param.<name>` filter value — BEFORE the island
  // short-circuit below serialises `dataSource` for the client, which would
  // otherwise hand the island a literal `:group`. A records search box names
  // only the tables the search answers this reader.
  const searched = withRecordSearchTables(item as Component, { ...ctx, ...db })
  const bound = bindAuthSource(searched, app, session, db.viewerIdentity)
  // A reader outside the table's export audience copies and prints nothing of it.
  // A card template's bound components answer the read gate before its island is stamped.
  const component = withGatedTemplateLists(
    withExportCourtesy(bindRouteParams(desugarSystemSourceRef(bound, app), routeParams), {
      app,
      session,
    }),
    { app, session, db }
  )
  // A layout container carries no binding of its own, but may HOST one: descend
  // to stamp the island props of any data-bound descendant whose island-ness is
  // decided here rather than by its component type (a `list`, above all).
  if (!componentField(component, 'dataSource')) {
    return resolveNestedSingleRecords(stampNestedIslands(component, { app, routeParams }), ctx)
  }

  // A client-fetching data-bound component (a `list` itemTemplate binding, or a
  // `record-field` self-binding to a system DETAIL endpoint) is stamped for its
  // island and SKIPS server-side resolution + app.tables cross-validation — the
  // island owns the fetch.
  const islandStamped = resolveIslandShortCircuit(component, routeParams, app)
  // A list carries its first page, read for its reader, so it is readable before it mounts.
  if (islandStamped) return drawnForReader(islandStamped, ctx)

  const { table: tableName, fields: requestedFields } = tableBindingOf(component)!
  const matchedTable = (app.tables ?? []).find((t) => t.name === tableName)
  const viewed = resolveThroughView(component, matchedTable, ctx)
  if (viewed !== undefined) return viewed
  const plan = componentRenderPlan(component, {
    matchedTable: matchedTable as TableLike | undefined,
    app,
    session,
    unlockedReadPasswords: db.unlockedReadPasswords,
  })
  const prereqResult = validateDataSourcePrereqs(component, { matchedTable, tableName, plan })
  if (prereqResult) return prereqResult

  const fieldError = checkFieldErrors(component, tableName, requestedFields, matchedTable!.fields)
  if (fieldError) return fieldError

  // A TABLE-bound record drawer picks its record at runtime, so there is nothing
  // here for the server to resolve it against. Its id arrives on a
  // `sovrium:open-drawer` dispatch or a `?record=` deep link, both of which the
  // island reads — which is why the SYSTEM-bound drawer short-circuits above,
  // and the reason applies to this one unchanged.
  //
  // `resolveSingleMode`'s no-route-param fallback fetches the table's FIRST row
  // and substitutes it into the component: what makes a detail page's static
  // path work, and the wrong record for a drawer.
  //
  // The short-circuit sits AFTER the two validations rather than beside its
  // system sibling, deliberately: a table binding names a declared table, so
  // "table not found", the read-permission gate and the field check all still
  // apply. Only the per-record resolution is skipped, and what the drawer
  // holds is answered for its reader where the drawer is (`drawn-for-reader.ts`).
  if (component.type === 'sheet') return drawnForReader(withShareGroups(component, app), ctx)

  // `$currentUser.*` filters were resolved for the whole tree before this walk
  // began (`resolveCurrentUserFiltersInTree`), so the binding here already
  // carries concrete values. A list nested in one of the rows just drawn then
  // reads its own records: its copies, once for every row. Every other bound
  // component of the rows drawn answers the read gate.
  return drawnSection({ ...ctx, component, table: matchedTable!, plan })
}

type ResolveContext = Parameters<typeof resolveComponent>[1]

/**
 * A component bound to one of its table's VIEWS reads through the view's own
 * records route, and it is that route's grant — the VIEW's, under which a
 * public view admits a visitor with no account — that decides what it serves.
 * The table's read plan is therefore not this binding's gate: asking it would
 * empty a public view's grid for exactly the reader it exists for. An island
 * owns its fetch, and the page still names only what the view's route serves
 * its reader: the stamp carries that route's answer (`caller-table-stamp.ts`).
 * A section the server draws reads the rows that route serves her, whoever
 * she is (`view-route-rows.ts`). `undefined` for any other binding.
 */
function resolveThroughView(
  component: Component,
  matchedTable: NonNullable<App['tables']>[number] | undefined,
  ctx: ResolveContext
): Promise<DataSourceSectionResult> | undefined {
  if (readsThroughDeclaredView(component, matchedTable)) {
    // Writes go to the table's records, so the table's write gates are stamped
    // as on a table-bound grid.
    const { app, session } = ctx
    const gated = withWritePermissionGates({ component, app, table: matchedTable!, session })
    const stamped = withCallerTableView(gated, ctx)
    return component.type === 'table'
      ? stamped.then((grid) => withViewNewRecordConditions(grid, ctx))
      : stamped
  }
  if (!drawsThroughViewRoute(component, matchedTable)) return undefined
  return drawnSection({ ...ctx, component, table: matchedTable!, plan: undefined })
}

/**
 * A section drawn from its read, each list nested in its rows read for itself
 * and every other bound component of its rows answering the read gate, then
 * carrying the table as its reader may see it (`row-caller-stamp.ts`).
 */
async function drawnSection(
  ctx: Parameters<typeof resolveByMode>[0] & ResolveContext
): Promise<DataSourceSectionResult> {
  // A list's rows (never one record's) hold copies nested in each row.
  const nestedInRows = ctx.nestedInRows === true || tableBindingOf(ctx.component)?.mode !== 'single'
  const drawn = await resolveRowNestedLists(
    await resolveByMode(ctx),
    (node, batch) => resolveComponent(node, { ...ctx, nestedListBatch: batch, nestedInRows }),
    ctx.app,
    (nodes) => gateBoundComponents(nodes, ctx)
  )
  return stampRowsForReader(drawn, ctx)
}

type NestedChild = Component | ComponentReference | string
type NestedResult = DataSourceSectionResult | string

/**
 * One nested child: descend a container, resolve a record, gate a grid.
 *
 * A record-bound (`mode: 'single'`) component resolves the SAME wherever it is
 * placed — inline, or one container down.
 *
 * The walk above resolves a binding server-side at the top level only, and
 * stamps nested bindings for their islands (`stampNestedIslands`). That is
 * right for a list or a table, whose island owns its fetch; it is wrong for a
 * single-record binding, which has no island fetch at all — its record is read
 * here or not at all. A form bound to one record and wrapped in a layout
 * container therefore rendered its fields blank, and a Save would have written
 * those blanks over the record.
 *
 * So this descends through layout containers (nodes with no binding of their
 * own) and hands each nested `mode: 'single'` node to the same resolver the
 * top level uses. Every other nested binding is left exactly as the island
 * stamp returned it, and a bound node's own children — its per-row template —
 * are never entered. A nested record that does not exist answers the page the
 * way the same form written inline does. A nested `mode: 'search'` list is
 * handed to it too: its rows ride in its island's props, read here, so one
 * container down it would otherwise draw an empty `<ul>`.
 *
 * The same walk applies a nested table grid's read and write gates
 * (`gateNestedTableBinding`), for the same reason: it is the one nested pass
 * that holds the session, and a grid must answer the caller the same way
 * wherever it sits.
 *
 * Identity-preserving: a subtree with nothing to resolve comes back by reference.
 */
async function resolveNestedChild(child: NestedChild, ctx: ResolveContext): Promise<NestedResult> {
  if (typeof child === 'string' || isComponentReferenceNode(child)) return child
  const node = entryAsComponent(child)
  if (!componentField(node, 'dataSource')) return resolveNestedSingleRecords(node, ctx)
  if (readsRecordHere(node, ctx.routeParams)) return resolveComponent(node, ctx)
  // A section drawing its rows HERE from a `children` template (cards bound to
  // a table): one container down it would otherwise ship its template once,
  // with the raw `$record.` text. The one predicate a row's nested list answers to.
  if (drawsOwnRows(node)) return resolveComponent(node, ctx)
  if (holdsInheritedRecord(node)) return gateNestedInheritedRecord(node, ctx)
  // A list is drawn for its reader at any depth, as it is at the top of the page.
  return drawnForReader(node, ctx)
}

/** One child list resolved entry by entry; the page-level sentinel wins over any tree. */
async function resolveNestedEntries(
  children: readonly NestedChild[],
  ctx: ResolveContext
): Promise<readonly NestedResult[] | PageSentinel> {
  const resolved = await Promise.all(children.map((child) => resolveNestedChild(child, ctx)))
  return resolved.find(isSentinel) ?? resolved
}

const isKept = (child: NestedResult): boolean => !isDroppedWithheld(child)

/** {@link resolveNestedEntries} as the page draws them; an unchanged list comes back by reference. */
async function resolveNestedList(
  children: readonly NestedChild[],
  ctx: ResolveContext
): Promise<readonly NestedResult[] | PageSentinel> {
  const resolved = await resolveNestedEntries(children, ctx)
  if (isSentinel(resolved)) return resolved
  if (!resolved.some((child, index) => child !== children[index])) return children
  return spreadFollowers(resolved.filter(isKept))
}

/**
 * A node with no binding of its own. An edit form is stamped with the table it
 * writes to, as its reader may see it, wherever it sits — its controls are
 * drawn from that answer (`updateFieldDefsForReader`). Its children, each slot
 * its type declares (a card's `footer`) and each breakpoint are walked alike.
 * A tab or a step whose body leaves the page takes its label with it.
 */
async function resolveNestedSingleRecords(
  unbound: Component,
  ctx: ResolveContext
): Promise<DataSourceSectionResult> {
  const host =
    unbound.type === 'form'
      ? withSsoProviders(await withCallerTableView(unbound, ctx), ctx.app)
      : unbound
  const children = host.children as ReadonlyArray<NestedChild> | undefined
  const own = await resolveNestedEntries(children ?? [], ctx)
  if (isSentinel(own)) return own
  const withOwn = own.every((child, index) => child === children?.[index])
    ? host
    : rewriteComponent(host, {
        children: spreadFollowers(own.filter(isKept)),
        ...labelsFollowingChildren(host, own, isKept),
      })
  return resolvePlacedLists(withOwn, (entries) =>
    resolveNestedList(entries as readonly NestedChild[], ctx)
  )
}

/**
 * Resolves dataSource bindings for a page.
 *
 * Database access is provided via the `db` parameter (dependency injection)
 * to keep the presentation layer free of infrastructure dependencies.
 *
 * Returns:
 * - `undefined` when a single-mode dataSource finds no matching record (→ 404).
 * - `{ unauthorized: true }` when any component on the page declares a
 *   `$currentUser.*` filter and the request has no session (→ 401).
 * - The resolved `Page` otherwise.
 */
export async function resolvePageDataSources(
  page: Page,
  app: App,
  routeParams: Readonly<Record<string, string>>,
  ctx: {
    readonly session: SessionInfo | undefined
    readonly cookies?: Readonly<Record<string, string>>
    readonly db: DataSourceDb
  }
): Promise<Page | { readonly unauthorized: true } | undefined> {
  if (!page.components || page.components.length === 0) return page
  // The uniform `$currentUser` resolution: every `$currentUser.*` filter on the
  // page, at any depth, becomes a concrete value here — before the island
  // stamps serialise a binding for the browser. An anonymous request whose page
  // needs one is 401.
  const components = await resolveCurrentUserFiltersInTree(page.components, {
    // Relative date tokens in a filter name a day or an instant of THIS request.
    // `SOVRIUM_DEV_CLOCK` pins it on a development server.
    clock: renderDateClock(),
    tables: app.tables,
    session: ctx.session,
    cookies: ctx.cookies,
    db: ctx.db,
    scopeTables: scopeTablesOf(app),
    routeParams,
  })
  if (components === UNAUTHORIZED) return { unauthorized: true }
  const componentCtx = {
    app,
    routeParams,
    session: ctx.session,
    cookies: ctx.cookies,
    db: ctx.db,
  }

  // Account lists and account forms are bound (or withheld) at every depth
  // before any island stamp serialises a binding for the browser.
  const accountBound = bindAuthSourcesInTree(components, app, ctx.session, ctx.db.viewerIdentity)
  // Every read a component makes takes its place in the page request's one read
  // width, at the read itself (`withReadsInTurn`, `page/page-data-reader.ts`), never here.
  const resolvedComponents = await Promise.all(
    accountBound.map((item) => resolveComponent(item, componentCtx))
  )

  if (resolvedComponents.some((s) => s === UNAUTHORIZED)) return { unauthorized: true }
  if (resolvedComponents.some((s) => s === SINGLE_RECORD_NOT_FOUND)) return undefined

  return {
    ...page,
    components: spreadFollowers(
      resolvedComponents.filter(
        (s): s is Component | SimpleComponentReference | ComponentReference =>
          s !== SINGLE_RECORD_NOT_FOUND && s !== UNAUTHORIZED && !isDroppedWithheld(s)
      )
    ),
  }
}
