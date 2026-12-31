/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { pageWords, refusalWord, type WriteAnswer } from './apply-write-words'
import { setFieldRefusal } from './planned-query'
import { renderToast } from './toast'
import { busyWords, retryInWords } from './write-refusal'
import type { WriteIntent } from './apply-write'

/** Why a write was refused, said where the person acted (`apply-write.ts`, on a refusal). */

/**
 * Whether the caller says this refusal itself: always when quiet, a refused
 * value when inline. Too many writes is how long to wait, whoever else would
 * speak, unless the answer says what there were too many of (`reason`) to a
 * quiet caller.
 */
const saidByCaller = (
  { quiet, inline }: WriteIntent,
  status: number | undefined,
  reason: unknown
): boolean | undefined =>
  status === 429 ? quiet && reason !== undefined : quiet || (status === 400 && inline)

/** Say why a write was refused: at the field the person typed in, else in an alert. */
export function reportRefusal(
  intent: WriteIntent,
  answer: WriteAnswer,
  ids: readonly string[]
): void {
  const body = (answer.body ?? {}) as {
    readonly message?: unknown
    readonly field?: unknown
    readonly reason?: unknown
  }
  const message = typeof body.message === 'string' ? body.message : undefined
  const { field } = intent
  if (answer.status === 400 && field !== undefined && body.field === field) {
    ids.forEach((id) => setFieldRefusal(intent.table, id, field, message))
    return
  }
  if (saidByCaller(intent, answer.status, body.reason)) return
  if (answer.status === 429) {
    renderToast(retryInWords(answer.retryAfter, intent.strings), 'warning')
    return
  }
  const words = refusalWord(answer.status, message)
  // A server too busy to take it (`503`): not saved, the app is busy, and how long to
  // wait. It is never sent again by itself: the person sends it again, or not.
  renderToast(
    answer.status === 503 && answer.retryAfter
      ? `${words} ${busyWords(answer.retryAfter, pageWords()['forms.busy'])}`
      : words,
    'error'
  )
}
