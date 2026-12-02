/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The records of a table whose rows live in an outside database: each
 * operation judged by the permission compiler (`outside-query-authorisation.ts`)
 * first, then run on the table source port with the query it branded. A caller
 * the table does not admit is answered before the port is asked, so no
 * statement leaves the engine for her.
 */

import { Effect } from 'effect'
import { TableSource } from '@/application/ports/repositories/tables/table-source'
import { NotFoundError } from '@/domain/errors'
import {
  authoriseOutsideCreate,
  authoriseOutsideDelete,
  authoriseOutsideGet,
  authoriseOutsideList,
  authoriseOutsideUpdate,
  authoriseOutsideWriteTarget,
  readsWholeTable,
  type OutsideAuthorisationRequirements,
  type OutsideCaller,
  type OutsideListRequest,
  type OutsideTable,
} from './outside-query-authorisation'
import type { OutsideRow } from '@/application/ports/repositories/tables/table-source'
import type { TableSourceError } from '@/domain/errors/table-source-error'
import type { ValidationError } from '@/domain/errors/validation-error'
import type { App } from '@/domain/models/app'

type Requirements = OutsideAuthorisationRequirements | TableSource

/** How a page of an outside table is described to its reader. */
export interface OutsidePagination {
  readonly page: number
  readonly limit: number
  readonly offset: number
  readonly total: number
  readonly totalPages: number
  readonly hasNextPage: boolean
  readonly hasPreviousPage: boolean
}

/** A page of records the caller may read. */
export interface OutsideListAnswer {
  readonly records: readonly OutsideRow[]
  readonly pagination: OutsidePagination
}

const paginationOf = (request: OutsideListRequest, total: number): OutsidePagination => ({
  page: Math.floor(request.offset / request.limit) + 1,
  limit: request.limit,
  offset: request.offset,
  total,
  totalPages: Math.ceil(total / request.limit),
  hasNextPage: request.offset + request.limit < total,
  hasPreviousPage: request.offset > 0,
})

const missing = () => new NotFoundError('Record not found')

/** The records of the page the caller asked for, under her permissions. */
export const listOutsideRecords = (
  app: App,
  table: OutsideTable,
  caller: OutsideCaller,
  request: OutsideListRequest
): Effect.Effect<
  OutsideListAnswer,
  NotFoundError | ValidationError | TableSourceError,
  Requirements
> =>
  Effect.gen(function* () {
    const query = yield* authoriseOutsideList(app, table, caller, request)
    if (query === undefined) return { records: [], pagination: paginationOf(request, 0) }
    const source = yield* TableSource
    const page = yield* source.list(query)
    return { records: page.rows, pagination: paginationOf(request, page.total) }
  }).pipe(Effect.withSpan('tables.outside.list', { attributes: { table: table.name } }))

/** One record the caller may read; missing when she may not. */
export const getOutsideRecord = (
  app: App,
  table: OutsideTable,
  caller: OutsideCaller,
  recordId: string
): Effect.Effect<OutsideRow, NotFoundError | TableSourceError, Requirements> =>
  Effect.gen(function* () {
    const query = yield* authoriseOutsideGet(app, table, caller, recordId)
    const source = yield* TableSource
    const row = yield* source.get(query)
    return row ?? (yield* Effect.fail(missing()))
  }).pipe(Effect.withSpan('tables.outside.get', { attributes: { table: table.name } }))

/** The row a write names, read whole under the caller's read rule; missing when she cannot reach it. */
const writeTarget = (
  app: App,
  table: OutsideTable,
  caller: OutsideCaller,
  write: { readonly recordId: string; readonly kind: 'update' | 'delete' }
) =>
  Effect.gen(function* () {
    const query = yield* authoriseOutsideWriteTarget(app, table, caller, write)
    const source = yield* TableSource
    const row = yield* source.get(query)
    return row === undefined ? yield* Effect.fail(missing()) : row.fields
  })

/**
 * Whether a create the outside database refused may be told to her as such:
 * she reads the whole table, or a row she may read already holds the key she
 * wrote, which the refusal is then about whatever else it names.
 */
const createRefusalTellable = (
  app: App,
  table: OutsideTable,
  caller: OutsideCaller,
  values: Readonly<Record<string, unknown>>
) =>
  Effect.gen(function* () {
    if (yield* readsWholeTable(app, table, caller, Object.keys(values))) return true
    const key = values[table.source.primaryKey]
    if (key === undefined || key === null) return false
    const held = yield* Effect.result(getOutsideRecord(app, table, caller, String(key)))
    return held._tag === 'Success'
  })

/**
 * The outside database's refusal of a write, as the caller may hear it: `409`
 * when `tellable`, else the `404` of a write out of her reach, so a refusal
 * never tells her that a row she may not read exists.
 */
const refusalHeardAs = <A, R>(
  write: Effect.Effect<A, TableSourceError, R>,
  tellable: Effect.Effect<boolean, never, Requirements>
): Effect.Effect<A, TableSourceError | NotFoundError, R | Requirements> =>
  Effect.catchTag(write, 'SourceRefusedWrite', (refused) =>
    Effect.flatMap(tellable, (tell): Effect.Effect<never, TableSourceError | NotFoundError> =>
      Effect.fail(tell ? refused : missing())
    )
  )

/** Update a record the caller may write; answers it as she may read it. */
export const updateOutsideRecord = (
  app: App,
  table: OutsideTable,
  caller: OutsideCaller,
  update: { readonly recordId: string; readonly values: Readonly<Record<string, unknown>> }
): Effect.Effect<OutsideRow, NotFoundError | ValidationError | TableSourceError, Requirements> =>
  Effect.gen(function* () {
    const target = { recordId: update.recordId, kind: 'update' as const }
    const existing = yield* writeTarget(app, table, caller, target)
    const query = yield* authoriseOutsideUpdate(app, table, caller, { ...update, existing })
    const source = yield* TableSource
    const tellable = readsWholeTable(app, table, caller, Object.keys(update.values))
    const row = yield* refusalHeardAs(source.update(query), tellable)
    return row ?? (yield* Effect.fail(missing()))
  }).pipe(Effect.withSpan('tables.outside.update', { attributes: { table: table.name } }))

/** Delete a record the caller may delete: the outside database's own delete. */
export const deleteOutsideRecord = (
  app: App,
  table: OutsideTable,
  caller: OutsideCaller,
  recordId: string
): Effect.Effect<void, NotFoundError | TableSourceError, Requirements> =>
  Effect.gen(function* () {
    const existing = yield* writeTarget(app, table, caller, { recordId, kind: 'delete' })
    const query = yield* authoriseOutsideDelete(app, table, caller, { recordId, existing })
    const source = yield* TableSource
    const deleted = yield* source.delete(query)
    if (!deleted) return yield* Effect.fail(missing())
  }).pipe(Effect.withSpan('tables.outside.delete', { attributes: { table: table.name } }))

/** Create a record the caller may create; answers it as she may read it. */
export const createOutsideRecord = (
  app: App,
  table: OutsideTable,
  caller: OutsideCaller,
  values: Readonly<Record<string, unknown>>
): Effect.Effect<OutsideRow, NotFoundError | ValidationError | TableSourceError, Requirements> =>
  Effect.gen(function* () {
    const query = yield* authoriseOutsideCreate(app, table, caller, values)
    const source = yield* TableSource
    const tellable = createRefusalTellable(app, table, caller, values)
    return yield* refusalHeardAs(source.create(query), tellable)
  }).pipe(Effect.withSpan('tables.outside.create', { attributes: { table: table.name } }))
