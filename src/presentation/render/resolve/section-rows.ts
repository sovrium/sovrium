/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rows a server-drawn section reads (`resolveListMode`): its binding's own
 * query, its window, and the one read two sections asking the same rows of
 * one drawing share.
 */

import {
  drawnRowsWindow,
  type DrawnRowsWindow,
} from '@/domain/models/app/pages/data-plan/render-rows-read-service'
import { readRowsThrough, boundViewOf } from './view-route-rows'
import type { DataSourceDb } from './data-source-contracts'
import type { NestedListBatch } from './nested-list-batch'
import type { CallerRows, CallerRowsQuery } from './record-read-gate'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { DataSource } from '@/domain/models/app/pages/components/data-source'
import type { PageSearchValue } from '@/domain/models/app/tables/page-search-service'

type RecordRow = Readonly<Record<string, unknown>>

/** Who a section's rows are read for, and what its row template asks of them. */
export interface SectionReader {
  readonly app: App
  readonly session: SessionInfo | undefined
  readonly db: DataSourceDb
  readonly requestedFields: readonly string[] | undefined
  readonly nestedListBatch?: NestedListBatch | undefined
  /** The channel's search term, narrowing the section as the records API's `?q=` does. */
  readonly search?: PageSearchValue | undefined
  /** The section is a copy nested in each row of another component: its own bound is smaller. */
  readonly nestedInRows?: boolean | undefined
  /** The window of a paged list the page address names: this page of rows, and their total. */
  readonly window?: { readonly page: number; readonly pageSize: number } | undefined
}

/**
 * Rows a server-drawn section reads: `limit`, its page size, or the smaller of
 * both, never past the engine's bound, which also bounds a section declaring
 * neither (`drawnRowsWindow`).
 */
function rowWindow(dataSource: DataSource | undefined, nested: boolean): DrawnRowsWindow {
  const { limit, pagination } = dataSource ?? {}
  return drawnRowsWindow({ limit, pageSize: pagination?.pageSize }, nested)
}

/** A binding's own `fields`, `filter` and `sort`, as one query of rows. */
export function bindingQuery(
  dataSource: DataSource | undefined,
  requestedFields: readonly string[] | undefined
): CallerRowsQuery {
  return {
    ...(requestedFields !== undefined ? { fields: requestedFields } : {}),
    ...(dataSource?.filter !== undefined ? { filter: dataSource.filter } : {}),
    ...(dataSource?.sort !== undefined ? { sort: dataSource.sort } : {}),
  }
}

/**
 * The reads of one page drawing, by the rows they ask: two lists over the same
 * rows of one table (same filter, sort, window and fields asked, for the one
 * reader the drawing is for) share ONE read. Keyed by the
 * drawing's reader (`db`, built once per request), so nothing is shared across
 * requests or readers; reads of different rows are never merged.
 */
const sameRowsReads = new WeakMap<DataSourceDb, Map<string, Promise<unknown>>>()

function readSameRowsOnce<A>(
  db: DataSourceDb,
  question: unknown,
  read: () => Promise<A>
): Promise<A> {
  const reads = sameRowsReads.get(db) ?? new Map<string, Promise<unknown>>()

  sameRowsReads.set(db, reads)
  const key = JSON.stringify(question)
  const kept = reads.get(key) as Promise<A> | undefined
  if (kept !== undefined) return kept
  const reading = read()
  // eslint-disable-next-line functional/immutable-data -- see above: the per-drawing memo of same-rows reads
  reads.set(key, reading)
  return reading
}

/** The label reader a batch labels its rows with, once, when the drawing has one. */
const labelsOf = (ctx: SectionReader, tableName: string) => {
  const { readRecordLabels } = ctx.db
  return (
    readRecordLabels &&
    ((rows: readonly RecordRow[]) => readRecordLabels(ctx.app, tableName, rows, ctx.session))
  )
}

/**
 * A section's rows and their total: through its view's route when it names one
 * (no batch of the table's reads shares those), else through the records gate,
 * a copy of a list nested in each row of another reading from its rows' one read.
 */
export async function sectionRows(
  dataSource: DataSource | undefined,
  tableName: string,
  ctx: SectionReader
): Promise<{
  readonly rows: readonly RecordRow[]
  readonly total: number
  readonly bounded: boolean
}> {
  const searched = ctx.search === undefined ? {} : { search: ctx.search }
  const window = rowWindow(dataSource, ctx.nestedInRows === true)
  const query = {
    ...bindingQuery(dataSource, ctx.requestedFields),
    ...searched,
    pageSize: window.size,
    ...ctx.window,
  }
  const bound = boundViewOf(ctx.app, dataSource)
  const read = (asked: CallerRowsQuery, withTotal: boolean) =>
    readSameRowsOnce(ctx.db, [tableName, dataSource?.view, asked, withTotal], () =>
      readRowsThrough(bound, {
        ...{ app: ctx.app, session: ctx.session, db: ctx.db },
        ...{ tableName, query: asked, withTotal },
      })
    )
  // A paged list's window is one read of its rows and one count, drawn once on its page.
  if (ctx.window !== undefined) return { ...(await read(query, true)), bounded: false }
  // A batch groups copies by their filter alone, so a searched read is its own.
  const batch = bound === undefined && ctx.search === undefined ? ctx.nestedListBatch : undefined
  const batched = await batch?.(
    tableName,
    query,
    (asked) => read(asked, false),
    labelsOf(ctx, tableName)
  )
  if (batched !== undefined) return { ...batched, bounded: window.bounded }
  if (!window.bounded) {
    return {
      ...(await read(query, dataSource?.pagination?.pageSize !== undefined)),
      bounded: false,
    }
  }
  return { ...(await boundedRead(query, window.size, read)), bounded: true }
}

/**
 * The rows of a section the engine bounds, and how many its reader may read:
 * one row past the bound is read, and only a section holding more is counted,
 * so a section that fits costs the one read it always did.
 */
async function boundedRead(
  query: CallerRowsQuery,
  size: number,
  read: (asked: CallerRowsQuery, withTotal: boolean) => Promise<CallerRows>
): Promise<CallerRows> {
  const probe = await read({ ...query, pageSize: size + 1 }, false)
  if (probe.rows.length <= size) return { rows: probe.rows, total: probe.rows.length }
  const { total } = await read({ ...query, pageSize: 1 }, true)
  return { rows: probe.rows.slice(0, size), total }
}
