/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one grant a live share gives a request: this record, this operation.
 *
 * The share gate (`record-share-gate.ts`) computes it, from the share and its
 * sharers' rights at this request, and leaves it on the request only for the
 * door it opens. The request keeps its own identity, role and groups: each door
 * that a share may open asks this grant ONE question (does it cover this record
 * and this operation?) in place of the table rule and row rule it would ask of
 * the caller's role. Field rules, masks and every other check stay hers.
 */

import type { ShareOperation } from '@/domain/models/app/tables/record-share-service'
import type { Context } from 'hono'

/** What a share opens on this request. */
export interface RequestShareGrant {
  readonly tableName: string
  readonly recordId: string
  readonly operation: ShareOperation
}

const grants = new WeakMap<Request, RequestShareGrant>()

/** Leave the grant on this request, for the door the gate opens. */
export const grantShare = (c: Context, grant: RequestShareGrant): void => {
  grants.set(c.req.raw, grant)
}

/** Whether this request holds a share's grant of `operation` on the record. */
export const shareGrants = (
  c: Context,
  target: { readonly tableName: string; readonly recordId: string },
  operation: ShareOperation
): boolean => {
  const grant = grants.get(c.req.raw)
  return (
    grant !== undefined &&
    grant.operation === operation &&
    grant.tableName === target.tableName &&
    grant.recordId === String(target.recordId)
  )
}

/**
 * The records list's share of the answer: the live shared records of the
 * table, each with the fields its share keeps. The list answers them in its
 * one result set, under the request's own filter, search, sort and paging,
 * and `admitted` records which of them the list's query let in.
 */
export interface RequestSharedList {
  readonly tableName: string
  readonly keeps: ReadonlyMap<string, ReadonlySet<string>>
  /** The kept fields no person along each share's chain reads masked: what a search may match. */
  readonly searchable?: ReadonlyMap<string, ReadonlySet<string>>
}

const lists = new WeakMap<Request, RequestSharedList>()
const admittedLists = new WeakMap<Request, readonly string[]>()

/** Offer the records list of this request the caller's live shared records. */
export const offerSharedList = (c: Context, list: RequestSharedList): void => {
  lists.set(c.req.raw, list)
}

/** The shared records offered to this request's list of `tableName`, if any. */
export const sharedListOf = (c: Context, tableName: string): RequestSharedList | undefined => {
  const list = lists.get(c.req.raw)
  return list?.tableName === tableName ? list : undefined
}

/** Record the shared records the list's query admits, for the program and the narrowing. */
export const admitSharedIds = (c: Context, ids: readonly string[]): void => {
  admittedLists.set(c.req.raw, ids)
}

/** The shared records this request's list admits; none when no share was offered. */
export const admittedSharedIds = (c: Context): readonly string[] =>
  admittedLists.get(c.req.raw) ?? []

/**
 * Whether this request holds a share's grant on a record of the table, or a
 * shared list of it. The gate took the record from this request's own path,
 * or offered the list to this list request, so the table read gate may let it
 * through to the one door that grant was left for.
 */
export const holdsShareGrantOn = (c: Context, tableName: string): boolean =>
  grants.get(c.req.raw)?.tableName === tableName || sharedListOf(c, tableName) !== undefined
