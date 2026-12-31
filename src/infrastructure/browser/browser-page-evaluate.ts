/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isAllowedPage } from '@/domain/models/app/automations/actions/browser/browser-host-service'
import { sleep, StepError, withDeadline } from './browser-cdp'
import { pageCall } from './browser-page-inputs-runtime'
import { toScriptLiteral } from './browser-script-literal'
import type { PageState } from './browser-page-state'

/**
 * Asking the page something: one expression, bounded, and the wait that asks
 * again until it is answered.
 */

/** How often a wait looks again. */
export const POLL_MS = 100

/** One page-side evaluation may take at most this long. */
const EVALUATE_MS = 5000

/** The refusal of a page standing at `address`, off `allowedHosts`. */
export const offListRefusal = (address: string): StepError =>
  new StepError(
    'host_not_allowed',
    `host_not_allowed: the page went to ${address}, which is not in allowedHosts`
  )

/**
 * Why a page that did not answer in time fails the step. WebKit loses a script
 * the page was running when it moved to another site: what the browser records
 * of where the page went then says more than its silence.
 */
const silenceOf = (state: PageState, late: StepError): StepError =>
  state.send === undefined && !isAllowedPage(state.view.url, state.allowedHosts)
    ? offListRefusal(state.view.url)
    : late

/** Run a page-side expression, bounded. A page that is navigating answers `undefined`. */
export const evaluate = async <T>(
  state: PageState,
  expression: string,
  limitMs: number = EVALUATE_MS
): Promise<T | undefined> => {
  if (state.closed) throw new StepError('browser_closed', 'the browser was closed')
  try {
    return await withDeadline(state.view.evaluate<T>(expression), limitMs, 'the page')
  } catch (error) {
    if (state.closed) throw new StepError('browser_closed', 'the browser was closed')
    if (error instanceof StepError) throw silenceOf(state, error)
    return undefined
  }
}

/** What a document standing elsewhere answers to {@link whileAt}. */
const ELSEWHERE = ''

/**
 * `expression`, run only in a document standing at `address`: the comparison
 * and the expression are one script task, so no navigation comes between them,
 * and `location` is the one name a page can neither redefine nor shadow.
 */
export const whileAt = (address: string, expression: string): string =>
  `location.href === ${toScriptLiteral(address)} ? ${expression} : ${toScriptLiteral(ELSEWHERE)}`

/** What came of a question asked at an address: the page stood elsewhere, or what it answered there. */
export type Asked<T> =
  { readonly elsewhere: true } | { readonly elsewhere: false; readonly value?: T }

/**
 * Ask `expression` of the page standing at `address`, the one just checked.
 * The answer comes back with a mark drawn for this question, which a document
 * standing elsewhere is never given: an answer without it is dropped, as if
 * the page had not answered.
 */
export const askAt = async <T>(
  state: PageState,
  address: string,
  expression: string,
  limitMs?: number
): Promise<Asked<T>> => {
  const mark = crypto.randomUUID()
  const answer = await evaluate<
    { readonly mark?: unknown; readonly value?: T } | typeof ELSEWHERE | null
  >(state, whileAt(address, `{ mark: ${toScriptLiteral(mark)}, value: ${expression} }`), limitMs)
  if (answer === ELSEWHERE) return { elsewhere: true }
  if (!String(answer?.mark).includes(mark)) return { elsewhere: false }
  return { elsewhere: false, value: answer?.value }
}

/**
 * What `expression` answers on the page standing at `at`, the address just
 * checked ({@link askAt}); `undefined` once the page stands elsewhere, as for
 * a page that does not answer. `at` is `undefined` on Chrome, where the page
 * is asked as it is.
 */
export const evaluateAt = async <T>(
  state: PageState,
  at: string | undefined,
  expression: string
): Promise<T | undefined> => {
  if (at === undefined) return evaluate<T>(state, expression)
  const asked = await askAt<T>(state, at, expression)
  return asked.elsewhere ? undefined : asked.value
}

/**
 * The stamp of the document the page shows now (a fresh one if it has none),
 * or `undefined` when the page does not answer with one. Two reads answering
 * the same stamp are the same document, as far as the page script can tell.
 */
export const documentStamp = async (state: PageState): Promise<string | undefined> => {
  const stamp = await evaluate<unknown>(state, pageCall('stamp', crypto.randomUUID()))
  return typeof stamp === 'string' ? stamp : undefined
}

/**
 * Poll `check` until it answers `true` or `timeoutMs` passes; answers whether
 * it did. `check` is told how long the wait has left.
 */
export const pollUntil = async (
  check: (leftMs: number) => Promise<boolean>,
  timeoutMs: number
): Promise<boolean> => {
  const deadline = Date.now() + timeoutMs
  const attempt = async (): Promise<boolean> => {
    if (await check(Math.max(deadline - Date.now(), 0))) return true
    if (Date.now() >= deadline) return false
    await sleep(POLL_MS)
    return attempt()
  }
  return attempt()
}
