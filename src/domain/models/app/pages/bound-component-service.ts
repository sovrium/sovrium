/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a component bound to a table is, by its type and its binding: whether
 * its island reads its own rows, whether it reads through one of the table's
 * views, and what becomes of it over a table its reader may not read.
 *
 * Pure classification, read by the page renderer when it draws the component
 * and by a press of a button on that page (`component-read-plan-service.ts`).
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'

/** A component, as the page holds it. */
type Bound = object

const fieldOf = (value: unknown, key: string): unknown => (isRecord(value) ? value[key] : undefined)

const isOneOf = (types: ReadonlySet<unknown>, node: Bound): boolean =>
  types.has(fieldOf(node, 'type'))

/**
 * The record components whose island reads its own rows and is built from the
 * table's declaration: through one of the table's views, the view's route
 * decides what they serve ({@link readsThroughDeclaredView}).
 */
const ISLAND_READ_TYPES: ReadonlySet<unknown> = new Set([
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
const TABLE_NAMING_TYPES: ReadonlySet<unknown> = new Set([
  'map',
  'tree',
  'list',
  'record-picker',
  'message-scroller',
])

/** The components drawing a view's rows in the browser from its own route: a map and a tree. */
const VIEW_ROUTE_ISLANDS: ReadonlySet<unknown> = new Set(['map', 'tree'])

/** True for a record component whose island reads its own rows ({@link ISLAND_READ_TYPES}). */
export const readsRowsThroughIsland = (component: Bound): boolean =>
  isOneOf(ISLAND_READ_TYPES, component)

/**
 * True for a form editing one record: bound to one record with no action of
 * its own (the renderer turns it into an update form), or whose `crud` action
 * updates. A sign-in or sign-up form, and a form that creates, are not.
 */
export const isRecordEditForm = (component: Bound): boolean => {
  if (fieldOf(component, 'type') !== 'form') return false
  const action = fieldOf(component, 'action')
  if (action === undefined) return fieldOf(fieldOf(component, 'dataSource'), 'mode') === 'single'
  return fieldOf(action, 'type') === 'crud' && fieldOf(action, 'operation') === 'update'
}

/**
 * True for a component that is withheld, rather than emptied, over an
 * unreadable table: every bound component but a grid, which keeps its empty
 * frame, and the components naming nothing of the table they read.
 */
export const isWithheldOverUnreadableTable = (component: Bound): boolean =>
  readsRowsThroughIsland(component) ||
  isOneOf(TABLE_NAMING_TYPES, component) ||
  isRecordEditForm(component)

/**
 * What a component becomes over a table its reader may not read:
 *
 *  - `withheld` — it leaves the page, but for a KPI's card and its label;
 *  - `frame` — a grid's bare frame: no column, no action, no toolbar;
 *  - `childless` — itself, less the children its rows would fill: a section, a
 *    choice control, a form that adds a record or starts an automation.
 */
export type UnreadableShape = 'withheld' | 'frame' | 'childless'

/** The {@link UnreadableShape} of a bound component. */
export const unreadableShapeOf = (component: Bound): UnreadableShape => {
  if (isWithheldOverUnreadableTable(component)) return 'withheld'
  return fieldOf(component, 'type') === 'table' ? 'frame' : 'childless'
}

/** Whether a component's binding names a view. */
const namesView = (component: Bound): boolean =>
  fieldOf(fieldOf(component, 'dataSource'), 'view') !== undefined

/**
 * A grid, or a record component whose island reads its own rows (a board, a
 * calendar, a gallery, a chart, a timeline, a KPI, a map, a tree), whose
 * `dataSource.view` names a view of a table that exists.
 */
export const readsThroughDeclaredView = (component: Bound, matchedTable: unknown): boolean =>
  matchedTable !== undefined &&
  namesView(component) &&
  (fieldOf(component, 'type') === 'table' ||
    isOneOf(VIEW_ROUTE_ISLANDS, component) ||
    (fieldOf(component, 'type') !== 'sheet' && readsRowsThroughIsland(component)))

/**
 * Any component but a record sheet bound to a view of a table that exists. One
 * whose rows the server draws (a list from its row template, a record in `mode:
 * single`) has the view's route for its gate and its source, so the table's
 * read plan does not withhold it.
 */
export const drawsThroughViewRoute = (component: Bound, matchedTable: unknown): boolean =>
  matchedTable !== undefined && fieldOf(component, 'type') !== 'sheet' && namesView(component)
