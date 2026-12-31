/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eventData, stringField } from './browser-cdp'
import { hideSecretsIn } from './browser-secret-text'
import type { PageState, Paused } from './browser-page-state'

/**
 * Which secrets go with a navigation an input of the engine caused (ADR-043):
 * a value follows a page only when the request that opens it carried it, in
 * its address or its body. A link followed from the page a secret was typed on
 * carries nothing; a search sent by `GET` or a form sent by `POST` carries the
 * values it holds, and the page it opens keeps hiding them.
 */

/** What the navigation the current gesture requested carries to the next document. */
export interface PendingCarry {
  readonly secrets: readonly string[]
  readonly from: string | undefined
  /** The first request of that navigation was read: what it carries is settled. */
  readonly settled: boolean
}

/** The navigations Chrome names as following a link or sending a form. */
const GESTURE_NAVIGATIONS: ReadonlySet<string> = new Set([
  'anchorClick',
  'formSubmissionGet',
  'formSubmissionPost',
])

/**
 * Chrome names why the top frame asks for a new document. Following a link
 * or sending a form while an input of the engine plays is that gesture's
 * navigation: the secrets typed on this page may go with it, as far as its
 * request carries them. A script's own navigation (`scriptInitiated`), a
 * refresh or a reload carries nothing, except the reload by which a page is
 * asked for through the guard: it opens the page the gesture led to.
 */
export const followGestureNavigations = (state: PageState): void => {
  state.view.addEventListener('Page.frameRequestedNavigation', (event: Event) => {
    const data = eventData(event)
    if (stringField(data, 'frameId') !== state.mainFrameId) return
    state.navigationRequestedAt = Date.now()
    const reason = stringField(data, 'reason') ?? ''
    if (reason === 'reload' && !state.guarded && state.carriedSecrets.length > 0) {
      state.pendingCarry = {
        secrets: state.carriedSecrets,
        from: state.carriedFrom,
        settled: false,
      }
      return
    }
    state.pendingCarry =
      state.inputInFlight && GESTURE_NAVIGATIONS.has(reason) && state.typedSecrets.length > 0
        ? { secrets: state.typedSecrets, from: state.secretsOrigin, settled: false }
        : undefined
  })
}

/**
 * Keep, of what the gesture's navigation would carry, the secrets its first
 * request holds in its address or body. A body Chrome did not hand over is
 * taken as carrying them all (a value hidden too many, never too few). A
 * redirect after it follows what the first request settled.
 */
export const narrowCarry = (state: PageState, paused: Paused): void => {
  const carry = state.pendingCarry
  if (carry === undefined || carry.settled || paused.redirectedRequestId !== undefined) return
  const unread = paused.hasBody && paused.body === undefined
  const carried = carry.secrets.filter(
    (secret) =>
      unread ||
      hideSecretsIn(paused.url, [secret]) !== paused.url ||
      (paused.body !== undefined && hideSecretsIn(paused.body, [secret]) !== paused.body)
  )
  state.pendingCarry =
    carried.length === 0 ? undefined : { ...carry, secrets: carried, settled: true }
}
