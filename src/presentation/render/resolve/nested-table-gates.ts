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

import { isWithheldOverUnreadableTable } from '@/domain/models/app/pages/bound-component-service'
import { pruneNodes } from '@/domain/models/app/pages/component-prune-service'
import {
  readsSharedRecords,
  resolveRenderPlan,
  withReadableCards,
} from '@/domain/models/app/pages/component-read-plan-service'
import { keyOf, tableBindingOf } from './component-rewrite'
import { denyWhenUnreadable, gateInheritedRecord } from './read-plan-gates'
import { isDroppedWithheld } from './withheld-component'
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
export type GateContext = {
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
 * `resolveComponent` gates a grid at the top level of a page, and the page walk
 * only stamps nested bindings for their islands (`stampNestedIslands`), where a
 * missing `canCreate` reads as permission. So a grid one container down is gated
 * here, by the same two gates, from the same functions, wherever it sits: the
 * read plan first ({@link denyWhenUnreadable}), then the write stamp. A visitor
 * is offered `+ New record`, Import and the add-row line only where she may
 * create, and a grid over a table she may not read never mounts.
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
  return deniedOverItsTable(component, ctx) ?? withGridWriteGates(component, ctx)
}

/**
 * The read gate of {@link gateNestedTableBinding} alone: the shape a component
 * keeps over a table its reader may not read, `undefined` for any other.
 */
export function deniedOverItsTable(component: Component, ctx: GateContext): Component | undefined {
  if (component.type !== 'table' && !isWithheldOverUnreadableTable(component)) return undefined
  return deniedOverAnyTable(component, ctx)
}

/**
 * {@link deniedOverItsTable} for every bound component, a section or a card
 * reading one record included: it keeps itself less what the record would fill,
 * as the same component does at the top of a page. For the content of a drawer,
 * which no resolver reads component by component.
 */
export function deniedOverAnyTable(component: Component, ctx: GateContext): Component | undefined {
  const table = directlyBoundTable(component, ctx.app) as TableLike | undefined
  if (table === undefined) return undefined
  return denyWhenUnreadable(component, nestedPlan(table, ctx, readsSharedRecords(component, table)))
}

/**
 * A grid carrying its table's write gates. One reading through a view is read
 * by the view's own grant, checked on the view's route, but its writes go to
 * the table's records, so it carries the same gates as a table-bound grid.
 */
export function withGridWriteGates(component: Component, ctx: GateContext): Component {
  if (component.type !== 'table') return component
  const tableName = tableBindingOf(component)?.table
  const table = (ctx.app.tables ?? []).find((t) => t.name === tableName)
  return table === undefined
    ? component
    : withWritePermissionGates({ component, app: ctx.app, table, session: ctx.session })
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
  const { session, db } = ctx
  const reader = { session, unlockedReadPasswords: db?.unlockedReadPasswords }
  return withReadableCards(component, ctx.app, reader)
}
