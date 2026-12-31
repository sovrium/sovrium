/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The records doors of a table whose rows live in an outside database.
 *
 * Mounted on `/api/tables/:tableId/*` right after the table and its caller are
 * resolved, it answers every request beneath such a table itself: the list, a
 * record, an update, a delete and a create, each judged by the outside table's
 * permission compiler before any statement leaves the engine; and `404` for
 * every other door (trash, history, comments, views, exports, webhooks), which
 * an outside table does not have. A table the app stores passes through
 * untouched.
 *
 * Every door judges the caller before it reads her request: a caller the table
 * does not admit gets the `404` of a table that does not exist, whatever her
 * query string or body holds; only one it admits is told `400` that her
 * filter, sort, page or body is wrong. A create, which a caller granted
 * `create` may file on a table she may not read, answers a body it refuses
 * with that `404` too unless she may read the table.
 *
 * A write body not labelled JSON is `415`, as on every `/api/tables` route
 * (the shape a page on another site can send without a preflight).
 * A source that cannot answer is `503` with `Retry-After`, and a write the
 * outside database refused on its own constraint is `409`, both through
 * `sanitizeError`, never with the outside database's words.
 */

import { Effect, type Schema } from 'effect'
import {
  createOutsideRecord,
  deleteOutsideRecord,
  getOutsideRecord,
  listOutsideRecords,
  updateOutsideRecord,
} from '@/application/use-cases/tables/outside-record-programs'
import { SOURCE_RETRY_AFTER_SECONDS } from '@/domain/errors/table-source-error'
import { ValidationError } from '@/domain/errors/validation-error'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { decodeRecordId } from '@/domain/kernel/url/record-id-segment'
import {
  createRecordRequestSchema,
  listOutsideRecordsResponseSchema,
  outsideRecordSchema,
  updateRecordRequestSchema,
} from '@/domain/models/api/tables/records'
import { isOutsideTable } from '@/domain/models/app/tables/source-service'
import { runDomainPromise } from '@/infrastructure/logging/request-effect'
import { nonJsonBodyRefusal } from '@/presentation/api/middleware/json-body'
import { readPasswordsForRecordsRead } from '@/presentation/api/middleware/read-password-unlocks'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { decodeJsonBody } from '@/presentation/api/runtime/request-body'
import { runHandlerEffect, toErrorResponse } from '@/presentation/api/runtime/run-effect'
import { listRequestRefusal } from './list-bounds-validation'
import { callerReadsTable } from './table-read-gate'
import type { QueryFilterNode } from '@/application/ports/repositories/tables/query-filter'
import type { AuthorisedSort } from '@/application/ports/repositories/tables/table-source'
import type {
  OutsideCaller,
  OutsideListRequest,
  OutsideTable,
} from '@/application/use-cases/tables/outside-query-authorisation'
import type { App } from '@/domain/models/app'
import type { RequestServices } from '@/infrastructure/logging/request-effect'
import type { Context, Next } from 'hono'

/** The most rows one page of an outside table holds. */
const MAX_PAGE = 100

/** The page size when the caller names none. */
const DEFAULT_PAGE = 100

type OutsideRoute =
  | { readonly kind: 'list' }
  | { readonly kind: 'create' }
  | {
      readonly kind: 'get' | 'update' | 'delete'
      /** `undefined` for an id whose percent-encoding is broken. */
      readonly recordId: string | undefined
    }

/** The request path's segments beneath `/api/tables/:tableId`. */
const segmentsBelowTable = (path: string): readonly string[] =>
  path
    .split('/')
    .filter((segment) => segment.length > 0)
    .slice(3)

const RECORD_METHODS: Readonly<Record<string, 'get' | 'update' | 'delete'>> = {
  GET: 'get',
  PATCH: 'update',
  DELETE: 'delete',
}

/** The door a request names, or `undefined` for one an outside table does not have. */
const routeOf = (method: string, segments: readonly string[]): OutsideRoute | undefined => {
  const [head, recordId, rest] = segments
  if (head !== 'records' || rest !== undefined) return undefined
  if (recordId === undefined) {
    if (method === 'GET') return { kind: 'list' }
    return method === 'POST' ? { kind: 'create' } : undefined
  }
  // An outside table has no batch doors: the path is never read as the key `batch`.
  if (recordId === 'batch') return undefined
  const kind = RECORD_METHODS[method]
  // A broken percent-encoding names no record: judged after the read verdict, as a missing one.
  return kind === undefined ? undefined : { kind, recordId: decodeRecordId(recordId) }
}

/** The table-description doors, which read the config alone and stay the app's own. */
const isDescription = (method: string, segments: readonly string[]): boolean =>
  method === 'GET' &&
  (segments.length === 0 || (segments.length === 1 && segments[0] === 'permissions'))

const isFilterNode = (node: unknown): node is QueryFilterNode => {
  if (node === null || typeof node !== 'object') return false
  const record = node as Readonly<Record<string, unknown>>
  if (Array.isArray(record['and'])) return record['and'].every(isFilterNode)
  if (Array.isArray(record['or'])) return record['or'].every(isFilterNode)
  return typeof record['field'] === 'string' && typeof record['operator'] === 'string'
}

/** The caller's `?filter=`, a filter tree, or the refusal of one that is not. */
const filterOf = (raw: string | undefined): QueryFilterNode | undefined | ValidationError => {
  if (raw === undefined || raw === '') return undefined
  const parsed = parseJsonText(raw)
  return isFilterNode(parsed) ? parsed : new ValidationError('Invalid filter parameter')
}

/** The caller's `?sort=field:asc,other:desc`. */
const sortOf = (raw: string | undefined): readonly AuthorisedSort[] | ValidationError => {
  if (raw === undefined || raw === '') return []
  const keys = raw.split(',').map((part) => {
    const [field = '', direction = 'asc'] = part.trim().split(':')
    return { field, direction: direction.toLowerCase() }
  })
  return keys.every(
    (key) => key.field !== '' && (key.direction === 'asc' || key.direction === 'desc')
  )
    ? keys.map((key) => ({ field: key.field, direction: key.direction as 'asc' | 'desc' }))
    : new ValidationError('Invalid sort parameter')
}

const wholeNumber = (raw: string | undefined, fallback: number): number => {
  const value = raw === undefined ? Number.NaN : Number(raw)
  return Number.isInteger(value) && value >= 0 ? value : fallback
}

/** A page or offset the caller wrote as a number past every page: her mistake, refused. */
const beyondBound = (raw: string | undefined): boolean => {
  const value = raw === undefined ? Number.NaN : Number(raw)
  return Number.isFinite(value) && !Number.isSafeInteger(value) && value > 0
}

/** The page the caller asked for, at most a hundred rows, as the records API serves every table. */
const listRequestOf = (c: Context): OutsideListRequest | ValidationError => {
  if ([c.req.query('page'), c.req.query('offset')].some(beyondBound)) {
    return new ValidationError('Invalid pagination parameter')
  }
  // The list's bounds, before the filter is walked; the table's gate still answers first.
  const overBound = listRequestRefusal((parameter) => c.req.query(parameter))
  if (overBound !== undefined) return new ValidationError(overBound)
  const filter = filterOf(c.req.query('filter'))
  if (filter instanceof ValidationError) return filter
  const sort = sortOf(c.req.query('sort'))
  if (sort instanceof ValidationError) return sort
  const limit = Math.min(Math.max(wholeNumber(c.req.query('limit'), DEFAULT_PAGE), 1), MAX_PAGE)
  const page = wholeNumber(c.req.query('page'), 0)
  const offset = page > 0 ? (page - 1) * limit : wholeNumber(c.req.query('offset'), 0)
  return { filter, sort, limit, offset }
}

/** The `fields` of a write's JSON body, decoded against the records API's own request schema. */
const writtenFieldsOf = async (
  c: Context,
  kind: 'create' | 'update'
): Promise<Readonly<Record<string, unknown>> | ValidationError> => {
  const schema = kind === 'create' ? createRecordRequestSchema : updateRecordRequestSchema
  const { decoded } = await decodeJsonBody(c, schema)
  return decoded.success ? decoded.data.fields : new ValidationError('Invalid request body')
}

/** The sanitized answer, `Retry-After` on an unavailable source. */
const failureAnswer = (c: Context, failure: unknown): Response => {
  const response = toErrorResponse(c, failure)
  if (response.status === 503) {
    response.headers.set('Retry-After', String(SOURCE_RETRY_AFTER_SECONDS))
  }
  return response
}

/**
 * The program's answer, held to its published contract before it leaves; a
 * value the contract refuses is the route's own fault, answered as a server
 * error, never sent.
 */
const answer = <T>(
  c: Context,
  program: Effect.Effect<T, unknown, RequestServices>,
  contract: Schema.Top | undefined,
  status: 200 | 201 = 200
) =>
  runHandlerEffect(
    c,
    whileCallerStays(
      c,
      Effect.match(program, {
        onFailure: (failure) => failureAnswer(c, failure),
        onSuccess: (value) => {
          if (contract === undefined) return c.json(value as object, status)
          const decoded = decodeSafe(contract)(value)
          return decoded.success
            ? c.json(decoded.data as object, status)
            : toErrorResponse(c, new Error('an outside record broke its response contract'))
        },
      })
    )
  )

/** What a caller who went away is answered: nobody reads it. */
const CALLER_GONE_STATUS = 499

/** Settles once the caller's connection closes. */
const callerGone = (c: Context): Effect.Effect<void> =>
  Effect.callback<void>((resume) => {
    const { signal } = c.req.raw
    if (signal.aborted) return resume(Effect.void)
    const onAbort = () => resume(Effect.void)
    signal.addEventListener('abort', onAbort, { once: true })
    return Effect.sync(() => signal.removeEventListener('abort', onAbort))
  })

/**
 * `program`, given up when its caller goes away: its fiber is interrupted,
 * which cancels the statement on the outside database and discards its
 * connection, so a request opened and dropped never holds a pool slot until
 * the operator's statement bound ends it.
 */
const whileCallerStays = <R>(
  c: Context,
  program: Effect.Effect<Response, never, R>
): Effect.Effect<Response, never, R> =>
  Effect.raceFirst(
    program,
    Effect.as(callerGone(c), new Response(null, { status: CALLER_GONE_STATUS }))
  )

/**
 * The `415` a write whose body is not labelled JSON earns, in the order an own
 * table answers it (`refuseNonJsonBody`, after the read gate): a create is
 * refused at once, an update or a delete only for a caller who may read the
 * table, the others reading a missing one. `undefined` when the body may be read.
 */
const nonJsonWriteRefusal = async (
  c: Context,
  app: App,
  table: OutsideTable,
  route: OutsideRoute
): Promise<Response | undefined> => {
  if (route.kind === 'list' || route.kind === 'get') return undefined
  const refusal = nonJsonBodyRefusal(c)
  if (refusal === undefined || route.kind === 'create') return refusal
  return (await readsTable(c, app, table)) ? refusal : notFound(c)
}

/** Whether the caller passes the table's read verdict, the one every door asks first. */
const readsTable = (c: Context, app: App, table: OutsideTable): Promise<boolean> =>
  runDomainPromise(c, callerReadsTable(c, app, table))

/**
 * The answer to a request the caller got wrong: `400` for a caller the table
 * admits, the missing table's `404` for any other, so her mistake never tells
 * her the table exists.
 */
const mistakeAnswer = async (
  c: Context,
  on: { readonly app: App; readonly table: OutsideTable },
  mistake: ValidationError
): Promise<Response> =>
  (await readsTable(c, on.app, on.table)) ? failureAnswer(c, mistake) : notFound(c)

const serve = async (
  c: Context,
  app: App,
  table: OutsideTable,
  route: OutsideRoute
): Promise<Response> => {
  const refused = await nonJsonWriteRefusal(c, app, table, route)
  if (refused !== undefined) return refused
  const { session, userRole, userGroups } = getTableContext(c)
  const caller: OutsideCaller = {
    session,
    userRole,
    userGroups,
    unlockedReadPasswords: readPasswordsForRecordsRead(c, app),
  }
  if (route.kind === 'list') {
    const request = listRequestOf(c)
    if (request instanceof ValidationError) return mistakeAnswer(c, { app, table }, request)
    return answer(
      c,
      Effect.map(listOutsideRecords(app, table, caller, request), (page) => ({
        ...page,
        appliedQuery: null,
      })),
      listOutsideRecordsResponseSchema
    )
  }
  if (route.kind === 'create') {
    const fields = await writtenFieldsOf(c, 'create')
    if (fields instanceof ValidationError) return mistakeAnswer(c, { app, table }, fields)
    return answer(c, createOutsideRecord(app, table, caller, fields), outsideRecordSchema, 201)
  }
  return serveRecord(c, { app, table, caller }, route)
}

/** The doors of one record: read, delete and update. */
const serveRecord = async (
  c: Context,
  on: { readonly app: App; readonly table: OutsideTable; readonly caller: OutsideCaller },
  route: Extract<OutsideRoute, { readonly recordId: unknown }>
): Promise<Response> => {
  const { app, table, caller } = on
  // An id no row can hold reaches the compiler as one: the read verdict first, then a missing record.
  const recordId = route.recordId ?? ''
  if (route.kind === 'get') {
    return answer(c, getOutsideRecord(app, table, caller, recordId), outsideRecordSchema)
  }
  if (route.kind === 'delete') {
    const deleted = Effect.as(deleteOutsideRecord(app, table, caller, recordId), { success: true })
    return answer(c, deleted, undefined)
  }
  const values = await writtenFieldsOf(c, 'update')
  if (values instanceof ValidationError) return mistakeAnswer(c, { app, table }, values)
  return answer(
    c,
    updateOutsideRecord(app, table, caller, { recordId, values }),
    outsideRecordSchema
  )
}

/**
 * Serve every request beneath a table whose rows live in an outside database;
 * pass every other table's request on.
 */
export const serveOutsideTable =
  (app: App) =>
  async (c: Context, next: Next): Promise<Response | void> => {
    const table = app.tables?.find((candidate) => candidate.name === getTableContext(c).tableName)
    if (table === undefined || !isOutsideTable(table)) return next()
    const segments = segmentsBelowTable(c.req.path)
    if (isDescription(c.req.method, segments)) return next()
    const route = routeOf(c.req.method, segments)
    return route === undefined ? notFound(c) : serve(c, app, table, route)
  }
