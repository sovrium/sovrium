/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A bound component the server leaves for its island, as its reader may see it,
 * the same at the top of a page and one container down. A drawer bound to a
 * record is one: what it holds is answered for the same reader here, since the
 * page walk stops at the drawer's binding.
 */

import { slotPlacesOf } from '@/domain/models/app/pages/component-places-service'
import { isAnsweredByTable, readOnce, withCallerTableView } from './caller-table-stamp'
import { componentField, componentFields } from './component-rewrite'
import { LEFT_OUT, walkContent, type ContentRule } from './content-walk'
import { resolveIslandShortCircuit } from './data-source-rows'
import { withListDrawn } from './list-body-access'
import {
  deniedOverAnyTable,
  deniedOverItsTable,
  gateNestedTableBinding,
  withGatedTemplateLists,
  withGridWriteGates,
  type GateContext,
} from './nested-table-gates'
import { withOpenTemplates } from './parts-for-reader'
import { isDroppedWithheld, isReadWithheld } from './withheld-component'
import type { Component } from '@/domain/models/app/pages/components'

/** Who a component is drawn for, and the page's reads. */
export type ReaderContext = GateContext & Parameters<typeof withCallerTableView>[1]

/**
 * A binding the page reads HERE wherever it sits: one record (`mode: single`)
 * or a search, whose rows ride in its island's props. No island fetches either.
 */
export function readsRecordHere(
  node: Component,
  routeParams: Readonly<Record<string, string>>
): boolean {
  const binding = componentField(node, 'dataSource') as {
    readonly mode?: string
    readonly table?: unknown
  }
  return (
    (binding.mode === 'single' || binding.mode === 'search') &&
    typeof binding.table === 'string' &&
    resolveIslandShortCircuit(node, routeParams) === undefined
  )
}

/** `ctx` asking the table API once per table and view, for the content of one component. */
export function askingOnce(ctx: ReaderContext): ReaderContext {
  const read = ctx.db.readTableAsCaller
  return read === undefined ? ctx : { ...ctx, db: { ...ctx.db, readTableAsCaller: readOnce(read) } }
}

/** The component, or the answer that it leaves the drawer: a KPI keeps its card and its label. */
const keptUnlessWithheld = (component: Component): Component | typeof LEFT_OUT =>
  isDroppedWithheld(component) ? LEFT_OUT : component

/**
 * A component of a drawer less the parts of its own template standing on a
 * closed field, as the server leaves them out of the rows it draws at the top
 * of the page: a drawer's content is filled once it is open, a list's rows and
 * a section's record included.
 */
const withOpenChildren = (node: Component, ctx: ReaderContext): Promise<Component> =>
  node.type === 'sheet' || node.type === 'form'
    ? Promise.resolve(node)
    : withOpenTemplates(node, ctx, [['children'], ...slotPlacesOf(componentFields(node))])

/** A bound component of a content, stamped with its table as its reader may see it, and walked. */
const stampedAndWalked = async (node: Component, ctx: ReaderContext, rule: ContentRule) => {
  const stamped = keptUnlessWithheld(await withCallerTableView(withGridWriteGates(node, ctx), ctx))
  return stamped === LEFT_OUT ? LEFT_OUT : walkContent(stamped, rule)
}

/**
 * What a component held by a drawer becomes for its reader: what the same
 * component is at the top of the page. Gated over a table or a view that
 * refuses her, and stamped with the table's answer for her everywhere else, so
 * it is built from the fields she may read.
 */
export const drawerRule = (ctx: ReaderContext): ContentRule => {
  const rule: ContentRule = async (written) => {
    const node = withGatedTemplateLists(written, ctx)
    const denied = deniedOverAnyTable(node, ctx)
    if (denied === undefined) {
      return stampedAndWalked(await withOpenChildren(node, ctx), ctx, rule)
    }
    const kept = keptUnlessWithheld(denied)
    return kept === LEFT_OUT ? LEFT_OUT : walkContent(kept, rule)
  }
  return rule
}

/**
 * What a component held by any other bound component of a drawn row becomes:
 * gated as {@link drawerRule} gates it, built from the fields of a view that
 * alone admits her, walked without a stamp where the table answers her. A
 * drawer it holds answers as a drawer does anywhere.
 */
export const heldInRowRule = (ctx: ReaderContext): ContentRule => {
  const inDrawer = drawerRule(ctx)
  const rule: ContentRule = async (written) => {
    if (written.type === 'sheet') return inDrawer(written)
    const node = withGatedTemplateLists(written, ctx)
    const denied = deniedOverItsTable(node, ctx)
    if (denied !== undefined) return keptUnlessWithheld(denied)
    if (await isAnsweredByTable(node, ctx)) return walkContent(node, rule)
    return stampedAndWalked(node, ctx, rule)
  }
  return rule
}

/**
 * A bound component the server leaves for its island to read, as its reader
 * may see it: the read gate first (`gateNestedTableBinding`), so a component
 * over a table she may not read leaves the page before anything of the table is
 * stamped into it; then the table as she may see it (`withCallerTableView`);
 * then, for a drawer, what it holds ({@link drawerRule}) and, for a list, its
 * first page (`withListDrawn`).
 */
export async function drawnForReader(
  component: Component,
  ctx: ReaderContext & Parameters<typeof withListDrawn>[1]
): Promise<Component> {
  const gated = gateNestedTableBinding(withGatedTemplateLists(component, ctx), ctx)
  if (isReadWithheld(gated)) return gated
  if (gated.type !== 'sheet') return withListDrawn(await withCallerTableView(gated, ctx), ctx)
  const asking = askingOnce(ctx)
  return walkContent(await withCallerTableView(gated, asking), drawerRule(asking))
}
