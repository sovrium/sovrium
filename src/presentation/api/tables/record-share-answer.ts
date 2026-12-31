/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The answers a share gives, built under the RECIPIENT's own role and cut to
 * what every person along the chain may read (`record-share-grant-service.ts`):
 * one shared record, and the shared records of the records list, which holds
 * them beside her own in one result set.
 * The share gate (`record-share-gate.ts`) decides when each one answers.
 */

import {
  ownHeldOnRecord,
  sharedRecordAccesses,
  type ShareAccess,
} from '@/application/use-cases/tables/record-share-access'
import { isOrganizationReference } from '@/domain/models/app/auth/organizations-service'
import { hasOperationPermission } from '@/domain/models/app/auth/permission-evaluator-service'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import { permitsBucketFileRead } from '@/domain/models/app/buckets/bucket-file-access-validation'
import {
  BUCKET_BOUND_FIELD_TYPES,
  resolveFieldBucket,
} from '@/domain/models/app/buckets/field-bucket'
import { readerStateKeysOf } from '@/domain/models/app/tables/read-state-service'
import {
  narrowSharedAnswer,
  sharedFieldNames,
  sharedPresenceNames,
  sharedSearchableNames,
  strictestMasking,
  type SharedAnswerGrant,
} from '@/domain/models/app/tables/record-share-grant-service'
import { runDomainPromise } from '@/infrastructure/logging/request-effect'
import { getTableContext } from '@/presentation/api/runtime/context-helpers'
import { replaceResponse } from '@/presentation/api/runtime/replace-response'
import { admittedSharedIds, offerSharedList, type RequestSharedList } from './record-share-grant'
import type { App, Table } from '@/domain/models/app'
import type { ShareFieldReader } from '@/domain/models/app/tables/record-share-service'
import type { Context, Next } from 'hono'

/** The signed-in caller as a field rule judges her: her own role and groups. */
export const recipientOf = (c: Context, app: App): ShareFieldReader => {
  const { userRole, userGroups } = getTableContext(c)
  return { role: userRole, groups: userGroups, adminEquivalent: isAdminEquivalent(userRole, app) }
}

/** What a share's answer is cut to, for the recipient and everyone above her. */
export const answerGrantOf = (app: App, table: Table, people: readonly ShareFieldReader[]) => {
  const [recipient] = people
  const readsTable = (tableName: string): boolean =>
    recipient !== undefined &&
    hasOperationPermission(
      'read',
      app.tables?.find((candidate) => candidate.name === tableName),
      { role: recipient.role, groups: recipient.groups },
      app
    )
  const readsFiles = (fieldName: string): boolean => {
    const field = table.fields.find((candidate) => candidate.name === fieldName)
    if (field === undefined || !BUCKET_BOUND_FIELD_TYPES.has(field.type)) return true
    // A file field on the built-in bucket, or on one the app does not declare, stays out.
    const name = resolveFieldBucket(app, table.name, fieldName)
    const bucket = app.buckets?.find((candidate) => candidate.name === name)
    return (
      recipient !== undefined &&
      bucket !== undefined &&
      permitsBucketFileRead(
        bucket,
        { role: recipient.role, held: recipient.groups.filter(isOrganizationReference) },
        { app, keyIsPublic: false }
      )
    )
  }
  const grant: SharedAnswerGrant = {
    kept: sharedFieldNames({ app, table, people, readsTable, readsFiles }),
    presence: sharedPresenceNames(app, table, people),
    mask: (fields) => strictestMasking(app, table.name, people, fields),
  }
  return grant
}

/**
 * What a shared record's answer shows: its share's kept fields and, on a table
 * tracking reading, the reader's own read state, which is hers and no field of
 * the record. Only the answer is widened: a search or filter keeps to the share.
 */
export const answerShownOf = (
  app: App,
  table: Table,
  people: readonly ShareFieldReader[]
): SharedAnswerGrant => {
  const grant = answerGrantOf(app, table, people)
  const own = readerStateKeysOf(table)
  return own.length === 0 ? grant : { ...grant, kept: new Set([...grant.kept, ...own]) }
}

/** The recipient, then each sharer up the chain her access passes through. */
export const peopleOf = (
  c: Context,
  app: App,
  access: ShareAccess
): readonly ShareFieldReader[] => [recipientOf(c, app), ...access.sharer.chain]

/** Cut the JSON answer the door gave to what the share shows. */
export const narrowAnswer = async (c: Context, grant: SharedAnswerGrant): Promise<void> => {
  const answered = c.res
  if (answered.status !== 200) return
  if (!(answered.headers.get('content-type') ?? '').includes('application/json')) return
  const body: unknown = await answered.clone().json()
  if (typeof body !== 'object' || body === null || Array.isArray(body)) return
  const headers = new Headers(answered.headers)
  headers.delete('content-length')
  headers.delete('etag')
  headers.set('cache-control', 'no-store')
  replaceResponse(
    c,
    new Response(
      JSON.stringify(narrowSharedAnswer(body as Readonly<Record<string, unknown>>, grant)),
      { status: answered.status, headers }
    )
  )
}

/** The live shares of the caller on the table, each with its access. */
const accessesOf = (c: Context, app: App, table: Table) => {
  const { session, userGroups } = getTableContext(c)
  return runDomainPromise(
    c,
    sharedRecordAccesses(app, table, { userId: session.userId, groups: userGroups })
  )
}

type ListAnswer = {
  readonly records: readonly Readonly<Record<string, unknown>>[]
}

const isListAnswer = (body: unknown): body is ListAnswer =>
  typeof body === 'object' &&
  body !== null &&
  Array.isArray((body as { readonly records?: unknown }).records)

/** One listed record as she reads it: whole when her own rights read it, else cut to its share. */
const listedAs = async (
  c: Context,
  app: App,
  door: { readonly table: Table; readonly shared: ReadonlyMap<string, ShareAccess> },
  record: Readonly<Record<string, unknown>>
): Promise<Readonly<Record<string, unknown>>> => {
  const id = String(record['id'])
  const access = door.shared.get(id)
  if (access === undefined) return record
  const { session } = getTableContext(c)
  const own = await runDomainPromise(c, ownHeldOnRecord(app, door.table, session.userId, id))
  if (own.has('read')) return record
  return narrowSharedAnswer(record, answerShownOf(app, door.table, peopleOf(c, app, access)))
}

/** The list's offer: each shared record's kept fields, and those a search may match. */
const sharedListFor = (
  c: Context,
  app: App,
  table: Table,
  accesses: readonly ShareAccess[]
): RequestSharedList => {
  const kept = accesses.map((access) => {
    const people = peopleOf(c, app, access)
    const fields = answerGrantOf(app, table, people).kept
    const id = String(access.share.recordId)
    return { id, fields, searchable: sharedSearchableNames(app, table.name, people, fields) }
  })
  return {
    tableName: table.name,
    keeps: new Map(kept.map(({ id, fields }) => [id, fields])),
    searchable: new Map(kept.map(({ id, searchable }) => [id, searchable])),
  }
}

/**
 * The records list of a recipient: ONE result set, her own records and her
 * live shared records under the request's own filter, search, sort and paging,
 * with one total (`record-share-list.ts`). The list door answers it; each
 * shared record her own rights do not read is then cut to what its share keeps.
 */
export const answerListWithShares = async (c: Context, app: App, table: Table, next: Next) => {
  const accesses = await accessesOf(c, app, table)
  if (accesses.length === 0) return next()
  const byId = new Map(accesses.map((access) => [String(access.share.recordId), access]))
  offerSharedList(c, sharedListFor(c, app, table, accesses))
  await next()
  const admitted = new Set(admittedSharedIds(c))
  const answered = c.res
  if (admitted.size === 0 || answered.status !== 200) return undefined
  const body: unknown = await answered.clone().json()
  if (!isListAnswer(body)) return undefined
  const shared = new Map([...byId].filter(([id]) => admitted.has(id)))
  const records = await Promise.all(
    body.records.map((record) => listedAs(c, app, { table, shared }, record))
  )
  const headers = new Headers(answered.headers)
  headers.delete('content-length')
  headers.delete('etag')
  headers.set('cache-control', 'no-store')
  replaceResponse(c, new Response(JSON.stringify({ ...body, records }), { status: 200, headers }))
  return undefined
}
