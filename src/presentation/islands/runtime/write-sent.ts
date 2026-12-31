/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { dispatch } from './event-bus'

/**
 * The writes a page sends outside its write entry point (`apply-write.ts`): a
 * page action, an automation press. Small on purpose: the client runtime and
 * every island pressing an automation carry it, and neither loads the write
 * runtime to name a write or hand its answer over.
 */

/** The request header a page names its write with (`apply-write-words.ts`). */
export const MUTATION_ID_HEADER = 'X-Sovrium-Mutation-Id'

/**
 * A fresh token from the page's random source: 128 bits, as four numbers
 * joined by `-` (a mutation id, an idempotency key). `getRandomValues` rather
 * than `randomUUID`: the latter exists only in a secure context, and a
 * self-hosted app may be reached over plain HTTP.
 */
export const randomToken = (): string => crypto.getRandomValues(new Uint32Array(4)).join('-')

/**
 * The id of a write about to be sent: fresh, and the page's own from this
 * moment, as `beginWrite` names its writes, so its echo arriving before its
 * answer is never read as someone else's write, and a run still going after
 * its answer is listened to from when it was sent.
 *
 * Recorded in the registry `page-write-state.ts` holds on the page's global
 * object, under the same key, spelled here too: the client runtime and the
 * islands are two bundles, and importing that module here would add a chunk
 * to every island that presses an automation.
 */
export function sendMutationId(): string {
  const mutationId = randomToken()
  const scope = globalThis as typeof globalThis & Record<symbol, Map<string, number> | undefined>
  ;(scope[Symbol.for('sovrium-own-writes')] ??= new Map()).set(mutationId, Date.now())
  return mutationId
}

/**
 * Hand the answer of a write sent with `sent` to the page's write entry point
 * (through its `sovrium:crud-success` alias), with the receipt it carried
 * (`X-Sovrium-Wrote`): every element it concerns is read again, and a run
 * still going is listened to from when the write was sent. Nothing when there
 * is no answer to apply (`false`: a refused write, or a page about to be drawn
 * again anyway).
 *
 * An accepted write whose answer carries no receipt is handed over all the
 * same, as `{}`: a receipt that names nothing, which the entry point applies
 * as a write naming no table (`applyAnnouncedWrite`).
 */
export function announceWrite(
  sent: Readonly<Record<string, string>>,
  answer: Response | false
): void {
  const mutationId = sent[MUTATION_ID_HEADER]
  const receipt = answer && (answer.headers.get('X-Sovrium-Wrote') || '{}')
  if (!mutationId || !receipt) return
  // `close: false`: what the press asked of an overlay is its own outcome's, not this refresh's.
  dispatch('sovrium:crud-success', {
    mutationId,
    receipt,
    close: false,
  })
}
