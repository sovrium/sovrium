/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The ONE record a `mode: 'single'` binding draws, read for one visitor — the
 * component-level binding (`resolveSingleMode`) and the page-level one
 * (`resolvePageParentRecord`) alike.
 *
 * A binding with no `filter` reads as it always has
 * ({@link readRecordForCaller}): the route parameter's row, or the first row the
 * visitor may read. A binding WITH a `filter` binds the first row that filter
 * matches, in the binding's `sort` — and, when a route parameter names the row
 * too, the row matching both. A row outside the filter is answered exactly as
 * a row that does not exist: `undefined`, which every caller turns into the
 * page's own not-found. It is read through the same records gate as a list
 * ({@link readRowsForCaller}), so the table's read permission, its row-level
 * rule, the trash and the column mask all still apply.
 *
 * The filter selects which record the binding shows; it is not an access
 * rule. A record it leaves out can still be read wherever the table's own
 * permissions allow it.
 *
 * Which column a route segment is compared with is one rule for every caller
 * ({@link routeParamLookupOf}): the column named like the parameter when the
 * table declares one, the record id otherwise; a value no such column could
 * hold reads as no record, and so does a column the reader may not read.
 */

import { callerReaderFromSession } from '@/domain/models/app/tables/caller-record-gate-service'
import {
  columnReadableBy,
  routeParamLookupOf,
  type RouteParamLookup,
} from '@/domain/models/app/tables/route-param-lookup-service'
import { decodeStoredJsonColumns } from '@/domain/models/app/tables/stored-json-service'
import { readRecordForCaller } from './caller-record-read'
import { readRowsForCaller } from './record-read-gate'
import { boundViewOf, readViewRowsForCaller } from './view-route-rows'
import type { NestedListBatch } from './nested-list-batch'
import type { CallerRowsQuery } from './record-read-gate'
import type { DataFilter, DataSort } from '@/domain/models/app/pages/components/data-source'

type ReadRecordInput = Parameters<typeof readRecordForCaller>[0]
type RecordRow = Readonly<Record<string, unknown>>

/** The row a binding draws: the one a route segment names, or the first she may read. */
export type BoundRowAt = { readonly param: string; readonly value: string } | 'first-readable'

/** The part of a binding that narrows which record it reads. */
export interface SingleBindingQuery {
  readonly filter?: readonly DataFilter[]
  readonly sort?: readonly DataSort[]
  /** One of the table's declared views: the record is the one its route serves. */
  readonly view?: string | number
}

/**
 * The binding's record for this visitor, or `undefined` when there is none —
 * see the module header. `binding.filter` must already be concrete: its
 * `$param` and `$currentUser` references resolved.
 */
export async function readBoundRecordForCaller(
  input: Omit<ReadRecordInput, 'at'> & {
    readonly at: BoundRowAt
    readonly binding: SingleBindingQuery | undefined
    /** The one read the copies of this binding in each row of a list share. */
    readonly batch?: NestedListBatch | undefined
  }
): Promise<RecordRow | undefined> {
  const record = await readBoundRow(input)
  // A list or `json` column reaches the page as its structure on SQLite too, as on PostgreSQL.
  const table = input.app.tables?.find((candidate) => candidate.name === input.tableName)
  return record === undefined ? undefined : decodeStoredJsonColumns(table, record)
}

/** A binding naming no declared view: its row is read through the records gate. */
const NOT_VIEWED = Symbol('not viewed')

/**
 * The first row a view's route serves the reader among those `filter` keeps,
 * when the binding names one of its table's views: a record the view leaves
 * out is then missing, for a reader the table admits too. A route segment
 * compared with a field the view leaves out names no record: the route cannot
 * be asked about that field, and dropping the condition would answer the
 * view's first row for any address.
 */
async function readThroughView(
  reader: Pick<ReadRecordInput, 'app' | 'tableName' | 'db'>,
  binding: SingleBindingQuery | undefined,
  filter: readonly DataFilter[]
): Promise<RecordRow | undefined | typeof NOT_VIEWED> {
  const viewed = boundViewOf(reader.app, { table: reader.tableName, view: binding?.view })
  if (viewed === undefined) return NOT_VIEWED
  if (filter.some((condition) => viewed.leftOut.has(condition.field))) return undefined
  return (await readViewRowsForCaller(viewed, { filter, pageSize: 1 }, reader.db)).rows[0]
}

/** The condition naming the route segment's row; none for the first row the reader may read. */
const pinOf = (at: RouteParamLookup | 'first-readable'): readonly DataFilter[] =>
  at === 'first-readable' ? [] : [{ field: at.field, operator: 'eq', value: at.value }]

/** The bound row as the driver hands it back (see {@link readBoundRecordForCaller}). */
async function readBoundRow(
  input: Parameters<typeof readBoundRecordForCaller>[0]
): Promise<RecordRow | undefined> {
  const { binding, at: bound, fields, batch, ...reader } = input
  const at = bound === 'first-readable' ? bound : lookupOf(reader, bound, binding)
  if (at === undefined) return undefined
  const filter = binding?.filter ?? []
  const pin = pinOf(at)
  const viewed = await readThroughView(reader, binding, [...filter, ...pin])
  if (viewed !== NOT_VIEWED) return viewed
  if (filter.length === 0) return readRecordForCaller({ ...reader, at, fields })
  const query = {
    filter: [...filter, ...pin],
    ...(binding?.sort !== undefined ? { sort: binding.sort } : {}),
    ...(fields !== undefined ? { fields } : {}),
  }
  return firstRowOf(reader, query, batch)
}

/** The first row `query` matches for the reader, from her batch's one read when it is a copy's. */
async function firstRowOf(
  reader: Omit<ReadRecordInput, 'at' | 'fields'>,
  matching: CallerRowsQuery,
  batch: NestedListBatch | undefined
): Promise<RecordRow | undefined> {
  const query = { ...matching, pageSize: 1, page: 1 }
  const readAll = (asked: CallerRowsQuery) => readRowsForCaller({ ...reader, query: asked })
  const { rows } = (await batch?.(reader.tableName, query, readAll)) ?? (await readAll(query))
  return rows[0]
}

/**
 * The column and value a route segment is compared with, or `undefined` for no
 * row. A table the config does not declare has no columns to read, so its
 * segment keeps naming the column it is named after. Through a view, a column
 * is readable when the view serves it: its route, and its grant, decide who
 * reads it, as they do for the record itself.
 */
function lookupOf(
  { app, tableName, session }: Pick<ReadRecordInput, 'app' | 'tableName' | 'session'>,
  segment: Exclude<BoundRowAt, 'first-readable'>,
  binding: SingleBindingQuery | undefined
): RouteParamLookup | undefined {
  const table = app.tables?.find((candidate) => candidate.name === tableName)
  if (table === undefined) return { field: segment.param, value: segment.value }
  const viewed = boundViewOf(app, { table: tableName, view: binding?.view })
  // A column the reader may not read names no record for her (no query is run).
  const readable =
    viewed === undefined
      ? columnReadableBy(app, tableName, callerReaderFromSession(session, app))
      : (field: string) => !viewed.leftOut.has(field)
  return routeParamLookupOf(table, segment, { scopeTables: app.auth?.scopeTables, readable })
}
