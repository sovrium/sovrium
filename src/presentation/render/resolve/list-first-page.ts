/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { MAX_PAGE_SIZE } from '@/domain/kernel/sql/page-window'
import { listBodyField } from '@/domain/models/app/pages/components/component-types/data/list/list-body-validation'
import { listPagedBinding } from '@/domain/models/app/pages/components/component-types/data/list/list-paging-service'
import {
  planListRead,
  type PlannedBinding,
} from '@/domain/models/app/pages/data-plan/planned-reads-service'
import { READ_MODEL_ROWS_KEY } from '@/domain/models/app/pages/data-plan/read-model-read-service'
import { findViewByKey } from '@/domain/models/app/tables/views/view-read-service'
import { componentField, keyOf, tableBindingOf } from './component-rewrite'
import { readRowsForCaller } from './record-read-gate'
import { boundViewOf, readViewRowsForCaller } from './view-route-rows'
import type { DataSourceDb } from './data-source-contracts'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { Component } from '@/domain/models/app/pages/components'

/**
 * Where a client-fetching list's first page comes from, read for its reader as
 * its island reads it: the read the page data plan answers its island with
 * (the same route, query and fields, sent in process, so the request asks it
 * once for the drawing and the data block), else the records gate or the
 * view's own records route. Drawn by `withDrawnList`.
 */

type Row = Readonly<Record<string, unknown>>

/** A list's first page as its island asks for it: filter, sort, `limit`, capped by `maxItems`. */
const listFirstPageQuery = (
  binding: NonNullable<ReturnType<typeof tableBindingOf>>,
  maxItems: unknown
) => {
  // An appending `pagination` pages the list as its island does (`list-paging-service.ts`).
  const { limit } = listPagedBinding(binding) as { readonly limit?: number }
  const pageSize = Math.min(limit ?? MAX_PAGE_SIZE, MAX_PAGE_SIZE)
  return {
    ...(binding.filter !== undefined ? { filter: binding.filter } : {}),
    ...(binding.sort !== undefined ? { sort: binding.sort } : {}),
    pageSize: typeof maxItems === 'number' ? Math.min(maxItems, pageSize) : pageSize,
  }
}

/** Who a list's server read answers, and through which reader. */
export interface ListReader {
  readonly app: App
  readonly session: SessionInfo | undefined
  readonly db: DataSourceDb
}

/**
 * Whether a list reads one of its table's views and nothing besides: its
 * island then reads the view's own records route, with no condition of its own.
 */
function readsViewAsServer(component: Component): boolean {
  const binding = tableBindingOf(component)
  return (
    binding !== undefined &&
    typeof binding.table === 'string' &&
    binding.view !== undefined &&
    binding.filter === undefined &&
    binding.sort === undefined &&
    ['system', 'bindTo', 'sharedFilter'].every((key) => keyOf(binding, key) === undefined)
  )
}

type ListBinding = NonNullable<ReturnType<typeof tableBindingOf>>

/** A list's first page, and how many records its read admits in all. */
export interface PageRows {
  readonly rows: readonly Row[]
  readonly total: number
}

/** A table-bound list's first page, read for its reader through the records gate. */
async function tablePageRows(
  binding: ListBinding,
  maxItems: unknown,
  reader: ListReader
): Promise<PageRows> {
  const { rows, total } = await readRowsForCaller({
    ...reader,
    tableName: binding.table as string,
    query: listFirstPageQuery(binding, maxItems),
    withTotal: true,
  })
  return { rows, total }
}

/**
 * A view-bound list's first page, read through the view's own records route
 * as its reader (`db.fetchSystemPage`): that route's gate decides, so a public
 * view answers a visitor, a view she may not read answers her no row, only the
 * fields the view serves her arrive, in its order, and the total is the one the
 * route reports her (`readViewRowsForCaller`); a failed read draws no row.
 * `undefined` with no such reader (a static build), when the list is not drawn.
 */
async function viewPageRows(
  binding: ListBinding,
  maxItems: unknown,
  reader: ListReader
): Promise<PageRows | undefined> {
  // A grouped view never reaches here (`listFirstPage`): its first page is its groups.
  const bound = boundViewOf(reader.app, binding)
  if (reader.db.fetchSystemPage === undefined || bound === undefined) return undefined
  const { pageSize } = listFirstPageQuery(binding, maxItems)
  return readViewRowsForCaller(bound, { pageSize }, reader.db).catch(() => ({ rows: [], total: 0 }))
}

/** A planned read its reader's budget did not admit: the list is drawn in its loading state. */
const NOT_MADE = Symbol('not made')

/**
 * A list's first page from the very read the page data plan answers its island
 * with (`planListRead`: the same route, query and fields), sent in process as
 * its reader: the request answers that read once, for the drawing and for the
 * data block alike. Capped at `listDisplay.maxItems` for drawing. `undefined`
 * when the render has no in-process reader, or the list is not planned;
 * {@link NOT_MADE} when it is planned but its reader's budget did not admit
 * the read, which is then not made by any other road either.
 */
async function plannedPageRows(
  component: Component,
  maxItems: unknown,
  reader: ListReader
): Promise<PageRows | undefined | typeof NOT_MADE> {
  const fetchPage = reader.db.fetchSystemPage
  const listed = (component.props as Row | undefined)?.['_listDataSource']
  if (fetchPage === undefined || typeof listed !== 'string') return undefined
  const itemTemplate = keyOf(componentField(component, 'listDisplay'), 'itemTemplate')
  const dataSource = JSON.parse(listed) as PlannedBinding
  const read = planListRead({ dataSource, listBody: listBodyField(keyOf(itemTemplate, 'body')) })
  if (read === undefined) return undefined
  if (reader.db.plannedReadMade?.(read.key) === false) return NOT_MADE
  // A read model answers its rows as they are, under `rows`; a records route under `records`.
  const model = readsReadModel(dataSource)
  const page = await fetchPage(read.key, model ? READ_MODEL_ROWS_KEY : 'records').catch(() => ({
    rows: [],
    total: 0,
  }))
  const rows = model
    ? page.rows
    : page.rows.map((record) => ({ id: record['id'], ...(record['fields'] as Row) }))
  const cap = typeof maxItems === 'number' ? maxItems : rows.length
  return { rows: rows.slice(0, cap), total: page.total }
}

/** Whether a binding names a read model: its first page is the read model's own read. */
export const readsReadModel = (binding: unknown): boolean =>
  typeof keyOf(binding, 'readModel') === 'string'

/** Whether a list's view groups its rows: its first page is then its groups, drawn by its island. */
const readsGroupedView = (binding: ListBinding, app: App): boolean => {
  const table = app.tables?.find((candidate) => candidate.name === binding.table)
  return findViewByKey(table?.views, String(binding.view))?.groupBy !== undefined
}

/**
 * A list's first page: its planned read's, else the records gate's or its view
 * route's; `undefined` (not drawn: its loading state) when its planned read was
 * not made.
 */
export async function listFirstPage(
  component: Component,
  maxItems: unknown,
  reader: ListReader & { readonly readsTable: boolean }
): Promise<PageRows | undefined> {
  const binding = tableBindingOf(component)!
  if (
    !reader.readsTable &&
    !readsReadModel(binding) &&
    (!readsViewAsServer(component) || readsGroupedView(binding, reader.app))
  )
    return undefined
  const planned = await plannedPageRows(component, maxItems, reader)
  if (planned === NOT_MADE) return undefined
  if (planned !== undefined || readsReadModel(binding)) return planned
  return reader.readsTable
    ? tablePageRows(binding, maxItems, reader)
    : viewPageRows(binding, maxItems, reader)
}
