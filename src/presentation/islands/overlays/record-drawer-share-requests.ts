/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The share routes of one record, as the Share dialog calls them, and what
 * each answer means to it. Every not-found answer is the same: the record, or
 * the caller's right to list its shares, is gone. Loaded with the dialog only.
 */

import { readAddress } from '../runtime/island-read'

/** One share of the record, as its list answers it. */
export interface ListedShare {
  readonly id: string
  readonly recipient:
    | { readonly kind: 'user'; readonly email: string; readonly name: string }
    | { readonly kind: 'group'; readonly name: string }
  readonly level: string
  readonly expiresAt: string | null
  /** Whether the caller may change this share's level. */
  readonly canChange?: boolean
}

/** The record's shares, and whether the caller may share it further. */
export interface ShareList {
  readonly shares: readonly ListedShare[]
  readonly canShare: boolean
  /** The highest level the caller may give on the record now. */
  readonly maxLevel?: string
}

/** Who a share names: an address, or a declared group. */
export type Recipient = { readonly email: string } | { readonly group: string }

/** The refusals drawn under the form's fields, and under the form itself. */
export type Refusals = Partial<Record<'recipient' | 'level' | 'until' | 'form', string>>

/** A route's answer, as the dialog acts on it. */
export type ShareAnswer =
  | { readonly kind: 'done'; readonly name?: string | undefined }
  | { readonly kind: 'lost' }
  | { readonly kind: 'refused'; readonly code: string }
  | { readonly kind: 'failed' }

const sharesPath = (table: string, recordId: string): string =>
  `/api/tables/${encodeURIComponent(table)}/records/${encodeURIComponent(recordId)}/shares`

/** The record's list of shares; `undefined` when the caller may no longer list them. */
export async function readShares(table: string, recordId: string): Promise<ShareList | undefined> {
  // Read after the reader's own change, with no reader to leave before it answers.
  const res = await readAddress(sharesPath(table, recordId), { signal: undefined })
  if (!res.ok) return undefined
  return (await res.json()) as ShareList
}

/** The refusal code a 4xx answer carries, `tooMany` past the hourly ceiling. */
async function refusalOf(res: Response): Promise<ShareAnswer> {
  if (res.status === 404) return { kind: 'lost' }
  if (res.status === 429) return { kind: 'refused', code: 'tooMany' }
  const body = (await res.json().catch(() => ({}))) as { readonly error?: unknown }
  return typeof body.error === 'string' ? { kind: 'refused', code: body.error } : { kind: 'failed' }
}

/** Share the record, or change the level and end of a share its recipient holds. */
export async function postShare(
  target: { readonly table: string; readonly recordId: string },
  request: Recipient & {
    readonly level: string
    readonly expiresAt?: string | null | undefined
    readonly page?: string
  }
): Promise<ShareAnswer> {
  const { expiresAt, ...rest } = request
  const res = await fetch(sharesPath(target.table, target.recordId), {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(typeof expiresAt === 'string' ? { ...rest, expiresAt } : rest),
  })
  if (!res.ok) return refusalOf(res)
  const made = (await res.json()) as { readonly share?: ListedShare }
  return { kind: 'done', name: made.share?.recipient.name }
}

/** Remove one share of the record. */
export async function removeShare(
  target: { readonly table: string; readonly recordId: string },
  shareId: string
): Promise<ShareAnswer> {
  const path = `${sharesPath(target.table, target.recordId)}/${encodeURIComponent(shareId)}`
  const res = await fetch(path, { method: 'DELETE', credentials: 'include' })
  return res.ok ? { kind: 'done' } : refusalOf(res)
}

/** The end of the day a date input names, as the instant the routes take. */
export const endOfDay = (date: string): string | undefined =>
  date === '' ? undefined : `${date}T23:59:59.000Z`

/** Who a listed share names, as a recipient a change can send again. */
export const recipientOf = (share: ListedShare): Recipient =>
  share.recipient.kind === 'user'
    ? { email: share.recipient.email }
    : { group: share.recipient.name }
