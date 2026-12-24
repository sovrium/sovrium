/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isAllowedPage } from '@/domain/models/app/automations/actions/browser/browser-host-service'
import { sleep, StepError } from './browser-cdp'
import {
  askAt,
  documentStamp,
  evaluate,
  offListRefusal,
  POLL_MS,
  pollUntil,
  whileAt,
  type Asked,
} from './browser-page-evaluate'
import { NOT_INSTALLED, type PageCall } from './browser-page-inputs-runtime'
import { toScriptLiteral } from './browser-script-literal'
import type { PageState } from './browser-page-state'

/**
 * Where the page of a WebKit session really is ([internal ref] D3), established by
 * the browser rather than taken from the page.
 *
 * WebKit gives two things to go by. `view.url` is the browser's own record,
 * which no page can change, and it moves only once a load completes: a page
 * that never finishes loading leaves the previous address there. The document
 * itself answers at any time, and what it answers can be anything.
 *
 * So the document is asked to prove its address. The engine draws a mark for
 * one question and sends it inside a comparison with `location.href`: the
 * mark comes back only from a document that really stands at that address.
 * `location` is the one name a page can neither redefine nor shadow, the
 * comparison calls nothing a page could replace, and a document standing
 * elsewhere is never given the mark, whatever it answers.
 *
 * Both must agree that the page is on `allowedHosts`. Chrome needs none of
 * this: every request is decided there before it leaves.
 *
 * WebKit loses a script still running when the page moves to another site, and
 * the view then answers none again. So the address last proven is asked about
 * first, and a look at the page is one short script wherever it can be.
 */

/** The address the document gives as its own: a claim, until {@link standsAt} proves it. */
const claimedAddress = async (state: PageState): Promise<string | undefined> => {
  const claimed = await evaluate<unknown>(state, 'location.href')
  // A page that changes how text is serialised may answer it quoted; an address holds no quote.
  return typeof claimed === 'string' ? claimed.replace(/^"+|"+$/g, '') : undefined
}

/** Whether the document shown now really stands at `address`, proven by a mark drawn for this question. */
const standsAt = async (state: PageState, address: string): Promise<boolean> => {
  const mark = crypto.randomUUID()
  // Kept a bare expression: no function, and no name but `location`, for a page to reach.
  const answer = await evaluate<unknown>(state, whileAt(address, toScriptLiteral(mark)))
  return typeof answer === 'string' && answer.includes(mark)
}

/** The address the page is proven to stand at: the last one proven, else the one it claims. */
const provenNow = async (state: PageState): Promise<string | undefined> => {
  const last = state.provenAddress
  if (last !== undefined && (await standsAt(state, last))) return last
  const claimed = await claimedAddress(state)
  return claimed !== undefined && (await standsAt(state, claimed)) ? claimed : undefined
}

/** One look at where the page is: its address, and whether the browser and the document agree on it. */
const lookOnce = async (
  state: PageState
): Promise<{ readonly address: string | undefined; readonly settled: boolean }> => {
  const listed = (address: string): boolean => isAllowedPage(address, state.allowedHosts)
  const proven = await provenNow(state)
  // Read last, so a load that completed meanwhile counts.
  const recorded = state.view.url
  if (proven === undefined) {
    return listed(recorded)
      ? { address: undefined, settled: false }
      : { address: recorded, settled: true }
  }
  // Back on the list while the record still names a page off it: the load has yet to complete.
  return listed(proven) && !listed(recorded)
    ? { address: recorded, settled: false }
    : { address: proven, settled: true }
}

/**
 * The address of the page, waiting up to `timeoutMs` for the browser and the
 * document to settle it.
 *
 * @throws StepError `host_not_allowed` when it cannot be established
 */
export const establishedAddress = async (state: PageState, timeoutMs: number): Promise<string> => {
  const last: { address: string | undefined } = { address: undefined }
  await pollUntil(async () => {
    const { address, settled } = await lookOnce(state)
    last.address = address
    return settled
  }, timeoutMs)
  if (last.address !== undefined) return last.address
  throw new StepError(
    'host_not_allowed',
    'host_not_allowed: the browser could not establish which address the page is on, so it cannot be held to allowedHosts'
  )
}

/**
 * On WebKit, fail unless the page is on `allowedHosts` right now, and answer
 * the address it stands at: asked last, once the step has found its element
 * and before anything is done to it. Answers `undefined` on Chrome.
 *
 * @throws StepError `host_not_allowed` for a page off the list, or whose address cannot be established
 */
export const assertOnAllowedPage = async (
  state: PageState,
  timeoutMs: number
): Promise<string | undefined> => {
  if (state.send !== undefined) return undefined
  const address = await establishedAddress(state, timeoutMs)
  if (!isAllowedPage(address, state.allowedHosts)) throw offListRefusal(address)
  state.provenAddress = address
  return address
}

/** Ask `call` of the page standing at `address`, with the page script when the document lacks it. */
const callAt = async <T>(
  state: PageState,
  address: string,
  call: PageCall,
  limitMs: number | undefined
): Promise<Asked<T>> => {
  const asked = await askAt<T | typeof NOT_INSTALLED>(state, address, call.alone, limitMs)
  if (asked.elsewhere) return asked
  return asked.value === NOT_INSTALLED
    ? askAt<T>(state, address, call.installing, limitMs)
    : { elsewhere: false, value: asked.value }
}

/**
 * One question to the page, answered on WebKit only by a document proven to
 * stand on `allowedHosts` as it answers: at the address last proven, or else
 * at the one established now, waiting up to `timeoutMs` for it. `elsewhere`
 * when the page moved right then.
 *
 * @throws StepError `host_not_allowed`, as {@link assertOnAllowedPage} does
 */
const askOnAllowedPage = async <T>(
  state: PageState,
  call: PageCall,
  timeoutMs: number,
  limitMs?: number
): Promise<Asked<T>> => {
  if (state.send !== undefined) {
    return { elsewhere: false, value: await evaluate<T>(state, call.installing, limitMs) }
  }
  const last = state.provenAddress
  if (last !== undefined && isAllowedPage(state.view.url, state.allowedHosts)) {
    const asked = await callAt<T>(state, last, call, limitMs)
    if (!asked.elsewhere) return asked
  }
  const address = await assertOnAllowedPage(state, timeoutMs)
  return address === undefined ? { elsewhere: true } : callAt<T>(state, address, call, limitMs)
}

/**
 * What the page answers to `call` right now, held to `allowedHosts`
 * ({@link askOnAllowedPage}): `undefined` when it does not answer, or moved
 * meanwhile, for the wait that polls to ask again.
 */
export const readOnAllowedPage = async <T>(
  state: PageState,
  call: PageCall,
  timeoutMs: number
): Promise<T | undefined> => {
  const asked = await askOnAllowedPage<T>(state, call, timeoutMs)
  return asked.elsewhere ? undefined : asked.value
}

/**
 * Play `call` on the page, once, held to `allowedHosts`
 * ({@link askOnAllowedPage}): on WebKit the address is compared in the script
 * task that acts. A page that moved within the list in between is asked again,
 * up to `timeoutMs`. `limitMs` bounds one try.
 */
export const actOnAllowedPage = async <T>(
  state: PageState,
  call: PageCall,
  timeoutMs: number,
  limitMs?: number
): Promise<T | undefined> => {
  const deadline = Date.now() + timeoutMs
  const attempt = async (): Promise<T | undefined> => {
    const left = Math.max(deadline - Date.now(), 0)
    const asked = await askOnAllowedPage<T>(state, call, left, limitMs)
    if (!asked.elsewhere) return asked.value
    if (Date.now() >= deadline) {
      throw new StepError(
        'host_not_allowed',
        'host_not_allowed: the page kept changing address, so it could not be held to allowedHosts'
      )
    }
    await sleep(POLL_MS)
    return attempt()
  }
  return attempt()
}

/**
 * What `look` draws of the page: for a picture, which no script can prove. On
 * WebKit the page is held to `allowedHosts` before the look and again right
 * after it, and must be the same document at the same address both times, by
 * its stamp and by the browser's own count of the documents it showed (one
 * shown again from history keeps its stamp). When it is not, what was drawn is
 * dropped and the page looked at again, up to `timeoutMs`. `look` is given the
 * address checked, for the expressions it evaluates.
 */
export const lookOnAllowedPage = async <A>(
  state: PageState,
  timeoutMs: number,
  look: (at: string | undefined) => Promise<A>
): Promise<A> => {
  const deadline = Date.now() + timeoutMs
  const attempt = async (): Promise<A> => {
    const left = Math.max(deadline - Date.now(), 0)
    const at = await assertOnAllowedPage(state, left)
    if (at === undefined) return look(at)
    const { documents } = state
    const stamp = await documentStamp(state)
    const seen = await look(at)
    const still = (await assertOnAllowedPage(state, left)) === at
    const same = stamp !== undefined && (await documentStamp(state)) === stamp
    if (still && same && state.documents === documents) return seen
    if (Date.now() >= deadline) {
      throw new StepError('step_failed', 'the page kept changing while it was looked at')
    }
    await sleep(POLL_MS)
    return attempt()
  }
  return attempt()
}
