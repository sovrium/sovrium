/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { textsWrittenIn } from '@/domain/models/app/automations/actions/browser/browser-model-text-service'
import { assertOnAllowedPage } from './browser-page-address'
import { evaluate, evaluateAt } from './browser-page-evaluate'
import {
  assertNotSealedEntry,
  findOne,
  ownTextsOf,
  rememberedSecrets,
  secretsOfThisDocument,
  typedSecretsOfDocument,
} from './browser-page-find'
import { pageCall } from './browser-page-inputs-runtime'
import { outlineCall, type OutlineRead } from './browser-page-outline-runtime'
import { forgetPageSecrets, type PageState } from './browser-page-state'
import { hideSecretsIn } from './browser-secret-text'
import type {
  BrowserElementKind,
  BrowserLocator,
} from '@/application/ports/services/browser-driver'

/**
 * What a model is shown of a page, and the check the driver makes before it
 * acts on a model's choice: which kind of element a locator names. Whether a
 * gesture sends data is decided at the network (`browser-page-gate.ts`).
 */

const TEXT_TYPES: ReadonlySet<string> = new Set([
  '',
  'text',
  'email',
  'tel',
  'url',
  'search',
  'number',
  'password',
  'date',
  'datetime-local',
  'month',
  'week',
  'time',
])

/** The kind a resolved element is, from its tag and type. */
export const kindOfElement = (
  tag: string | undefined,
  type: string | undefined
): BrowserElementKind => {
  const t = (type ?? '').toLowerCase()
  if (tag === 'TEXTAREA') return 'field'
  if (tag === 'SELECT') return 'list'
  if (tag !== 'INPUT') return 'other'
  if (t === 'checkbox' || t === 'radio') return 'box'
  if (t === 'file') return 'file'
  return TEXT_TYPES.has(t) ? 'field' : 'other'
}

/**
 * `text` with every secret typed on the current document read `***`, line by
 * line: what the engine itself tells a model about the page (an address, an
 * error quoting the page) hides them as the outline does.
 */
export const hideTypedSecrets = (state: PageState, text: string): string => {
  const secrets = rememberedSecrets(state)
  return secrets.length === 0
    ? text
    : text
        .split('\n')
        .map((line) => hideSecretsIn(line, secrets))
        .join('\n')
}

/**
 * Whether `text` holds a secret remembered for the current page, or any
 * secret typed earlier in the run, matched as {@link hideTypedSecrets} hides
 * it. Chrome forgets a page's secrets on the event that ends its document;
 * WebKit sends none, so there the page is asked for its stamp first, and a
 * page that does not answer keeps the secrets last remembered (a refusal too
 * many, never one too few).
 */
export const holdsTypedSecret = async (state: PageState, text: string): Promise<boolean> => {
  if (state.send === undefined) await typedSecretsOfDocument(state)
  const secrets = [...new Set([...rememberedSecrets(state), ...state.runSecrets])]
  return secrets.length > 0 && holdsFolded(text, secrets)
}

/**
 * `text` and `secrets` compared case aside (Unicode default case folding, as
 * near as upper- then lower-casing comes): a check that refuses a model's
 * text reads it so; hiding keeps the exact case.
 */
const caseFolded = (value: string): string => value.normalize('NFC').toUpperCase().toLowerCase()

/**
 * Whether `text` holds one of `secrets`, found as hiding finds it, as written
 * or case aside: folding is contextual for a few letters (a final sigma), so
 * a value written in its own case is matched as written too.
 */
const holdsFolded = (text: string, secrets: readonly string[]): boolean => {
  if (hideSecretsIn(text, secrets) !== text) return true
  const folded = caseFolded(text)
  return hideSecretsIn(folded, secrets.map(caseFolded)) !== folded
}

/**
 * The actions a model played in the run whose arguments hold `secret`, each
 * text sought as {@link hideTypedSecrets} seeks a secret, in the spellings an
 * address gives it ({@link textsWrittenIn}).
 */
export const writtenHolding = (state: PageState, secret: string): readonly number[] =>
  state.written
    .filter(({ written }) => textsWrittenIn(written).some((text) => holdsFolded(text, [secret])))
    .map(({ step }) => step)

/**
 * The page's title, address and outline as the page script reads them, or
 * `undefined` when the page does not answer. The secrets typed on this
 * document go only to it, known by its stamp: another document forgets them
 * and is outlined with its marked fields alone.
 */
const readOutline = async (
  state: PageState,
  at: string | undefined,
  maxChars: number
): Promise<OutlineRead | undefined> => {
  const secrets = await secretsOfThisDocument(state)
  if (secrets === undefined) return undefined
  if (secrets.length > 0 && state.secretsDocument !== undefined) {
    const read = await evaluateAt<OutlineRead | null>(
      state,
      at,
      outlineCall('outlineOn', state.secretsDocument, secrets, maxChars, ownTextsOf(state))
    )
    if (read !== null) return read
    forgetPageSecrets(state)
  }
  return evaluateAt<OutlineRead>(state, at, outlineCall('outline', maxChars))
}

/** A field's line, `<role> "<name>" = "<value>"`: the value is the last quoted text. */
const FIELD_LINE = /^(.* = )"(.*)"$/

/**
 * One line of an outline, every typed secret hidden, except the value of a
 * field still holding one of the engine's own plain texts (as the page
 * script quotes it, cut to 120 characters): the reader knows it already.
 */
const hideOutlineLine = (line: string, own: readonly string[], secrets: readonly string[]) => {
  const field = FIELD_LINE.exec(line)
  const value = field?.[2]
  if (field === null || value === undefined || !own.some((text) => text.slice(0, 120) === value))
    return hideSecretsIn(line, secrets)
  return `${hideSecretsIn(field[1] ?? '', secrets)}"${value}"`
}

/** On WebKit, how long the browser may take to establish which page is outlined. */
const OUTLINE_SETTLE_MS = 5000

/** The page's outline, headed by its title and address, every typed secret hidden. */
export const outlinePage = async (state: PageState, maxChars: number): Promise<string> => {
  await assertNotSealedEntry(state)
  const read = await readOutline(
    state,
    await assertOnAllowedPage(state, OUTLINE_SETTLE_MS),
    maxChars
  )
  await assertOnAllowedPage(state, OUTLINE_SETTLE_MS)
  const body = read?.body ?? ''
  const text = `Page title: ${read?.title ?? ''}\nAddress: ${read?.href ?? state.view.url}\n${body === '' ? '(the page shows nothing yet)' : body}`
  const secrets = rememberedSecrets(state)
  if (secrets.length === 0) return text
  const own = ownTextsOf(state)
  return text
    .split('\n')
    .map((line) => hideOutlineLine(line, own, secrets))
    .join('\n')
}

/** The kind of the one element `target` names (fails as a click would when there is not one). */
export const probeElement = async (
  state: PageState,
  target: BrowserLocator,
  timeoutMs: number
): Promise<BrowserElementKind> => {
  const match = await findOne(state, target, { timeoutMs })
  return kindOfElement(match.tag, match.type)
}

/**
 * Whether a key pressed on `target` (or on the focused element when it names
 * none) lands in a field holding a secret: one the engine marked when it typed
 * one, or whose value holds a secret remembered for the page. The value read
 * back is compared here and held for this comparison only.
 */
export const keyLandsOnSecret = async (
  state: PageState,
  target: BrowserLocator | undefined,
  timeoutMs: number
): Promise<boolean> => {
  await assertNotSealedEntry(state)
  if (target === undefined) {
    if ((await evaluate<boolean>(state, pageCall('focusAsTarget'))) !== true) return false
  } else {
    await findOne(state, target, { timeoutMs })
  }
  const read = await evaluate<unknown>(state, pageCall('secretState'))
  if (typeof read !== 'object' || read === null) return true
  const { marked, value } = read as { readonly marked?: unknown; readonly value?: unknown }
  if (marked === true) return true
  const secrets = rememberedSecrets(state)
  return typeof value === 'string' && secrets.length > 0 && hideSecretsIn(value, secrets) !== value
}
