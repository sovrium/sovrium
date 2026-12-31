/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { StepError, withDeadline } from './browser-cdp'
import {
  actOnAllowedPage,
  assertOnAllowedPage,
  lookOnAllowedPage,
  readOnAllowedPage,
} from './browser-page-address'
import { evaluate, evaluateAt, pollUntil } from './browser-page-evaluate'
import {
  currentHref,
  describeLocator,
  findOne,
  ownTextsOf,
  secretsOfThisDocument,
  throwGuardEvents,
} from './browser-page-find'
import { pageCall, pageCallOf } from './browser-page-inputs-runtime'
import { forgetPageSecrets, type PageState } from './browser-page-state'
import { holdsTopDocumentSend } from './browser-send-gate'
import type { PageMatch, PageQuery } from './browser-page-runtime'
import type {
  BrowserExtraction,
  BrowserLocator,
  BrowserReadRequest,
} from '@/application/ports/services/browser-driver'

/**
 * The steps that look at the page: wait, check, read, dismiss, picture. On
 * WebKit the page is held to `allowedHosts` at every look, and a reading counts
 * only from a document proven to stand on it as it answers
 * ({@link readOnAllowedPage}); a page that moved in between is looked at again.
 */

const countVisible = async (
  state: PageState,
  locator: BrowserLocator,
  leftMs: number
): Promise<number> => {
  const call = pageCallOf('resolve', { ...locator, nth: locator.nth ?? 0 })
  return (await readOnAllowedPage<PageMatch>(state, call, leftMs))?.count ?? 0
}

/** The address of the page, proven on WebKit. */
const addressNow = async (state: PageState, leftMs: number): Promise<string> =>
  (await assertOnAllowedPage(state, leftMs)) ?? (await currentHref(state))

export const waitForCondition = async (
  state: PageState,
  condition:
    | { readonly target: BrowserLocator; readonly state: 'visible' | 'hidden' }
    | { readonly url: string },
  timeoutMs: number
): Promise<void> => {
  const met = await pollUntil(async (leftMs) => {
    if ('url' in condition) return (await addressNow(state, leftMs)).includes(condition.url)
    const count = await countVisible(state, condition.target, leftMs)
    return condition.state === 'hidden' ? count === 0 : count > 0
  }, timeoutMs)
  throwGuardEvents(state)
  if (met) return
  const what =
    'url' in condition
      ? `the address to contain "${condition.url}" (it is ${await currentHref(state)})`
      : `${describeLocator(condition.target)} to ${condition.state === 'hidden' ? 'go away' : 'show'}`
  throw new StepError('step_failed', `waited ${String(timeoutMs)} ms for ${what}`)
}

/** The text of the matched element, or `undefined` while it cannot be read. */
const readTarget = async (
  state: PageState,
  locator: BrowserLocator,
  leftMs: number
): Promise<string | undefined> => {
  const read = await readOnAllowedPage<{ count: number; values: unknown[] }>(
    state,
    pageCallOf('read', locator, {}),
    leftMs
  )
  const value = read?.values[0]
  return typeof value === 'string' ? value : undefined
}

export const assertCondition = async (
  state: PageState,
  condition: { readonly target: BrowserLocator; readonly text?: string } | { readonly url: string },
  timeoutMs: number
): Promise<void> => {
  if ('url' in condition) {
    const met = await pollUntil(
      async (leftMs) => (await addressNow(state, leftMs)).includes(condition.url),
      timeoutMs
    )
    if (met) return
    throw new StepError(
      'step_failed',
      `the check failed: expected the address to contain "${condition.url}", it is ${await currentHref(state)}`
    )
  }
  await findOne(state, condition.target, { timeoutMs })
  const wanted = condition.text
  if (wanted === undefined) return
  const seen = { last: '' }
  const met = await pollUntil(async (leftMs) => {
    seen.last = (await readTarget(state, condition.target, leftMs)) ?? seen.last
    return seen.last.includes(wanted)
  }, timeoutMs)
  if (met) return
  throw new StepError(
    'step_failed',
    `the check failed: expected ${describeLocator(condition.target)} to contain "${wanted}", it reads "${seen.last}"`
  )
}

type Value = string | Readonly<Record<string, string>>

/** Read one element, or (with `all`) every match up to the limit. */
export const readValues = async (
  state: PageState,
  request: BrowserReadRequest,
  timeoutMs: number
): Promise<BrowserExtraction> => {
  const options = {
    ...(request.attribute === undefined ? {} : { attribute: request.attribute }),
    ...(request.fields === undefined ? {} : { fields: request.fields }),
  }
  if (request.all === undefined) {
    await findOne(state, request.target, { timeoutMs })
    const read = await actOnAllowedPage<{ values: Value[] }>(
      state,
      pageCallOf('read', request.target, options),
      timeoutMs
    )
    const value = read?.values[0]
    if (value === undefined) {
      throw new StepError('step_failed', `${describeLocator(request.target)} could not be read`)
    }
    return { kind: 'one', value }
  }
  const query: PageQuery = { ...request.target }
  const found = { values: [] as Value[], total: 0 }
  const call = pageCallOf('read', query, { ...options, limit: request.all.limit ?? 100 })
  await pollUntil(async (leftMs) => {
    const read = await readOnAllowedPage<{ count: number; values: Value[] }>(state, call, leftMs)
    if (read !== undefined) Object.assign(found, { values: read.values, total: read.count })
    return found.total > 0
  }, timeoutMs)
  return { kind: 'all', values: found.values, total: found.total }
}

/** Click the element if it shows within `timeoutMs`; `false` when it never did. */
export const dismissOverlay = async (
  state: PageState,
  target: BrowserLocator,
  timeoutMs: number
): Promise<boolean> => {
  const shown = await pollUntil(
    async (leftMs) => (await countVisible(state, target, leftMs)) > 0,
    timeoutMs
  )
  if (!shown) return false
  const match = await findOne(state, target, { timeoutMs: Math.max(timeoutMs, 1000) })
  await assertOnAllowedPage(state, timeoutMs)
  await withDeadline(state.view.click(match.point.x, match.point.y), timeoutMs, 'the click')
  return true
}

/** The whole page's area, for a full-page picture. */
const contentClip = async (send: NonNullable<PageState['send']>) => {
  const metrics = await send<{ cssContentSize: { width: number; height: number } }>(
    'Page.getLayoutMetrics'
  )
  const { width, height } = metrics.cssContentSize
  return { x: 0, y: 0, width: Math.ceil(width), height: Math.ceil(height), scale: 1 }
}

/** A PNG of the page as it is drawn. */
const capturePixels = async (state: PageState, fullPage: boolean): Promise<Uint8Array> => {
  if (state.send === undefined) {
    return new Uint8Array(await state.view.screenshot({ encoding: 'buffer', format: 'png' }))
  }
  const clip = fullPage ? await contentClip(state.send) : undefined
  const { data } = await state.send<{ data: string }>('Page.captureScreenshot', {
    format: 'png',
    fromSurface: true,
    ...(clip === undefined ? {} : { clip, captureBeyondViewport: true }),
  })
  return new Uint8Array(Buffer.from(data, 'base64'))
}

/** On WebKit, how long a page may keep changing before it is given up as unpictured. */
const PICTURE_SETTLE_MS = 5000

const UNCOVERED_CREDENTIAL =
  'the page holds a credential whose cover could not be drawn, so it is not pictured'

const MOVED_CREDENTIAL =
  'the page holds a credential and changed twice while it was pictured, so its covers may have missed it and it is not pictured'

/**
 * Draw the covers; answers how many, or `undefined` when the page does not
 * answer. The secrets go only to the document they were typed on: another
 * document forgets them and gets the covers of its marked fields alone.
 */
const drawCovers = async (
  state: PageState,
  at: string | undefined
): Promise<number | undefined> => {
  const secrets = await secretsOfThisDocument(state)
  if (secrets === undefined) return undefined
  if (secrets.length > 0 && state.secretsDocument !== undefined) {
    const covered = await evaluateAt<number>(
      state,
      at,
      pageCall('maskOn', state.secretsDocument, secrets, ownTextsOf(state))
    )
    if (covered !== -1) return covered
    forgetPageSecrets(state)
  }
  return evaluateAt<number>(state, at, pageCall('mask', []))
}

/**
 * Whether the page, once pictured, still shows what needs a cover exactly
 * where the covers were drawn: the same search, run again on the same
 * document. Another document, a page that does not answer, or one that moved,
 * redrew or showed a secret somewhere new answers `false`.
 */
const coversHeld = async (state: PageState, at: string | undefined): Promise<boolean> => {
  const secrets = await secretsOfThisDocument(state)
  if (secrets === undefined) return false
  const held =
    secrets.length > 0 && state.secretsDocument !== undefined
      ? await evaluateAt<boolean>(
          state,
          at,
          pageCall('coversHoldOn', state.secretsDocument, secrets, ownTextsOf(state))
        )
      : await evaluateAt<boolean>(state, at, pageCall('coversHold', []))
  return held === true
}

/**
 * One picture with its covers, then uncovered. `undefined` when a credential
 * was filled and the page changed between drawing the covers and the picture:
 * that picture is discarded unseen.
 */
const coveredPicture = async (
  state: PageState,
  fullPage: boolean,
  at: string | undefined
): Promise<Uint8Array | undefined> => {
  const covered = await drawCovers(state, at)
  if (covered === undefined && state.sensitiveFilled) {
    throw new StepError('step_failed', UNCOVERED_CREDENTIAL)
  }
  try {
    const pixels = await capturePixels(state, fullPage)
    if (!state.sensitiveFilled || (await coversHeld(state, at))) return pixels
    return undefined
  } finally {
    // Wherever the page stands by now: covers drawn on it are never left there.
    await evaluate(state, pageCall('unmask'))
  }
}

/**
 * A PNG of the page with every sensitive field covered, then uncovered: the
 * fields still marked, and every field and text holding a value typed as a
 * secret on this document (known by its stamp, so another document is
 * handed none), which the page script receives and never answers back. A page
 * filled from a credential is never pictured without its covers: when the page
 * does not answer the script that draws them (a top-frame send held, which
 * leaves it answering none, or any other evaluation that fails), there is no
 * picture. Nor is a picture kept when the page changed between drawing the
 * covers and taking it: it is taken once more, and a page that changed again
 * is not pictured. A page nothing was filled on from a credential is pictured
 * as it is.
 */
export const capturePage = async (state: PageState, fullPage: boolean): Promise<Uint8Array> => {
  if (holdsTopDocumentSend(state.gate)) {
    if (state.sensitiveFilled) throw new StepError('step_failed', UNCOVERED_CREDENTIAL)
    return capturePixels(state, fullPage)
  }
  return lookOnAllowedPage(state, PICTURE_SETTLE_MS, async (at) => {
    const picture =
      (await coveredPicture(state, fullPage, at)) ?? (await coveredPicture(state, fullPage, at))
    if (picture === undefined) throw new StepError('step_failed', MOVED_CREDENTIAL)
    return picture
  })
}
