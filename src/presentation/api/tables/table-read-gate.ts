/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The table's read gate, run BEFORE anything else looks at the request.
 *
 * One rule: a value the caller may not read is never hers to change, nor
 * handed back to her. On a table the caller may not read, every route that
 * reads, or writes to, what the table already holds answers exactly as a table
 * that does not exist — `404`, the same body — whatever the request's shape:
 *
 *  - the records list and a single record (a malformed `format`, `timezone` or
 *    list query included, so a validator never answers before the gate);
 *  - an update of an existing record by every door — PATCH, the edit form, the
 *    batch route, bulk-update — and an upsert, whose merge reads the table to
 *    find its match (answering a match `404` and a miss `200` would tell the
 *    caller which records exist);
 *  - a delete of an existing record by every door — DELETE, the delete form,
 *    both batch delete routes, bulk-delete — so a stored record answers as a
 *    missing one, and nothing is deleted;
 *  - the caller's saved views and preferences on the table;
 *  - a view's records, judged by the view's own grant (or the table's, when
 *    the view declares none), so a malformed `order` meets the gate first.
 *
 * A create is the exception: a caller granted `create` on a table she may not
 * read files a record (the records-API twin of a public form), one at a time
 * or by the batch route. Any refusal of her body that would describe the
 * table — a malformed body, an unknown or missing field, a value the column
 * refuses, a duplicate of a unique value — answers the missing table's `404`
 * instead, and the answer to her create carries no value of the record, nor
 * its id (see `record-write-handlers.ts` and `batch-routes.ts`).
 */

import { Effect } from 'effect'
import { viewReadAdmits } from '@/application/use-cases/tables/table-operations'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { findViewByKey } from '@/domain/models/app/tables/views/view-read-service'
import { runDomainPromise } from '@/infrastructure/logging/request-effect'
import { readPasswordsForViewRead } from '@/presentation/api/middleware/read-password-unlocks'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { layerResponse } from '@/presentation/api/runtime/replace-response'
import { holdsShareGrantOn } from './record-share-grant'
import { guardForTable, resolveAccessRolesFor } from './row-level-guard'
import { checkGetReadGate } from './row-level-read-helpers'
import type { App, Table } from '@/domain/models/app'
import type { Context, Next } from 'hono'

/**
 * Whether the caller passes the table's records read gate — the very gate
 * `GET /records/:id` asks: the table's effective `read` over the caller's role,
 * groups and, under row-level rules, `user_access` roles.
 */
export const callerReadsTable = (c: Context, app: App, table: Table | undefined) => {
  if (table === undefined) return Effect.succeed(false)
  const { session, userRole, userGroups } = getTableContext(c)
  return Effect.map(
    guardForTable(session, { userRole, userGroups }, table, app),
    (guard) => checkGetReadGate({ c, app, table, userRole, userGroups, guard }) === undefined
  )
}

/** What the gate must decide for a request, read off its method and path. */
type GateKind = 'table' | 'create' | 'view' | 'none'

/**
 * Path words that sit where a record id would, on a POST, and read the table.
 * An import matches its rows against the records it may read (`skip`,
 * `overwrite`, `match`), as an upsert does, and so does its check. What the
 * columns of a file are is asked by whoever may then import it.
 */
const READING_POSTS: ReadonlySet<string> = new Set([
  'upsert',
  'import',
  'bulk-update',
  'bulk-delete',
])

/** Actions under `/records/:recordId/` a POST performs on what the table holds. */
const READING_ACTIONS: ReadonlySet<string> = new Set(['update', 'delete'])

/** What is asked under `/records/import/` before an import. */
const IMPORT_QUESTIONS: ReadonlySet<string> = new Set(['check', 'columns'])

/** `/records` itself: a list reads the table, a create files into it. */
const gateKindForCollection = (method: string): GateKind => {
  if (method === 'GET') return 'table'
  return method === 'POST' ? 'create' : 'none'
}

/** `/records/:recordId`: a read, an update or a delete of a record, or a reading POST word. */
const gateKindForRecord = (method: string, recordId: string): GateKind => {
  if (method === 'GET' || method === 'PATCH' || method === 'DELETE') return 'table'
  if (method !== 'POST') return 'none'
  if (recordId === 'batch') return 'create'
  return READING_POSTS.has(recordId) ? 'table' : 'none'
}

const gateKindForRecords = (method: string, segments: readonly string[]): GateKind => {
  const [, recordId, action] = segments
  if (recordId === undefined) return gateKindForCollection(method)
  if (action === undefined) return gateKindForRecord(method, recordId)
  if (method !== 'POST' || segments.length !== 3) return 'none'
  const actions = recordId === 'import' ? IMPORT_QUESTIONS : READING_ACTIONS
  const reads = actions.has(action)
  return reads ? 'table' : 'none'
}

/**
 * The gate a request beneath `/api/tables/:tableId` must pass first. A `HEAD`
 * is routed as the `GET` it shadows, so it passes the same gate.
 */
const gateKindFor = (requestMethod: string, segments: readonly string[]): GateKind => {
  const method = requestMethod === 'HEAD' ? 'GET' : requestMethod
  const [head] = segments
  if (head === 'records') return gateKindForRecords(method, segments)
  if (head === 'views' && method === 'GET' && segments.length === 3 && segments[2] === 'records') {
    return 'view'
  }
  return 'none'
}

/** The request path's segments beneath `/api/tables/:tableId`. */
const segmentsBelowTable = (path: string): readonly string[] =>
  path
    .split('/')
    .filter((segment) => segment.length > 0)
    .slice(3)

/** The statuses of a create refusal that describes the table's shape or contents. */
const DESCRIBING_REFUSALS: ReadonlySet<number> = new Set([400, 409, 422])

/** Run a create for a caller who may not read the table, masking what would describe it. */
const createWithoutRead = async (c: Context, next: Next): Promise<void> => {
  await next()
  if (DESCRIBING_REFUSALS.has(c.res.status)) layerResponse(c, notFound(c))
}

/** Whether the caller passes the grant of the view a `/views/:viewId/records` read names. */
const callerReadsView = async (
  c: Context,
  app: App,
  table: Table,
  viewId: string
): Promise<boolean> => {
  const view = findViewByKey(table.views, viewId)
  if (view === undefined) return true // the route answers a missing view itself
  const { session, userRole, userGroups } = getTableContext(c)
  const accessRoles = await runDomainPromise(c, resolveAccessRolesFor(session, [table]))
  return viewReadAdmits(app, table, view, {
    role: userRole,
    groups: userGroups,
    accessRoles,
    anonymous: isGuestSession(session?.userId),
    unlockedReadPasswords: readPasswordsForViewRead(c, app),
  })
}

/**
 * Middleware mounted on `/api/tables/:tableId/*` after the table and caller are
 * resolved, ahead of every route and its validators.
 */
/** A live share's grant opens its one record's door, and nothing else (`record-share-grant.ts`). */
const shareGrantOpens = (c: Context, kind: GateKind): boolean =>
  kind !== 'create' && kind !== 'view' && holdsShareGrantOn(c, getTableContext(c).tableName)

export function gateUnreadableTable(app: App) {
  return async (c: Context, next: Next) => {
    const segments = segmentsBelowTable(c.req.path)
    const kind = gateKindFor(c.req.method, segments)
    if (kind === 'none' || shareGrantOpens(c, kind)) return next()
    const table = app.tables?.find((t) => t.name === getTableContext(c).tableName)
    if (table === undefined) return next()
    if (kind === 'view') {
      return (await callerReadsView(c, app, table, segments[1] ?? '')) ? next() : notFound(c)
    }
    if (await runDomainPromise(c, callerReadsTable(c, app, table))) return next()
    return kind === 'create' ? createWithoutRead(c, next) : notFound(c)
  }
}
