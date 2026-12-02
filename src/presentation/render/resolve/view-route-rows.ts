/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rows the server draws for a binding that names one of its table's views.
 *
 * A view is the boundary of every road a page reads it by: the rows a list
 * draws from its row template, the record a `mode: single` binding (a
 * component's or the page's own) draws, a list a filter channel narrows. Each
 * is read through the view's own records route, in process, as the page's
 * reader (`db.fetchSystemPage`), so that route decides everything at once: its
 * grant (a public view admits a visitor the table does not), its filter (a row
 * it leaves out is never drawn, even for a reader the table admits), its order
 * and its fields (a field it leaves out never arrives, so it prints nothing).
 *
 * The table's own read plan is never the fallback: the conditions a channel adds
 * JOIN the view's filter in the route's `filter` parameter, and a condition on
 * a field the view leaves out is dropped, since the route would refuse it. A
 * render with no in-process reader (a static build) reads no row.
 */

import { MAX_PAGE_SIZE } from '@/domain/kernel/sql/page-window'
import { toRecordsApiFilterParam } from '@/domain/models/app/pages/data-filter-api-service'
import { findViewByKey } from '@/domain/models/app/tables/views/view-read-service'
import { componentField, keyOf } from './component-rewrite'
import { readRowsForCaller, type CallerRows } from './record-read-gate'
import { readsRowsThroughIsland } from './withheld-component'
import type { DataSourceDb } from './data-source-contracts'
import type { App } from '@/domain/models/app'
import type { Component } from '@/domain/models/app/pages/components'
import type { DataFilter } from '@/domain/models/app/pages/components/data-source'

type Row = Readonly<Record<string, unknown>>

/** Whether a binding names a declared view. */
const declaresView = (binding: unknown): boolean => keyOf(binding, 'view') !== undefined

/** The components drawing a view's rows in the browser from its own route: a map and a tree. */
const VIEW_ROUTE_ISLANDS: ReadonlySet<string> = new Set(['map', 'tree'])

/**
 * A grid, or a record component whose island reads its own rows (a board, a
 * calendar, a gallery, a chart, a timeline, a KPI, a map, a tree), whose
 * `dataSource.view` names a view of a table that exists.
 */
export function readsThroughDeclaredView(component: Component, matchedTable: unknown): boolean {
  return (
    matchedTable !== undefined &&
    declaresView(componentField(component, 'dataSource')) &&
    (component.type === 'table' ||
      VIEW_ROUTE_ISLANDS.has(component.type) ||
      (component.type !== 'sheet' && readsRowsThroughIsland(component)))
  )
}

/**
 * Any other component bound to a view of a table that exists, whose rows the
 * server draws (a list from its row template, a record in `mode: single`): the
 * view's route is its gate and its source ({@link readViewRowsForCaller}), so the
 * table's read plan does not withhold it.
 */
export const drawsThroughViewRoute = (component: Component, matchedTable: unknown): boolean =>
  matchedTable !== undefined &&
  component.type !== 'sheet' &&
  declaresView(componentField(component, 'dataSource'))

/** A declared view a binding reads through, and the table fields it leaves out. */
export interface BoundView {
  readonly table: string
  /** The view's id or name, as the binding names it. */
  readonly view: string
  readonly leftOut: ReadonlySet<string>
}

/**
 * The declared view `binding` reads through, or `undefined` when it names none
 * its table declares (a view written as a query included: it serves no records).
 */
export function boundViewOf(app: App, binding: unknown): BoundView | undefined {
  const table = keyOf(binding, 'table')
  const view = keyOf(binding, 'view')
  if (typeof table !== 'string' || (typeof view !== 'string' && typeof view !== 'number'))
    return undefined
  const declared = app.tables?.find((candidate) => candidate.name === table)
  const found = findViewByKey(declared?.views, String(view))
  if (declared === undefined || found === undefined) return undefined
  const listed = found.fields ?? []
  const leftOut = new Set(
    listed.length === 0
      ? []
      : declared.fields.map((field) => field.name).filter((name) => !listed.includes(name))
  )
  return { table, view: String(view), leftOut }
}

/** What one read of a view's rows asks: conditions within the view, and a window. */
export interface ViewRowsQuery {
  readonly filter?: readonly DataFilter[] | undefined
  /** Rows per page, at most the route's page; absent asks its largest page. */
  readonly pageSize?: number | undefined
  /** 1-based page; `1` when absent. */
  readonly page?: number | undefined
  /** A search term, asked of the route as its own `?q=`. */
  readonly search?: { readonly term: string } | undefined
}

/** The address of one page of the view's records, its conditions joining the view's filter. */
function viewRecordsAddress(bound: BoundView, query: ViewRowsQuery): string {
  const limit = Math.min(query.pageSize ?? MAX_PAGE_SIZE, MAX_PAGE_SIZE)
  const offset = ((query.page ?? 1) - 1) * limit
  const within = (query.filter ?? []).filter((condition) => !bound.leftOut.has(condition.field))
  const filter = toRecordsApiFilterParam(within)
  const params = new URLSearchParams({
    limit: String(limit),
    ...(offset > 0 ? { offset: String(offset) } : {}),
    ...(filter !== undefined ? { filter } : {}),
    ...(query.search !== undefined ? { q: query.search.term } : {}),
  })
  const [table, view] = [bound.table, bound.view].map(encodeURIComponent)
  return `/api/tables/${table}/views/${view}/records?${params.toString()}`
}

/**
 * One page of the rows the view's route serves the page's reader, each as a
 * flat record (`id` and the fields it serves), and how many it serves her in
 * all. No row and a total of 0 for a reader it refuses, and for a render with
 * no in-process reader.
 */
export async function readViewRowsForCaller(
  bound: BoundView,
  query: ViewRowsQuery,
  db: Pick<DataSourceDb, 'fetchSystemPage'>
): Promise<CallerRows> {
  const fetchPage = db.fetchSystemPage
  if (fetchPage === undefined) return { rows: [], total: 0 }
  const page = await fetchPage(viewRecordsAddress(bound, query), 'records')
  const rows = page.rows.map((record) => ({ id: record['id'], ...(record['fields'] as Row) }))
  return { rows, total: page.total }
}

/**
 * The rows a server-drawn binding reads: through its view's route when it
 * names one (`bound`), else through the records gate (`readRowsForCaller`).
 */
export const readRowsThrough = (
  bound: BoundView | undefined,
  read: Parameters<typeof readRowsForCaller>[0]
): Promise<CallerRows> =>
  bound === undefined ? readRowsForCaller(read) : readViewRowsForCaller(bound, read.query, read.db)
