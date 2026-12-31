/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { WriteIntent } from './apply-write'
import type { WriteAnswer } from './apply-write-words'

/**
 * Send one write through the page's write entry point (`apply-write.ts`), for
 * the elements whose write is a single request: a record form's save and
 * delete, a record picker's « create ».
 *
 * The runtime is loaded here, as the write starts (it stays lazy, so a page
 * that never writes never pays for it): the write is named, the page changed
 * at once, the request sent with the write's headers, and its answer applied
 * or put back. The answer comes back with its body read, for the caller's own
 * words.
 */

/** What a write sent through the entry point came back with. */
export interface WrittenThrough {
  /** The server saved it (or its own change event proved it). */
  readonly ok: boolean
  readonly answer: WriteAnswer
}

/** Send `send` as the write `intent` describes, and settle it on its answer. */
export async function writeThrough(
  intent: WriteIntent,
  send: (headers: Readonly<Record<string, string>>) => Promise<Response>
): Promise<WrittenThrough> {
  const { beginWrite, answerOf } = await import('./apply-write')
  const write = beginWrite(intent)
  const response = await send(write.headers).catch(() => undefined)
  const answer = await answerOf(response)
  return { ok: await write.settle(answer), answer }
}

/** The error a refused write is thrown as, carrying the server's words and the field it names. */
export function refusalOf(answer: WriteAnswer, fallback: string): Error {
  const body = (answer.body ?? {}) as {
    readonly message?: unknown
    readonly code?: unknown
    readonly field?: unknown
  }
  return Object.assign(new Error(typeof body.message === 'string' ? body.message : fallback), {
    code: body.code,
    field: body.field,
    status: answer.status,
  })
}

/** Delete one record through the entry point: it leaves every list at once, with its Undo. */
export const deleteThrough = (
  table: string,
  id: string,
  extra: Partial<Pick<WriteIntent, 'quiet' | 'strings'>> = {}
): Promise<WrittenThrough> =>
  writeThrough({ table, kind: 'delete', ids: [id], ...extra }, (headers) =>
    fetch(`/api/tables/${encodeURIComponent(table)}/records/${encodeURIComponent(id)}`, {
      method: 'DELETE',
      credentials: 'include',
      headers,
    })
  )
