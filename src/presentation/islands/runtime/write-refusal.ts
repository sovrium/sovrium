/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { retryAfterSeconds } from './retry-after'
import { renderToast } from './toast'

/**
 * What a page says when a record write it sent was refused because the
 * reader's writes were too many (429): a toast naming the seconds to wait,
 * read from `Retry-After`, in the page's language — and nothing else changes.
 * The rows, the selection and the buttons stay as they were, so the reader
 * retries the same gesture once the wait is over.
 *
 * Every write a page sends from a script reads its answer through
 * {@link toastWriteRefusal}: the grid's bulk bar and row actions, a delete
 * button, a dialog's confirmed delete.
 */

/**
 * The English words. The page-language text comes from the server catalogue
 * (`rateLimit.retryIn`) through the host island's resolved strings.
 */
const RETRY_IN = 'Too many requests, retry in {seconds} s.'

/** The English words of any other failure (`form.operationFailed` in the catalogue). */
const FAILED = 'Operation failed'

/** The English words of a server too busy to take a write (`forms.busy` in the catalogue). */
const BUSY = 'This app is busy right now. Try again in {seconds} s.'

/**
 * The longest wait the engine itself asks for: `MAX_RETRY_AFTER_SECONDS` in
 * `infrastructure/server/request-admission-queue.ts`, mirrored here (an island
 * never imports server code). A longer `Retry-After` is shown as this one.
 */
const MAX_WAIT_S = 60

/**
 * `words` naming the wait a refusal asks for: its `Retry-After`, a number of
 * seconds or an HTTP date, in whole seconds, from one to {@link MAX_WAIT_S}.
 */
const withWait = (words: string, retryAfter: string | null | undefined): string =>
  words.replace('{seconds}', String(retryAfterSeconds(retryAfter, MAX_WAIT_S) || 1))

/** What a refusal for too many writes (`429`) says: too many requests, and the wait. */
export const retryInWords = (
  retryAfter: string | null | undefined,
  strings?: Readonly<Record<string, string>> | undefined
): string => withWait(strings?.['rateLimit.retryIn'] ?? RETRY_IN, retryAfter)

/**
 * What a write the server was too busy to take (`503`) says after "not saved":
 * the app is busy, and the wait. Never "too many requests": the load is the
 * server's, not the person's. `own` is the page's `forms.busy`, else English.
 */
export const busyWords = (retryAfter: string | null | undefined, own?: string): string =>
  withWait(own ?? BUSY, retryAfter)

/**
 * When `response` refused a write because the writes were too many, say so in
 * a toast and answer `true`; any other answer is left to the caller.
 */
export function toastWriteRefusal(
  response: Response,
  strings?: Readonly<Record<string, string>> | undefined
): boolean {
  if (response.status !== 429) return false
  renderToast(retryInWords(response.headers.get('retry-after'), strings), 'warning')
  return true
}

/**
 * Say, once, that a record write the page sent failed for any other reason —
 * a server error, a refusal, a lost connection. The write is never sent again:
 * the reader decides whether to repeat the gesture.
 */
export function toastWriteFailure(strings?: Readonly<Record<string, string>> | undefined): void {
  renderToast(strings?.['form.operationFailed'] ?? FAILED, 'error')
}

/** One entry of a refused write's `errors`: the field it names and the words for it. */
interface FieldErrorEntry {
  readonly field?: unknown
  readonly message?: unknown
}

/**
 * The per-field messages of a write the records API refused with `400` / `422`
 * — `{ errors: [{ field, message }] }` — keyed by field, or `undefined` when the
 * refusal names no field. Read only from a 4xx body: a 5xx body is never shown.
 */
export function readFieldErrors(body: unknown): Readonly<Record<string, string>> | undefined {
  const errors = (body as { readonly errors?: unknown } | null | undefined)?.errors
  if (!Array.isArray(errors)) return undefined
  const entries = (errors as readonly FieldErrorEntry[]).flatMap((entry) =>
    typeof entry?.field === 'string' && typeof entry.message === 'string'
      ? [[entry.field, entry.message] as const]
      : []
  )
  return entries.length === 0 ? undefined : Object.fromEntries(entries)
}
