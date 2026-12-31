/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { messageOf, sleep, StepError } from './browser-cdp'
import { describeAddressRefusal } from './browser-host-guard'
import { comparesWords, matchesThroughSecrets } from './browser-model-locator'
import { readOnAllowedPage } from './browser-page-address'
import { documentStamp, evaluate, POLL_MS, pollUntil } from './browser-page-evaluate'
import { pageCall, pageCallOf } from './browser-page-inputs-runtime'
import { forgetPageSecrets, type PageState } from './browser-page-state'
import { holdsTopDocumentSend } from './browser-send-gate'
import type { PageMatch, PageQuery } from './browser-page-runtime'
import type { BrowserLocator } from '@/application/ports/services/browser-driver'

/**
 * Finding things on the page, and waiting for it to settle: the polling half
 * of every step. Each wait is bounded by the step's own timeout.
 */

/**
 * The secrets typed on the document the page shows now, or `undefined` when
 * the page does not answer. The page is asked for its stamp (a fresh one if
 * it has none): another stamp than the one the secrets were typed under means
 * another document, so they are forgotten before the page is handed any.
 */
export const typedSecretsOfDocument = async (
  state: PageState
): Promise<readonly string[] | undefined> => {
  const stamp = await documentStamp(state)
  if (stamp === undefined) return undefined
  if (stamp !== state.secretsDocument) {
    // A page with no stamp yet is the one its memory was given to (secrets carried
    // onto it, or nothing yet); any other stamp is another document.
    if (state.secretsDocument !== undefined) forgetPageSecrets(state)
    state.secretsDocument = stamp
  }
  return state.typedSecrets
}

/**
 * The secrets to hand the page for one search, `undefined` when it does not
 * answer. The page's stamp is read and compared here first, so a document
 * whose own script answers in place of the page script is handed no value
 * unless it shows the stamp drawn for the document they were typed on; the
 * call that searches checks the stamp once more, in the page, for a document
 * that changed in between.
 */
export const secretsOfThisDocument = async (
  state: PageState
): Promise<readonly string[] | undefined> => {
  const carriedHere =
    state.carriedSecrets.length > 0 &&
    state.carriedFrom !== undefined &&
    (await committedOrigin(state)) === state.carriedFrom
  const handed = (): readonly string[] =>
    carriedHere ? rememberedSecrets(state) : state.typedSecrets
  if (handed().length === 0) return []
  return (await typedSecretsOfDocument(state)) === undefined ? undefined : handed()
}

/**
 * The origin of the top document as the browser committed it (Chrome's frame
 * tree), or `undefined` when it cannot say: never the address a request asked
 * for, which may not have committed, nor what the page answers.
 */
export const committedOrigin = async (state: PageState): Promise<string | undefined> => {
  if (state.send === undefined) return undefined
  // Not a swallow: an origin that cannot be read hands the page script nothing carried.
  const tree = await state
    .send<{ frameTree?: { frame?: { securityOrigin?: unknown } } }>('Page.getFrameTree')
    .catch(() => undefined)
  const origin = tree?.frameTree?.frame?.securityOrigin
  return typeof origin === 'string' ? origin : undefined
}

/**
 * The plain texts the engine typed on the document the secrets were typed on,
 * each still the reader's own while a field holds it exactly; none for
 * another document.
 */
export const ownTextsOf = (state: PageState): readonly string[] =>
  state.ownDocument !== undefined && state.ownDocument === state.secretsDocument
    ? state.ownTexts
    : []

/** Every secret remembered for the page, typed on it or carried onto it: what the engine hides. */
export const rememberedSecrets = (state: PageState): readonly string[] =>
  state.carriedSecrets.length === 0
    ? state.typedSecrets
    : [...new Set([...state.typedSecrets, ...state.carriedSecrets])]

/**
 * Play `act` as an input of the engine: a navigation it requests carries the
 * page's secrets. What it requested is dropped once it settled, unless a
 * person still holds the send that navigates (the release carries it).
 */
export const asEngineInput = async <A>(state: PageState, act: () => Promise<A>): Promise<A> => {
  await assertNotSealedEntry(state)
  state.inputInFlight = true
  try {
    return await act()
  } finally {
    state.inputInFlight = false
    if (!state.gate.held.some((send) => send.topDocument)) state.pendingCarry = undefined
  }
}

/** The id of the history entry the top frame shows (Chrome's), `undefined` when it cannot say. */
export const currentEntryId = async (state: PageState): Promise<number | undefined> => {
  if (state.send === undefined) return undefined
  // Not a swallow: an entry that cannot be read is answered as unknown, and each caller decides.
  const history = await state
    .send<{
      currentIndex?: unknown
      entries?: readonly { readonly id?: unknown }[]
    }>('Page.getNavigationHistory')
    .catch(() => undefined)
  const index = history?.currentIndex
  const id = typeof index === 'number' ? history?.entries?.[index]?.id : undefined
  return typeof id === 'number' ? id : undefined
}

/**
 * Refuse to read or act on a document an agent typed a secret into, shown
 * again by going back in history once it was left (ADR-043): the seal holds
 * for the whole run. A history entry that cannot be read is refused too.
 */
export const assertNotSealedEntry = async (state: PageState): Promise<void> => {
  if (state.sealedEntries.length === 0 || state.seal === 'open') return
  const entry = await currentEntryId(state)
  if (entry !== undefined && !state.sealedEntries.includes(entry)) return
  throw new StepError(
    'step_failed',
    'the page shown is one a credential was typed into, shown again by going back in history: it is not read nor acted on; open another address'
  )
}

/**
 * Refuse to act on an element a typing turn kept once the top document
 * changed since: it would be another document's, which no check saw.
 */
export const assertPinnedDocument = (state: PageState): void => {
  if (state.pinnedDocument === state.documents) return
  throw new StepError(
    'step_failed',
    'the page changed after the elements of this turn were found, so they were not acted on'
  )
}

/** The locator as a person reads it: `the button "Submit"`, `the field labelled "Email"`. */
export const describeLocator = (locator: BrowserLocator): string => {
  const nth = locator.nth === undefined ? '' : ` (match ${String(locator.nth + 1)})`
  if (locator.role !== undefined) {
    return `the ${locator.role}${locator.name === undefined ? '' : ` "${locator.name}"`}${nth}`
  }
  if (locator.label !== undefined) return `the field labelled "${locator.label}"${nth}`
  if (locator.text !== undefined) return `the element with the text "${locator.text}"${nth}`
  if (locator.placeholder !== undefined) {
    return `the field with the placeholder "${locator.placeholder}"${nth}`
  }
  if (locator.testId !== undefined) return `the element with the test id "${locator.testId}"${nth}`
  return `the element matching the selector "${locator.selector ?? ''}"${nth}`
}

/** How one search is made: the time the wait has left, and the kept element it is for, if any. */
interface SearchOptions {
  readonly leftMs: number
  readonly pinned: number | undefined
}

/** What the page reports for one locator, `undefined` while it cannot answer. */
const resolveOnce = (
  state: PageState,
  query: PageQuery,
  { leftMs, pinned }: SearchOptions
): Promise<PageMatch | undefined> => {
  // An element a typing turn kept is acted on as it was found, never searched for again.
  if (pinned !== undefined) {
    assertPinnedDocument(state)
    return readOnAllowedPage<PageMatch>(
      state,
      pageCallOf('usePin', pinned, query.includeHidden === true),
      leftMs
    )
  }
  const secrets = rememberedSecrets(state)
  // A session with a submission gate is an agent's: a model wrote every locator played on it.
  return state.gate.policy !== undefined && secrets.length > 0 && comparesWords(query)
    ? resolveAsRead(state, leftMs, query, secrets)
    : readOnAllowedPage<PageMatch>(state, pageCallOf('resolve', query), leftMs)
}

/**
 * Resolve a model's locator against the page as the model reads it: the page
 * reports the texts of every element its words were compared with, and those
 * holding the words only through a remembered secret are vetoed by a second
 * resolve, before the page decides the innermost element, whether to search
 * inside components, the count and `nth`. A page that changed those texts in
 * between answers nothing this time (the wait polls again).
 */
const resolveAsRead = async (
  state: PageState,
  leftMs: number,
  query: PageQuery,
  secrets: readonly string[]
): Promise<PageMatch | undefined> => {
  const first = await readOnAllowedPage<PageMatch>(
    state,
    pageCallOf('resolve', { ...query, report: true }),
    leftMs
  )
  if (first?.texts === undefined) return undefined
  const veto = matchesThroughSecrets(query, first.texts, secrets)
  if (veto.length === 0) return first
  const second = await readOnAllowedPage<PageMatch>(
    state,
    pageCallOf('resolve', { ...query, report: true, veto }),
    leftMs
  )
  return JSON.stringify(second?.texts) === JSON.stringify(first.texts) ? second : undefined
}

/** Why the element was not usable once the wait ran out. */
const notFound = (locator: BrowserLocator, last: PageMatch | undefined, timeoutMs: number) => {
  if (last !== undefined && last.count === 0 && last.crossOrigin > 0) {
    return new StepError(
      'frame_cross_origin',
      `frame_cross_origin: ${describeLocator(locator)} was not found, and the page shows ${String(last.crossOrigin)} frame(s) from another origin, which browser steps cannot reach`
    )
  }
  if (last?.point?.obscured === true) {
    return new StepError(
      'step_failed',
      `${describeLocator(locator)} stayed covered by another element for ${String(timeoutMs)} ms`
    )
  }
  if (last !== undefined && last.count > 0 && locator.nth !== undefined) {
    return new StepError(
      'step_failed',
      `${describeLocator(locator)} does not exist: only ${String(last.count)} element(s) matched`
    )
  }
  return new StepError(
    'step_failed',
    `${describeLocator(locator)} was not found within ${String(timeoutMs)} ms`
  )
}

/** Whether a match can be acted on. */
const usable = (match: PageMatch, needUncovered: boolean): boolean =>
  match.point !== undefined && (!needUncovered || !match.point.obscured)

/**
 * Wait for exactly one element (or the `nth`) to match, and answer it. More
 * than one match without `nth` fails at once, naming how many matched: the
 * step never guesses. On WebKit the page is held to `allowedHosts` at every
 * look, and the locator goes only to a page standing on it.
 */
export const findOne = async (
  state: PageState,
  locator: BrowserLocator,
  options: { readonly timeoutMs: number; readonly uncovered?: boolean; readonly hidden?: boolean }
): Promise<PageMatch & { readonly point: NonNullable<PageMatch['point']> }> => {
  await assertNotSealedEntry(state)
  const deadline = Date.now() + options.timeoutMs
  const { pinned, ...words } = locator
  const query: PageQuery = {
    ...words,
    ...(options.hidden === true ? { includeHidden: true } : {}),
  }
  const attempt = async (last: PageMatch | undefined): Promise<PageMatch> => {
    const leftMs = Math.max(deadline - Date.now(), 0)
    const match = (await resolveOnce(state, query, { leftMs, pinned })) ?? last
    if (match !== undefined && match.count > 1 && locator.nth === undefined) {
      throw new StepError(
        'step_failed',
        `${String(match.count)} elements matched ${describeLocator(locator)}; add \`nth\` to pick one, or a narrower locator`
      )
    }
    if (match !== undefined && usable(match, options.uncovered === true)) return match
    if (Date.now() >= deadline) throw notFound(locator, match, options.timeoutMs)
    await sleep(POLL_MS)
    return attempt(match)
  }
  const found = await attempt(undefined)
  return found as PageMatch & { readonly point: NonNullable<PageMatch['point']> }
}

/**
 * The address of the top document, read from the page (`view.url` names the
 * last frame on Chrome, so a frame of the page can set it). While a top-frame
 * send is held the page answers no script: the read fails at once, as it would
 * after the evaluation deadline, and the caller keeps the last address it knew.
 */
export const currentHref = async (state: PageState): Promise<string> => {
  if (holdsTopDocumentSend(state.gate)) {
    throw new StepError(
      'step_failed',
      'the page is waiting on a held submission and cannot say its address'
    )
  }
  // A page answering in place of the page script may answer anything: only a text is an address.
  const href = await evaluate<unknown>(state, pageCall('href'))
  return typeof href === 'string' ? href : state.view.url
}

/**
 * Wait until the page has finished what the last input started: no top-frame
 * load in flight and the document complete — or a send held by the submission
 * gate, which nothing finishes until a person decides. Never fails — a page
 * that keeps loading is the next step's to wait for.
 */
export const settle = async (state: PageState, timeoutMs: number): Promise<void> => {
  await sleep(80)
  await pollUntil(
    async () => {
      if (state.gate.held.length > 0) return true
      if (state.loading) return false
      return (await evaluate<string>(state, 'document.readyState')) === 'complete'
    },
    Math.min(timeoutMs, 30_000)
  )
}

/**
 * Fail the step for anything the guard stopped while it ran: a navigation off
 * `allowedHosts`, or a response that was a file rather than a page.
 */
export const throwGuardEvents = (state: PageState): void => {
  const { refused, notDocument } = state
  state.refused = undefined
  state.notDocument = undefined
  if (notDocument !== undefined) {
    throw new StepError(
      'navigation_not_document',
      `navigation_not_document: ${notDocument} answered with a file to download, not a page; browser steps never download natively`
    )
  }
  if (refused !== undefined) {
    throw new StepError('host_not_allowed', describeAddressRefusal(refused, state.allowedHosts))
  }
}

/** A thrown value as a {@link StepError}, keeping a typed one as it is. */
export const asStepError = (error: unknown): StepError =>
  error instanceof StepError ? error : new StepError('step_failed', messageOf(error))
