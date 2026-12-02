/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a record component becomes over a table its visitor may not read.
 *
 * A board, a calendar, a gallery, a chart, a timeline and a record drawer all
 * mount an island whose props are built from their binding and from the
 * table's declaration — the date fields, the axis fields, a group field's
 * options, every field of a drawer with its type. Those props are written into
 * the page, so over a table the records API refuses the visitor the component
 * is WITHHELD: it leaves the page entirely, island and configuration alike.
 * A map, a tree, a list (with its item template), a record picker, a message
 * stream and a form editing one record are withheld for the same reason: each
 * names the table, its fields or the labels of their options.
 *
 * A KPI keeps its card. Its label is the author's words, not the table's, and
 * a public KPI whose visitor cannot read the records still shows its label and
 * a neutral value; it loses everything else — its binding, its aggregate and
 * its format — and its renderer draws the static card from the marker.
 */

import {
  componentField,
  componentFields,
  keyOf,
  rewriteComponent,
  synthesizedComponent,
} from './component-rewrite'
import type { Component } from '@/domain/models/app/pages/components'

/** The marker a withheld component carries from the resolver to the renderer. */
export const READ_WITHHELD_MARKER = '_readWithheld'

/**
 * The record components whose island reads its own rows and is built from the
 * table's declaration: through one of the table's views, the view's route
 * decides what they serve (`readsThroughDeclaredView`).
 */
const ISLAND_READ_TYPES: ReadonlySet<string> = new Set([
  'kanban',
  'event-calendar',
  'gallery',
  'carousel',
  'chart',
  'timeline',
  'sheet',
  'kpi',
])

/** The other bound components whose drawing names the table it is bound to. */
const TABLE_NAMING_TYPES: ReadonlySet<string> = new Set([
  'map',
  'tree',
  'list',
  'record-picker',
  'message-scroller',
])

/** True for a record component whose island reads its own rows ({@link ISLAND_READ_TYPES}). */
export function readsRowsThroughIsland(component: Component): boolean {
  return ISLAND_READ_TYPES.has(component.type)
}

/**
 * True for a form editing one record: bound to one record with no action of
 * its own (the renderer turns it into an update form), or whose `crud` action
 * updates. A sign-in or sign-up form, and a form that creates, are not.
 */
export function isRecordEditForm(component: Component): boolean {
  if (component.type !== 'form') return false
  const { action, dataSource } = componentFields(component)
  if (action === undefined) return keyOf(dataSource, 'mode') === 'single'
  return keyOf(action, 'type') === 'crud' && keyOf(action, 'operation') === 'update'
}

/**
 * True for a component that is withheld, rather than emptied, over an
 * unreadable table: every bound component but a grid, which keeps its empty
 * frame, and the components naming nothing of the table they read.
 */
export function isWithheldOverUnreadableTable(component: Component): boolean {
  return (
    readsRowsThroughIsland(component) ||
    TABLE_NAMING_TYPES.has(component.type) ||
    isRecordEditForm(component)
  )
}

/** The author's `data-testid`, the one prop a withheld KPI card keeps. */
function testIdOf(component: Component): Record<string, unknown> {
  const testId = keyOf(component.props, 'data-testid')
  return testId === undefined ? {} : { 'data-testid': testId }
}

/**
 * The withheld shape of `component`: a KPI's static card (its label, nothing
 * of the table), or a marked node {@link dropWithheld} removes from the page.
 */
export function withheldComponent(component: Component): Component {
  const label = componentField(component, 'label')
  const { id } = componentFields(component)
  return synthesizedComponent({
    type: component.type,
    ...(id !== undefined && { id }),
    ...(component.type === 'kpi' && label !== undefined && { label }),
    props: { ...testIdOf(component), [READ_WITHHELD_MARKER]: true },
  })
}

/** True for a node {@link withheldComponent} marked to leave the page. */
export function isDroppedWithheld(node: unknown): boolean {
  return keyOf(node, 'type') !== 'kpi' && isReadWithheld(node)
}

/**
 * True for any node {@link withheldComponent} marked — a KPI's static card
 * included — which no later pass resolves further.
 */
export function isReadWithheld(node: unknown): boolean {
  if (typeof node !== 'object' || node === null) return false
  const props = keyOf(node, 'props')
  return typeof props === 'object' && keyOf(props, READ_WITHHELD_MARKER) === true
}

/**
 * Returns a permission-denied data-bound component with no children or data.
 *
 * A `table` is reduced further, to its unbound (static) shape with no headers
 * and no rows. Dropping the children is enough for a binding whose rows the
 * server expands, but a grid's rows arrive through its island, and the island
 * props are built from the binding itself: the table name, the author's columns
 * and the field catalogue read out of `app.tables`. A grid the caller may not
 * read therefore mounted anyway, printed the column names of a table the
 * records API refuses them, and offered its toolbar. Without a `dataSource` the
 * renderer takes the static branch, which emits none of that.
 *
 * A board, a calendar, a gallery, a chart, a timeline, a drawer, a map, a tree,
 * a list, a record picker, a message stream, an edit form and a KPI are
 * withheld instead ({@link withheldComponent}): their drawing names the table,
 * so they leave the page — a KPI keeping its label.
 */
export function emptyDataBoundComponent(component: Component): Component {
  if (isWithheldOverUnreadableTable(component)) return withheldComponent(component)
  // A record the page handed down (`_record`) leaves with the binding: a form
  // the caller may not read renders empty, not prefilled from the page.
  const { _record: _withheld, ...ownProps } = componentFields(component.props ?? {})
  const props = { ...ownProps, _dataSourceBound: true }
  const { id } = componentFields(component)
  if (component.type === 'table') {
    return synthesizedComponent({
      type: component.type,
      ...(id ? { id } : {}),
      props,
    })
  }
  return rewriteComponent(component, { children: undefined, props })
}
