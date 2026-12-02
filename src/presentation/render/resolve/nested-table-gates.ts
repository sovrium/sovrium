/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The read gates of `read-plan-gates.ts` and the write gates of
 * `write-permission-gates.ts`, applied to a record
 * component NESTED inside a layout container, where the page walk reaches it
 * without the plan the top-level resolution builds: the plan is resolved here
 * from the component's own table, then the same gate functions answer.
 */

import { pruneNodes } from '@/presentation/render/resolve/visibility-filter'
import { withCallerTableView } from './caller-table-stamp'
import { keyOf, tableBindingOf } from './component-rewrite'
import { rewriteTemplateLists, type ComponentListEntry } from './component-slot-walk'
import { withListDrawn } from './list-body-access'
import {
  denyWhenUnreadable,
  gateInheritedRecord,
  readsSharedRecords,
  resolveRenderPlan,
} from './read-plan-gates'
import {
  isDroppedWithheld,
  isReadWithheld,
  isWithheldOverUnreadableTable,
} from './withheld-component'
import { withWritePermissionGates } from './write-permission-gates'
import type { DataSourceDb } from './data-source-contracts'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Component } from '@/domain/models/app/pages/components'
import type { ReadAccessPlan, TableLike } from '@/domain/models/app/tables/read-access-plan-service'

/**
 * What a nested gate reads its reader from: the session, and the page's reads,
 * whose table passwords the visitor typed open their tables to her as they do
 * at the top of the page. Absent, no password was typed.
 */
type GateContext = {
  readonly app: App
  readonly session: SessionInfo | undefined
  readonly db?: Pick<DataSourceDb, 'unlockedReadPasswords'> | undefined
}

/** The composed read plan of `table` for the gate's reader, typed table passwords included. */
const nestedPlan = (
  table: TableLike | undefined,
  ctx: GateContext,
  readsShared?: boolean
): ReadAccessPlan | undefined =>
  resolveRenderPlan({
    matchedTable: table,
    app: ctx.app,
    session: ctx.session,
    unlockedReadPasswords: ctx.db?.unlockedReadPasswords,
    readsSharedRecords: readsShared,
  })

/**
 * {@link gateInheritedRecord} for a form nested inside a layout container,
 * where the plan is not yet built: the one nested pass holding the session
 * resolves it from the form's own table. A form naming no declared table keeps
 * nothing it was handed.
 */
export function gateNestedInheritedRecord(component: Component, ctx: GateContext): Component {
  const tableName = tableBindingOf(component)?.table
  const table = (ctx.app.tables ?? []).find((t) => t.name === tableName)
  return gateInheritedRecord(component, nestedPlan(table as TableLike | undefined, ctx))
}

/**
 * The declared table a component reads directly, or `undefined` for one that
 * reads through a view (gated by the view's own grant on its own route) or
 * names no declared table (a system source).
 */
function directlyBoundTable(component: Component, app: App) {
  const binding = tableBindingOf(component)
  if (binding?.view !== undefined) return undefined
  const tableName = binding?.table
  return typeof tableName === 'string'
    ? (app.tables ?? []).find((t) => t.name === tableName)
    : undefined
}

/**
 * The read and write gates for a table grid NESTED inside a layout container.
 *
 * `resolveComponent` gates a grid at the top level of a page, but a grid one
 * container down never reaches it: the page walk only stamps nested bindings
 * for their islands (`stampNestedIslands`), and the island reads a missing
 * `canCreate` as permission. So a blog's home page, whose posts grid sits
 * inside a section, offered `+ New record`, Import and the add-row line to
 * every visitor — and a grid over a table the caller may not read mounted and
 * printed its columns. This applies the same two gates, from the same
 * functions, wherever the grid sits: the read plan first
 * ({@link denyWhenUnreadable}), then the write stamp.
 *
 * Only the GATES are shared, not the rest of `resolveByMode`: a grid's island
 * fetches its own rows through the records API, which enforces read and field
 * permissions itself, so the server-side list query and the child-template
 * filter have nothing to do for it. A binding naming no declared table (a
 * system source) comes back untouched.
 *
 * The read gate applies, alone, to the other record components whose island is
 * built from the table's declaration (`withheld-component.ts`): one container
 * down, a board or a calendar over a table the caller may not read is withheld
 * exactly as it is at the top of the page.
 */
export function gateNestedTableBinding(component: Component, ctx: GateContext): Component {
  const isGrid = component.type === 'table'
  if (!isGrid && !isWithheldOverUnreadableTable(component)) return component
  const table = directlyBoundTable(component, ctx.app)
  if (table === undefined) return gateViewBoundGrid(component, ctx)
  const plan = nestedPlan(
    table as TableLike,
    ctx,
    readsSharedRecords(component, table as TableLike)
  )
  const denied = denyWhenUnreadable(component, plan)
  if (denied !== undefined || !isGrid) return denied ?? component
  return withWritePermissionGates({ component, app: ctx.app, table, session: ctx.session })
}

/**
 * A grid reading through a view: its read is the view's own grant, checked on
 * the view's route, but its writes go to the table's records — so it carries
 * the table's write gates exactly as a table-bound grid does.
 */
function gateViewBoundGrid(
  component: Component,
  ctx: { readonly app: App; readonly session: SessionInfo | undefined }
): Component {
  const binding = tableBindingOf(component)
  const tableName = binding?.table
  const table =
    component.type === 'table' && binding?.view !== undefined
      ? (ctx.app.tables ?? []).find((t) => t.name === tableName)
      : undefined
  return table === undefined
    ? component
    : withWritePermissionGates({ component, app: ctx.app, table, session: ctx.session })
}

/**
 * A bound component the server leaves for its island to read, as its reader
 * may see it: the read gate first ({@link gateNestedTableBinding}), so a
 * component over a table she may not read leaves the page before anything of
 * the table is stamped into it; then the table as she may see it
 * (`withCallerTableView`) and, for a list, its first page (`withListDrawn`).
 * The same at the top of the page and one container down.
 */
export async function drawnForReader(
  component: Component,
  ctx: Parameters<typeof withCallerTableView>[1] & Parameters<typeof withListDrawn>[1]
): Promise<Component> {
  const gated = gateNestedTableBinding(withGatedTemplateLists(component, ctx), ctx)
  if (isReadWithheld(gated)) return gated
  return withListDrawn(await withCallerTableView(gated, ctx), ctx)
}

/** A node carrying a binding of its own, the read gate applied to it. */
const gatedIfBound = (node: unknown, ctx: GateContext): unknown =>
  typeof node === 'object' && node !== null && keyOf(node, 'dataSource') !== undefined
    ? gateNestedTableBinding(node as Component, ctx)
    : node

/**
 * Every bound component among `nodes`, at any depth of layout below them (its
 * children, its slots, its breakpoints), answering the read gate
 * ({@link gateNestedTableBinding}): one over a table its reader may not read
 * leaves, a grid keeps its empty frame and a KPI its label; a card template
 * below them loses what {@link withGatedTemplateLists} removes. The walk the
 * page's other passes take (`pruneNodes`), so no position is missed; nodes
 * carrying no binding come back by reference.
 *
 * For the place the resolver does not resolve component by component: the
 * rows a section drew, a component in a row template being the same component
 * as one among children. Synchronous, it reads nothing: a component the reader
 * may read is left as the walk found it, but for a grid's write gates.
 */
export function gateBoundComponents(
  nodes: readonly unknown[],
  ctx: GateContext
): readonly unknown[] {
  return pruneNodes(nodes, {
    keep: (node) => !isDroppedWithheld(gatedIfBound(node, ctx)),
    reshape: (node) => withGatedTemplateLists(gatedIfBound(node, ctx) as Component, ctx),
  })
}

/** Every table a binding names, at any depth of it (a graph's `nodes[].table` included). */
const tablesNamedBy = (binding: unknown): readonly string[] => {
  if (Array.isArray(binding)) return binding.flatMap(tablesNamedBy)
  if (typeof binding !== 'object' || binding === null) return []
  return Object.entries(binding).flatMap(([key, value]) =>
    key === 'table' && typeof value === 'string' ? [value] : tablesNamedBy(value)
  )
}

/** Whether a node's binding names a declared table the reader may not read. */
const namesUnreadableTable = (node: unknown, ctx: GateContext): boolean =>
  tablesNamedBy(keyOf(node, 'dataSource')).some((name) => {
    const table = (ctx.app.tables ?? []).find((candidate) => candidate.name === name)
    if (table === undefined) return false
    const plan = nestedPlan(table as TableLike, ctx)
    return plan !== undefined && !plan.allowed
  })

/**
 * A board's, a gallery's or a carousel's card template, without any component
 * bound to a table its reader may not read, at any depth of it. The island is
 * handed the template as written and draws each child from the card's own
 * record, never from a binding of the child's, so such a component leaves the
 * template whole, whatever frame its type keeps elsewhere: it is removed here,
 * before the island's properties are written. A specimen's component is
 * resolved like a child instead (`data-source-resolver.ts`).
 */
export function withGatedTemplateLists<C extends Component>(component: C, ctx: GateContext): C {
  if (component.type === 'specimen') return component
  return rewriteTemplateLists(component, (entries) => {
    const kept = pruneNodes(entries, {
      keep: (node) => !namesUnreadableTable(node, ctx),
    }) as readonly ComponentListEntry[]
    return kept.length === entries.length && kept.every((entry, i) => entry === entries[i])
      ? entries
      : kept
  })
}
