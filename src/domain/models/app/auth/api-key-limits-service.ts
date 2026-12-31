/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What a request made with a limited API key asks for, judged from its method
 * and its address alone: a key limited to some automations
 * (`scope.automations`) changes nothing but by starting one of them, and a key
 * limited to some records (`scope.records`) reaches the routes that answer by
 * record and no other. The record a request names is judged apart, by reading
 * (`key-record-reach.ts`).
 *
 * The routes a records-limited key reaches are LISTED: a route added later is
 * closed to it until it is named here, because only a route that answers by
 * record can keep to its records.
 */

import { decodedPathSegment } from '@/domain/kernel/sanitize/path-segment'
import { isReadOnlyRequest } from './api-key-scope-service'
import type { ApiKeyScopeAnswer } from '@/domain/models/api/auth/api-keys'

/** What a limited key's request is held to. */
export type LimitedKeyRequest =
  /** It may go on: the route itself answers by record. */
  | { readonly kind: 'open' }
  | { readonly kind: 'refused' }
  /** It reads one table, whose rows the route keeps to the key's. */
  | { readonly kind: 'table'; readonly table: string }
  /** It reads or changes one record. `changes` when it writes the body's fields onto it. */
  | {
      readonly kind: 'record'
      readonly table: string
      readonly id: string
      readonly changes: boolean
    }
  /** It adds the record the body holds. */
  | { readonly kind: 'add'; readonly table: string }
  /** It downloads one stored file. */
  | { readonly kind: 'file'; readonly bucket: string; readonly key: string }

const OPEN: LimitedKeyRequest = { kind: 'open' }
const REFUSED: LimitedKeyRequest = { kind: 'refused' }

/** The reads of one table that answer by record: the table, its list, its figures, its export. */
const TABLE_READ = /^\/api\/tables\/([^/]+)(?:\/(?:records|aggregate|export|permissions))?\/*$/
const ONE_RECORD = /^\/api\/tables\/([^/]+)\/records\/([^/]+)((?:\/.*)?)$/
const RECORDS = /^\/api\/tables\/([^/]+)\/records\/*$/
const STORED_FILE = /^\/api\/buckets\/([^/]+)\/files\/(.+)$/

/** What is read beneath one record: its history, its approvals, its comments. */
const RECORD_READS: ReadonlySet<string> = new Set(['', '/history', '/approvals', '/comments'])

/** A segment an address was matched on, as the router reads it; an empty one names nothing. */
const segmentOf = (matched: Readonly<RegExpExecArray> | null, index: number): string | undefined =>
  decodedPathSegment(matched?.[index] ?? '') || undefined

const isSafe = (method: string): boolean => method === 'GET' || method === 'HEAD'

/** A request naming one record: read it, change it, delete it, and nothing beneath it. */
const oneRecordRequest = (method: string, one: Readonly<RegExpExecArray>): LimitedKeyRequest => {
  const table = segmentOf(one, 1)
  const id = segmentOf(one, 2)
  if (table === undefined || id === undefined) return REFUSED
  const beneath = (one[3] ?? '').replace(/\/+$/, '')
  if (isSafe(method)) {
    return RECORD_READS.has(beneath) ? { kind: 'record', table, id, changes: false } : REFUSED
  }
  return beneath === '' && ['PATCH', 'DELETE'].includes(method)
    ? { kind: 'record', table, id, changes: true }
    : REFUSED
}

/** A request adding a record to the table its address names. */
const addedRecordRequest = (path: string): LimitedKeyRequest => {
  const table = segmentOf(RECORDS.exec(path), 1)
  return table === undefined ? REFUSED : { kind: 'add', table }
}

/** A request downloading a stored file. */
const fileRequest = (path: string): LimitedKeyRequest => {
  const file = STORED_FILE.exec(path)
  const bucket = segmentOf(file, 1)
  const key = segmentOf(file, 2)
  return bucket === undefined || key === undefined ? REFUSED : { kind: 'file', bucket, key }
}

/** What a request reaches among the routes that answer by record. */
const recordsRequest = (method: string, path: string): LimitedKeyRequest => {
  const one = ONE_RECORD.exec(path)
  if (one !== null) return oneRecordRequest(method, one)
  if (method === 'POST') return addedRecordRequest(path)
  if (!isSafe(method)) return REFUSED
  if (path === '/api/search/records') return OPEN
  const read = segmentOf(TABLE_READ.exec(path), 1)
  return read === undefined ? fileRequest(path) : { kind: 'table', table: read }
}

/** What a request made with a key of `scope` is held to by its limits. */
export const limitedKeyRequest = (
  scope: Pick<ApiKeyScopeAnswer, 'records' | 'automations'>,
  request: {
    readonly method: string
    readonly path: string
    /** The automation it starts (`requestedAutomation`), when it starts one. */
    readonly starts: string | undefined
  }
): LimitedKeyRequest => {
  const { records, automations } = scope
  const method = request.method.toUpperCase()
  if (automations !== undefined) {
    if (request.starts !== undefined) {
      return automations.includes(request.starts) ? OPEN : REFUSED
    }
    if (!isReadOnlyRequest(method, request.path)) return REFUSED
  }
  if (records === undefined || request.starts !== undefined) return OPEN
  return recordsRequest(method, request.path)
}

/** Whether a scope narrows what its key reaches beyond its access and its surfaces. */
export const hasReachLimits = (
  scope: Pick<ApiKeyScopeAnswer, 'records' | 'automations'> | undefined
): boolean => scope?.records !== undefined || scope?.automations !== undefined
