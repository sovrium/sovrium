/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { MUTATION_ID_HEADER, announceWrite, randomToken, sendMutationId } from './write-sent'

/**
 * Every island module sending a write outside the write entry point reaches
 * `write-sent.ts` through here, so the two share one chunk rather than two.
 */
export { MUTATION_ID_HEADER, announceWrite, randomToken, sendMutationId } from './write-sent'

/** What a press's success does besides its toast: the page drawn again (when set). */
export interface PressFollowUp {
  readonly reload?: boolean | undefined
}

/**
 * Press the automation `name` with `body` — a button, a row action, a menu
 * item, a dialog confirm, a record drawer's action or an automation form, all
 * posting to `/api/automations/:name/form-action` — and hand the answer's
 * receipt (what its run wrote) to the page's write entry point, so every
 * element it concerns is refreshed in place, whoever pressed. Not when the
 * page is about to be drawn again anyway (`reload`, on an answer other than a
 * run still going). Rejects as `fetch` does when no answer came.
 *
 * The press is sent with a JSON body, a fresh `Idempotency-Key`, so a
 * duplicate of THIS press is answered from the first one instead of starting
 * the run again (`api/runtime/idempotency.ts`), and a fresh mutation id, the
 * page's own from the moment it is sent, so the run's own change events are
 * known as the page's. A new press is a new key and a new id, each drawn on
 * its own.
 */
export async function sendPress(
  name: string,
  body: string,
  after: PressFollowUp = {}
): Promise<Response> {
  const headers = {
    'Content-Type': 'application/json',
    'Idempotency-Key': randomToken(),
    [MUTATION_ID_HEADER]: sendMutationId(),
  }
  const response = await fetch(`/api/automations/${encodeURIComponent(name)}/form-action`, {
    method: 'POST',
    headers,
    body,
  })
  const redrawn = after.reload && response.status !== 202
  announceWrite(headers, response.ok && !redrawn && response)
  return response
}
