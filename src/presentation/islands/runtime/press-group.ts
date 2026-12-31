/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { FetchActionResult } from './fetch-action-effects'
import type { FetchAction } from '@/domain/models/app/pages/components/action'

/**
 * What a press does besides its request in a group of answers to one question
 * (`design/press-group.ts`). A split chunk, fetched on the first press of such
 * a button: the pages the engine draws have them, and every page loads the
 * runtime that sends the press (`fetch-button-runtime.ts`). That runtime keeps
 * the group to one request, which cannot wait for this.
 */

type Sent = FetchActionResult | undefined

/** An `onError.status`, with what an engine page says instead of its message on a 404. */
type ErrorStatus = NonNullable<NonNullable<FetchAction['onError']>['status']> & {
  readonly gone?: string
}

/**
 * Say of the buttons of `group` that they take no press (`aria-disabled`, never
 * natively `disabled`, which would drop the keyboard focus), until the function
 * returned runs. The one pressed is pending, so it says so already, as does one
 * that took no press before: neither is touched.
 */
export function holdPressGroup(group: Element): () => void {
  const others = [...group.querySelectorAll('button:not([aria-disabled])')]
  const giveBack = () => others.forEach((other) => other.removeAttribute('aria-disabled'))
  others.forEach((other) => other.setAttribute('aria-disabled', 'true'))
  // A page shown again from the back-forward cache never comes back stuck.
  window.addEventListener('pageshow', giveBack, { once: true })
  return giveBack
}

/**
 * Send the press of a button of `group`: the others are held until the request
 * ends, and past it when `leaves` says its result leaves the page. The words an
 * engine page set under `gone` then stand in for a 404, as they are, in the
 * place its refusals are said: its config is not an author's, so no schema
 * names them.
 */
export async function sendInGroup(
  group: Element,
  { onError }: FetchAction,
  leaves: (sent: Sent) => boolean,
  send: () => Promise<Sent>
): Promise<Sent> {
  const giveBack = holdPressGroup(group)
  const sent = await send().catch((error: unknown) => {
    giveBack()
    throw error
  })
  if (!leaves(sent)) giveBack()
  const refusal: ErrorStatus | undefined = onError?.status
  if (sent?.status === 404 && refusal?.gone !== undefined)
    document.getElementById(refusal.target)?.replaceChildren(refusal.gone)
  return sent
}
