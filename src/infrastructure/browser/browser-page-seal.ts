/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  BrowserFailure,
  type BrowserLeft,
  type BrowserPinned,
  type BrowserPinnedTarget,
  type BrowserTurnTarget,
} from '@/application/ports/services/browser-driver'
import { parseUrl } from '@/domain/kernel/url/parse-url'
import { StepError } from './browser-cdp'
import { assertAddressOpenable, gotoPage } from './browser-page-actions'
import { evaluate, pollUntil } from './browser-page-evaluate'
import {
  asStepError,
  committedOrigin,
  currentEntryId,
  findOne,
  rememberedSecrets,
} from './browser-page-find'
import { pageCall } from './browser-page-inputs-runtime'
import { hideSecretsIn } from './browser-secret-text'
import type { PageState } from './browser-page-state'

/**
 * The seal of a document a secret is typed into (ADR-043): a model that acts
 * again is never shown that document, nor lets act on it.
 *
 * A turn that types a credential names its elements before anything is
 * typed: each is found then and kept, and acted on as it was found. Once the
 * gesture was played, the document it typed into is left: by the gesture
 * itself, or by opening its address anew.
 */

/** How long a page that stopped loading may still ask for a new document after a gesture. */
const QUIET_MS = 1000

/** What the page says of the element it kept at one position. */
interface PinRead {
  readonly sameAs: number
  readonly singleLine: boolean
  readonly topOrigin: boolean
}

const isPinRead = (value: unknown): value is PinRead =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Partial<PinRead>).sameAs === 'number' &&
  typeof (value as Partial<PinRead>).singleLine === 'boolean' &&
  typeof (value as Partial<PinRead>).topOrigin === 'boolean'

/** Find the element `wanted` names and keep it at `index`; `host` is the top document's. */
const pinOne = async (
  state: PageState,
  wanted: BrowserTurnTarget,
  at: { readonly index: number; readonly host: string | undefined; readonly timeoutMs: number }
): Promise<BrowserPinnedTarget | BrowserFailure> => {
  try {
    await findOne(state, wanted.target, { timeoutMs: at.timeoutMs, uncovered: wanted.uncovered })
  } catch (error) {
    const step = asStepError(error)
    return new BrowserFailure({ code: step.code, message: step.message })
  }
  const read = await evaluate<unknown>(state, pageCall('pin', at.index))
  if (!isPinRead(read)) {
    return new BrowserFailure({
      code: 'step_failed',
      message: 'the page did not answer when the elements of the turn were found',
    })
  }
  return {
    sameAs: read.sameAs,
    singleLine: read.singleLine,
    host: read.topOrigin ? at.host : undefined,
  }
}

/**
 * Find and keep every element of `targets`, in order. The host of an element
 * is the committed top document's, and only for an element in a document of
 * that origin: the page is never asked where it is. The elements are kept for
 * that document only: another one committing meanwhile keeps none.
 */
export const pinTargets = async (
  state: PageState,
  targets: readonly BrowserTurnTarget[],
  timeoutMs: number
): Promise<BrowserPinned> => {
  state.pinnedDocument = undefined
  const pinnedOn = state.documents
  await evaluate(state, pageCall('clearPins'))
  const origin = await committedOrigin(state)
  const host = origin === undefined ? undefined : parseUrl(origin)?.host
  const found = await targets.reduce<Promise<BrowserPinned>>(
    async (previous, wanted, index) => {
      const done = await previous
      if ('missing' in done) return done
      const pinned = await pinOne(state, wanted, { index, host, timeoutMs })
      return pinned instanceof BrowserFailure
        ? { missing: index, failure: pinned }
        : { found: [...done.found, pinned] }
    },
    Promise.resolve({ found: [] })
  )
  if ('missing' in found) return found
  if (state.documents !== pinnedOn) {
    // The host and kind read were another document's: nothing of the turn is typed.
    return {
      missing: 0,
      failure: new BrowserFailure({
        code: 'step_failed',
        message: 'the page changed while the elements of the turn were found, so nothing was typed',
      }),
    }
  }
  state.pinnedDocument = pinnedOn
  return found
}

/** Refuse `url` as a `goto` would, before the browser moves. */
export const checkAddress = (state: PageState, url: string): Promise<void> =>
  assertAddressOpenable(state, url)

/** The address the top frame committed, never what the page answers. */
const committedUrl = async (state: PageState): Promise<string | undefined> => {
  if (state.send === undefined) return undefined
  // Not a swallow: an address that cannot be read is opened as the view last knew it.
  const tree = await state
    .send<{ frameTree?: { frame?: { url?: unknown; urlFragment?: unknown } } }>('Page.getFrameTree')
    .catch(() => undefined)
  const url = tree?.frameTree?.frame?.url
  return typeof url === 'string' ? url : undefined
}

/**
 * Whether the gesture left the document a secret was typed into: at once
 * when it is gone; when `awaitLeave`, after waiting for a navigation the page
 * asks for, up to `timeoutMs`, while it keeps loading or asked for one lately.
 */
const leftAfterGesture = async (
  state: PageState,
  awaitLeave: boolean,
  timeoutMs: number
): Promise<boolean> => {
  if (state.seal !== 'open' || !awaitLeave) return state.seal !== 'open'
  const since = Date.now()
  return pollUntil(async () => {
    if (state.seal !== 'open') return true
    const quiet = Date.now() - Math.max(since, state.navigationRequestedAt) > QUIET_MS
    // A page that stopped loading and asked for nothing lately is not leaving: stop waiting.
    if (!state.loading && quiet) throw new SealQuiet()
    return false
  }, timeoutMs).catch((error: unknown) => {
    if (error instanceof SealQuiet) return false
    throw error
  })
}

/** Raised to stop waiting for a page that is not leaving. */
class SealQuiet extends Error {}

/**
 * Whether the top frame may show a document a secret was typed into: its
 * history entry is one of them, or cannot be named. Once one was left, the
 * history entry it sat in may hold it again (going back, as a page's script
 * can ask), so a new document in that very entry is opened anew too.
 */
const showsSealedEntry = async (state: PageState): Promise<boolean> => {
  const entry = await currentEntryId(state)
  return entry === undefined || state.sealedEntries.includes(entry)
}

/**
 * Forget every other entry of the page's history, so no later page can go
 * back to a document a secret was typed into. A browser that keeps its
 * history anyway is held by {@link assertNotSealedEntry}.
 */
const forgetHistory = async (state: PageState): Promise<void> => {
  if (state.send === undefined) return
  // Not a swallow: every read and input of a model refuses a sealed entry shown again.
  await state.send('Page.resetNavigationHistory').catch(() => undefined)
}

/**
 * Open the current address anew: a value the address itself holds goes with
 * it, as a request carrying a value does. Fails when no new document commits.
 */
const reopen = async (state: PageState, timeoutMs: number): Promise<void> => {
  const url = (await committedUrl(state)) ?? state.view.url
  const secrets = [...new Set([...rememberedSecrets(state), ...state.runSecrets])]
  const carried = hideSecretsIn(url, secrets) === url ? [] : secrets
  const from = await committedOrigin(state)
  const before = state.documents
  await gotoPage(state, url, timeoutMs)
  if (state.documents === before) {
    // The view did not commit a new document: it still shows the one typed into.
    throw new StepError(
      'step_failed',
      'the page a credential was typed into could not be opened anew'
    )
  }
  if (carried.length > 0) {
    state.carriedSecrets = carried
    state.carriedFrom = from
  }
  // The engine's own document now fills the entry: what was typed there is gone from it.
  const entry = await currentEntryId(state)
  state.sealedEntries = state.sealedEntries.filter((sealed) => sealed !== entry)
}

/**
 * After a gesture: leave the document a secret was typed into, if it is still
 * there, by opening its address anew; then forget the history behind it, so
 * no page can go back to it.
 */
export const leaveTyped = async (
  state: PageState,
  awaitLeave: boolean,
  timeoutMs: number
): Promise<BrowserLeft> => {
  if (state.seal === 'none') return 'not-typed'
  const left = await leftAfterGesture(state, awaitLeave, timeoutMs)
  state.seal = 'none'
  if (left && !(await showsSealedEntry(state))) {
    await forgetHistory(state)
    return 'left'
  }
  await reopen(state, timeoutMs)
  await forgetHistory(state)
  return left ? 'left' : 'reopened'
}
