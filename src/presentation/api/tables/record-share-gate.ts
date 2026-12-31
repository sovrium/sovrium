/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The record doors a share opens, and only those: the record's read and
 * update (the JSON verb and the edit form), the table's records list, and the
 * record's comment thread (not its mention picker).
 *
 * The request keeps the RECIPIENT's identity, role and groups everywhere. A
 * person whose own rights already hold the operation on the record goes
 * through the ordinary door untouched: a share only adds. Otherwise a live
 * share gives ONE narrow grant, computed here at every request from the share
 * and its sharers' rights up the chain (each link capping the next): this
 * record, this operation, the fields every person along the chain may read or
 * write, and the strictest mask among them. The sharers' rights only compute
 * it: nothing of theirs is put on the request.
 *
 * - A read runs through the record's own door with the grant, under the
 *   recipient's own role, and its answer is cut to the kept fields
 *   (`record-share-grant-service.ts`), so it is the answer a person whose own
 *   role reads just those fields receives.
 * - An update is judged here: a field anyone along the chain may not write, or
 *   a change that leaves any sharer's row rule (before or after), answers as a
 *   missing record. The door then runs with the grant (`record-share-grant.ts`)
 *   and its answer is cut to the kept fields.
 * - A comment door runs with the grant; every moderation decision reads the
 *   recipient's own role.
 *
 * Every other door never looks at a share, and a share that gives nothing now
 * leaves the request as it came, answered as a person with no share is.
 */

import { Effect } from 'effect'
import {
  ownHeldOnRecord,
  shareAccessFor,
  type ShareAccess,
} from '@/application/use-cases/tables/record-share-access'
import { changeStaysInside } from '@/application/use-cases/tables/record-share-change'
import { updateRecordRequestSchema } from '@/domain/models/api/tables/records'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'
import { sourceTableOf } from '@/domain/models/app/tables/record-share-grant-service'
import { declaresShare } from '@/domain/models/app/tables/record-share-rule-service'
import {
  forbiddenWritesOfAny,
  type ShareOperation,
} from '@/domain/models/app/tables/record-share-service'
import { findTableByIdOrName } from '@/domain/models/app/tables/table-lookup-service'
import { runDomainPromise } from '@/infrastructure/logging/request-effect'
import { notFound } from '@/presentation/api/runtime/auth-helpers'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { decodeJsonBody, readFormBody } from '@/presentation/api/runtime/request-body'
import {
  answerGrantOf,
  answerListWithShares,
  answerShownOf,
  narrowAnswer,
  peopleOf,
} from './record-share-answer'
import { grantShare } from './record-share-grant'
import type { App, Table } from '@/domain/models/app'
import type { Context, Next } from 'hono'

/** What a request asks of a shared record, read off its path and method. */
export type ShareNeed =
  | { readonly kind: 'list' }
  | {
      readonly kind: 'record'
      readonly recordId: string
      readonly operation: ShareOperation
      readonly form?: true
      /** A mark of the reader's own read state: its answer carries no field to narrow. */
      readonly mark?: true
    }

const RECORD_PATH = /^\/api\/tables\/[^/]+\/records\/([^/]+)$/
const FORM_UPDATE_PATH = /^\/api\/tables\/[^/]+\/records\/([^/]+)\/update$/
const COMMENTS_PATH =
  /^\/api\/tables\/[^/]+\/records\/([^/]+)\/comments(?:\/([^/]+)(\/attachments\/[^/]+)?)?$/
const LIST_PATH = /^\/api\/tables\/[^/]+\/records$/
const READ_MARK_PATH = /^\/api\/tables\/[^/]+\/records\/([^/]+)\/read$/

/**
 * Marking one record read (`POST`) or unread (`DELETE`): a read of the record,
 * so a share at `view` and up opens it. No other method, and no other shape of
 * the path, needs a share.
 */
export const readMarkNeedOf = (method: string, path: string): ShareNeed | undefined => {
  const recordId = READ_MARK_PATH.exec(path)?.[1]
  if (recordId === undefined || (method !== 'POST' && method !== 'DELETE')) return undefined
  return { kind: 'record', recordId, operation: 'read', mark: true }
}

/**
 * The comment doors a share opens: the thread, one comment, a comment's file
 * (read only, where the comment opens), and the read mark; never the mention picker.
 */
export const commentNeedOf = (method: string, path: string): ShareNeed | undefined => {
  const matched = COMMENTS_PATH.exec(path)
  if (matched === null) return undefined
  const [, recordId = '', sub, file] = matched
  if (file !== undefined && method !== 'GET') return undefined
  if (sub === 'mentionable') return undefined
  if (sub === 'read' && method !== 'POST') return undefined
  return { kind: 'record', recordId, operation: 'comment' }
}

/** The share operation a request on one record needs, or `undefined`. */
const recordNeedOf = (c: Context, path: string): ShareNeed | undefined => {
  const comment = commentNeedOf(c.req.method, path)
  if (comment !== undefined) return comment
  const form = FORM_UPDATE_PATH.exec(path)?.[1]
  if (form !== undefined && c.req.method === 'POST') {
    return { kind: 'record', recordId: form, operation: 'update', form: true }
  }
  const record = RECORD_PATH.exec(path)?.[1]
  if (record === undefined) return undefined
  if (c.req.method === 'PATCH') return { kind: 'record', recordId: record, operation: 'update' }
  const reads = c.req.method === 'GET' && c.req.query('includeDeleted') !== 'true'
  return reads ? { kind: 'record', recordId: record, operation: 'read' } : undefined
}

/** The share operation a request needs, or `undefined` for a door a share never opens. */
const needOf = (c: Context): ShareNeed | undefined => {
  const { method, path } = c.req
  const lists = method === 'GET' && LIST_PATH.test(path) && c.req.query('deleted') !== 'true'
  return lists ? { kind: 'list' } : (readMarkNeedOf(method, path) ?? recordNeedOf(c, path))
}

/** The fields a change names: a PATCH's `fields`, or an edit form's posted values. */
const changedFields = async (
  c: Context,
  form: boolean
): Promise<Readonly<Record<string, unknown>>> => {
  if (form) {
    // effect-swallow: a body that cannot be read names no field; the door answers it.
    const posted = await runDomainPromise(
      c,
      Effect.orElseSucceed(readFormBody(c), () => ({}))
    )
    return Object.fromEntries(Object.entries(posted).filter(([name]) => !name.startsWith('_')))
  }
  const { decoded } = await decodeJsonBody(c, updateRecordRequestSchema)
  const fields = decoded.success
    ? (decoded.data as { readonly fields?: unknown }).fields
    : undefined
  return typeof fields === 'object' && fields !== null
    ? (fields as Readonly<Record<string, unknown>>)
    : {}
}

/** Whether a change through a share may run: every field writable along the chain, every rule kept. */
const changeAdmitted = async (
  c: Context,
  app: App,
  door: { readonly table: Table; readonly access: ShareAccess; readonly form: boolean }
) => {
  const { table, access, form } = door
  const change = await changedFields(c, form)
  const people = peopleOf(c, app, access)
  const refused = forbiddenWritesOfAny(app, table.name, people, change)
  if (refused.length > 0) return false
  // A link, or a value drawn through one, to a table she may not read on her own is never set.
  const { kept } = answerGrantOf(app, table, people)
  const drawn = table.fields.filter((field) => sourceTableOf(table, field) !== undefined)
  if (drawn.some((field) => field.name in change && !kept.has(field.name))) return false
  return runDomainPromise(
    c,
    changeStaysInside(app, table, {
      recordId: access.share.recordId,
      holders: access.sharer.updateHolders,
      change,
    })
  )
}

/** The live share access a request needs, or `undefined` when her own rights hold it or none gives it. */
const shareAccessNeeded = async (
  c: Context,
  app: App,
  door: { readonly table: Table; readonly recordId: string; readonly operation: ShareOperation }
) => {
  const { table, recordId, operation } = door
  const { session, userGroups } = getTableContext(c)
  const own = await runDomainPromise(c, ownHeldOnRecord(app, table, session.userId, recordId))
  if (own.has(operation)) return undefined
  const holder = { userId: session.userId, groups: userGroups }
  const access = await runDomainPromise(c, shareAccessFor(app, table, recordId, holder))
  return access !== undefined && access.operations.has(operation) ? access : undefined
}

/** Let one record door through under its share's grant, or leave the request as it came. */
const openRecordDoor = async (
  c: Context,
  app: App,
  door: {
    readonly table: Table
    readonly need: Extract<ShareNeed, { readonly kind: 'record' }>
    readonly next: Next
  }
): Promise<Response | undefined> => {
  const { table, need, next } = door
  const { recordId, operation } = need
  const access = await shareAccessNeeded(c, app, { table, recordId, operation })
  if (access === undefined) {
    await next()
    return undefined
  }
  if (operation === 'update') {
    const admitted = await changeAdmitted(c, app, { table, access, form: need.form === true })
    if (!admitted) return notFound(c)
  }
  grantShare(c, { tableName: table.name, recordId, operation })
  await next()
  // The read and the update answer through their own door, cut to what the share keeps;
  // a mark answers only the reader's own state, which no share narrows.
  if (operation !== 'comment' && need.mark !== true)
    await narrowAnswer(c, answerShownOf(app, table, peopleOf(c, app, access)))
  return undefined
}

/** The door a signed-in caller asks of a sharing table, or `undefined` when no share can open it. */
const sharedDoorOf = (c: Context, table: Table | undefined): ShareNeed | undefined => {
  if (table === undefined || !declaresShare(table)) return undefined
  return isGuestSession(getTableContext(c).session?.userId) ? undefined : needOf(c)
}

/**
 * The middleware every `/api/tables/:tableId/*` route runs behind, before the
 * table read gate: it opens the doors a live share gives, and only those.
 */
export const admitShareRecipients =
  (app: App) =>
  async (c: Context, next: Next): Promise<Response | undefined> => {
    const table = findTableByIdOrName(app.tables, c.req.param('tableId') ?? '')
    const need = sharedDoorOf(c, table)
    if (need === undefined || table === undefined) {
      await next()
      return undefined
    }
    if (need.kind === 'record') return openRecordDoor(c, app, { table, need, next })
    await answerListWithShares(c, app, table, next)
    return undefined
  }
