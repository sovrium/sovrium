/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { messageOf, StepError, withDeadline } from './browser-cdp'
import { addressRefusal, describeAddressRefusal } from './browser-host-guard'
import { resolvedAddressRefusal } from './browser-host-resolution'
import { actOnAllowedPage, assertOnAllowedPage } from './browser-page-address'
import { documentStamp, evaluate } from './browser-page-evaluate'
import {
  assertPinnedDocument,
  committedOrigin,
  currentEntryId,
  describeLocator,
  findOne,
  settle,
  throwGuardEvents,
  typedSecretsOfDocument,
} from './browser-page-find'
import { pageCall, pageCallOf } from './browser-page-inputs-runtime'
import { withTypedSecret, type PageState } from './browser-page-state'
import type { PageMatch } from './browser-page-runtime'
import type { BrowserLocator, BrowserUploadFile } from '@/application/ports/services/browser-driver'

/**
 * The steps that act on the page ([internal ref] D6). Every pointer input is a
 * native click at the element's centre — the page sees a trusted event — and
 * every one is followed by a settle, then by the guard's verdict on what the
 * input led to.
 */

/**
 * Click at a point, bounded, then wait for what it started. On WebKit the page
 * is held to `allowedHosts` right before the click, whenever its element was
 * found: a click a person approved is checked when it is made.
 */
export const clickAt = async (
  state: PageState,
  point: { readonly x: number; readonly y: number },
  timeoutMs: number
): Promise<void> => {
  await assertOnAllowedPage(state, timeoutMs)
  await withDeadline(state.view.click(point.x, point.y), timeoutMs, 'the click')
  await settle(state, timeoutMs)
  throwGuardEvents(state)
}

/** Refuse `url` as a `goto` does, before the browser moves (see {@link gotoPage}). */
export const assertAddressOpenable = async (state: PageState, url: string): Promise<void> => {
  if (!/^https?:/i.test(url.trim())) {
    const scheme = /^\s*([a-z][a-z0-9+.-]*):/i.exec(url)?.[1]
    throw new StepError(
      'host_not_allowed',
      `host_not_allowed: a goto opens http and https addresses only, and this one ${scheme === undefined ? 'has no scheme' : `is a ${scheme.toLowerCase()}: address`}`
    )
  }
  const refusal = addressRefusal(url, state.allowedHosts) ?? (await resolvedAddressRefusal(url))
  if (refusal !== undefined) {
    throw new StepError('host_not_allowed', describeAddressRefusal(refusal, state.allowedHosts))
  }
}

/**
 * Open a page. A host off `allowedHosts`, a private address, a host name that
 * resolves to one, or an address that is not `http(s)` is refused before the
 * browser moves.
 *
 * The scheme check is not redundant with the guard: a `data:` or `blob:`
 * document is not a network response, so it is never re-served with the
 * browser policy, and a window or WebSocket it opens is outside this view's
 * request interception. A templated `goto` filled from trigger data must not
 * be able to name one.
 */
export const gotoPage = async (state: PageState, url: string, timeoutMs: number): Promise<void> => {
  await assertAddressOpenable(state, url)
  state.refused = undefined
  state.notDocument = undefined
  const explained = (error: unknown): string =>
    state.egress?.explain(url, messageOf(error)) ?? messageOf(error)
  // Also seen where no request is intercepted (WebKit): the address the step opens.
  state.requested = [...state.requested, url]
  try {
    await withDeadline(state.view.navigate(url), timeoutMs, `opening ${url}`)
  } catch (error) {
    throwGuardEvents(state)
    throw error instanceof StepError
      ? error
      : new StepError('step_failed', `${url} could not be opened: ${explained(error)}`)
  }
  await settle(state, timeoutMs)
  throwGuardEvents(state)
}

export const clickElement = async (
  state: PageState,
  target: BrowserLocator,
  timeoutMs: number
): Promise<void> => {
  const point = await findClickPoint(state, target, timeoutMs)
  await clickAt(state, point, timeoutMs)
}

/** Where a click on `target` lands, once the element shows uncovered. */
export const findClickPoint = async (
  state: PageState,
  target: BrowserLocator,
  timeoutMs: number
): Promise<{ readonly x: number; readonly y: number }> =>
  (await findOne(state, target, { timeoutMs, uncovered: true })).point

/** The input kinds a person fills by picking a value: typed digits would land in segments. */
const PICKED_KINDS: ReadonlySet<string> = new Set([
  'time',
  'date',
  'datetime-local',
  'month',
  'week',
])

/** A field to fill, and what with. */
interface FillInput {
  readonly target: BrowserLocator
  readonly text: string
  readonly sensitive: boolean
  readonly secretParts?: readonly string[]
  readonly timeoutMs: number
}

/**
 * Clear the field the click landed on; a credential's field is marked first,
 * so a picture covers it. A credential is remembered once its field is marked,
 * with the document it is typed on, so a value that is never typed is never
 * handed to the page: the whole value, and each secret part of it that it
 * holds, so the page showing a part alone is covered too. A field that cannot
 * be marked fails the step untyped.
 */
const prepareField = async (
  state: PageState,
  input: Omit<FillInput, 'timeoutMs'>
): Promise<void> => {
  if (input.sensitive) state.sensitiveFilled = true
  const marked = await evaluate<string>(state, pageCall('clearTarget', input.sensitive))
  if (!input.sensitive) return
  const typed = marked === undefined ? undefined : await typedSecretsOfDocument(state)
  if (typed === undefined) {
    // The field carries no mark, so no picture would cover it: nothing is typed.
    throw new StepError(
      'step_failed',
      `${describeLocator(input.target)} did not answer when it was prepared for a credential, so the credential was not typed`
    )
  }
  const parts = (input.secretParts ?? []).filter((part) => input.text.includes(part))
  const values = [input.text, ...parts]
  state.typedSecrets = values.reduce((secrets, value) => withTypedSecret(secrets, value), typed)
  state.runSecrets = values.reduce(
    (secrets, value) => withTypedSecret(secrets, value),
    state.runSecrets
  )
  state.secretsOrigin = await committedOrigin(state)
  if (state.gate.policy !== undefined) await rememberSealedEntry(state)
  // From here the value may reach the document: what a model is shown of it ends (the seal).
  state.seal = 'open'
}

/**
 * Remember the history entry of the document an agent types a secret into,
 * so going back to it later in the run never shows it to the model. An entry
 * the browser cannot name fails the step untyped.
 */
const rememberSealedEntry = async (state: PageState): Promise<void> => {
  const entry = await currentEntryId(state)
  if (entry === undefined) {
    throw new StepError(
      'step_failed',
      'the page did not say which page of its history it is, so the credential was not typed'
    )
  }
  if (!state.sealedEntries.includes(entry)) state.sealedEntries = [...state.sealedEntries, entry]
}

/** What the page read back from the field it filled: a field's value, or an element's drawn text. */
interface FilledRead {
  readonly field: boolean
  readonly read: string
}

const isFilledRead = (value: unknown): value is FilledRead =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as Partial<FilledRead>).field === 'boolean' &&
  typeof (value as Partial<FilledRead>).read === 'string'

/** Whitespace runs collapsed and the ends trimmed, as a drawn text is compared. */
const collapsed = (text: string): string => text.replace(/\s+/g, ' ').trim()

/**
 * Whether the field kept `text`, compared here, never in the page. The page
 * is asked for its stamp first: a stamp other than `typedOn`, the one read
 * before the typing, is another document (or a page answering in place of
 * the page script), and it is not checked. On the same document the value is
 * read back and compared here; it is held for this comparison only.
 */
const fieldKept = async (
  state: PageState,
  text: string,
  typedOn: string | undefined
): Promise<boolean> => {
  if (typedOn === undefined || (await documentStamp(state)) !== typedOn) return true
  const filled = await evaluate<unknown>(state, pageCall('filledValueOn', typedOn))
  if (!isFilledRead(filled)) return true
  return filled.field ? filled.read === text : collapsed(filled.read) === collapsed(text)
}

/**
 * Put `text` in the field: set on a date or time field, typed in any other.
 * On WebKit both are done by the script that finds the page at the address
 * just checked, and only on the document stamped `foundOn`, the one the field
 * was found on: another holds no such field, so the step fails. `insertText`
 * is the editing command the native typing runs too, so the page sees the same
 * trusted input events either way.
 */
const enterText = async (
  state: PageState,
  match: PageMatch,
  { target, text, timeoutMs }: Pick<FillInput, 'target' | 'text' | 'timeoutMs'>,
  foundOn: string | undefined
): Promise<void> => {
  const picked = match.tag === 'INPUT' && PICKED_KINDS.has(match.type ?? '')
  if (state.send === undefined) {
    const how = picked ? 'assignValue' : 'insertText'
    const put = pageCallOf('putOn', foundOn ?? '', how, text)
    if ((await actOnAllowedPage<unknown>(state, put, timeoutMs, timeoutMs)) === null) {
      throw new StepError(
        'step_failed',
        `the page changed when ${describeLocator(target)} was clicked to be filled, so nothing was typed`
      )
    }
  } else if (picked) {
    await actOnAllowedPage(state, pageCallOf('assignValue', text), timeoutMs)
  } else {
    await withDeadline(state.view.type(text), timeoutMs, 'typing')
  }
}

/**
 * Click into a field, clear it, then type `text` — or, on a date or time
 * field, set it as picking a value does. The field is then read back and
 * compared with `text` on the engine's side (see {@link fieldKept}): a field
 * that does not hold it fails the step, and so does, on WebKit, a page that
 * became another one before the typing. The text is never logged, returned,
 * repeated in the error, or handed to the page for the check.
 */
export const fillField = async (state: PageState, input: FillInput): Promise<void> => {
  const match = await findOne(state, input.target, {
    timeoutMs: input.timeoutMs,
    uncovered: true,
  })
  const foundOn = state.send === undefined ? await documentStamp(state) : undefined
  await assertOnAllowedPage(state, input.timeoutMs)
  await withDeadline(state.view.click(match.point.x, match.point.y), input.timeoutMs, 'the click')
  await prepareField(state, input)
  const typedOn = await documentStamp(state)
  if (input.sensitive && typedOn !== state.secretsDocument) {
    // The credential is remembered on the document its field was marked on: another one
    // would get it in a field no picture covers.
    throw new StepError(
      'step_failed',
      `the page changed after ${describeLocator(input.target)} was prepared for a credential, so the credential was not typed`
    )
  }
  // A kept element is typed into only on the document it was found on, checked last before typing.
  if (input.target.pinned !== undefined) assertPinnedDocument(state)
  await enterText(state, match, input, foundOn)
  if (!(await fieldKept(state, input.text, typedOn))) {
    throw new StepError(
      'step_failed',
      `${describeLocator(input.target)} does not hold the value given after it was filled: the field may keep fewer characters, or reformat what is typed`
    )
  }
  if (!input.sensitive && typedOn !== undefined) await rememberOwnText(state, input.text, typedOn)
}

/**
 * Remember a plain text the field kept as the engine's own, on the document
 * stamped `typedOn`: while the field holds exactly it, a model reading the
 * page sees it as typed, and it never joins a run of fields a secret is
 * sought in. A credential is never remembered so.
 */
const rememberOwnText = async (state: PageState, text: string, typedOn: string): Promise<void> => {
  if ((await evaluate<boolean>(state, pageCall('markOwnOn', typedOn))) !== true) return
  const kept = state.ownDocument === typedOn ? state.ownTexts : []
  state.ownTexts = kept.includes(text) ? kept : [...kept, text]
  state.ownDocument = typedOn
}

export const selectOption = async (
  state: PageState,
  target: BrowserLocator,
  option: string,
  timeoutMs: number
): Promise<void> => {
  await findOne(state, target, { timeoutMs })
  const result = await actOnAllowedPage<{ ok: boolean; options: string[] }>(
    state,
    pageCallOf('selectOption', option),
    timeoutMs
  )
  if (result?.ok === true) return
  throw new StepError(
    'step_failed',
    `${describeLocator(target)} has no option "${option}"; its options are: ${(result?.options ?? []).map((o) => `"${o}"`).join(', ')}`
  )
}

/** Leave a box in `checked` state: clicked when it is not, set directly if a click did not do it. */
export const checkBox = async (
  state: PageState,
  target: BrowserLocator,
  checked: boolean,
  timeoutMs: number
): Promise<void> => {
  const match = await findOne(state, target, { timeoutMs })
  if ((await evaluate<boolean>(state, pageCall('isChecked'))) === checked) return
  if (!match.point.obscured) await clickAt(state, match.point, timeoutMs)
  if ((await evaluate<boolean>(state, pageCall('isChecked'))) === checked) return
  await actOnAllowedPage(state, pageCallOf('setChecked', checked), timeoutMs)
}

/**
 * Attach files to a file field through `DataTransfer` — on both backends, so a
 * remote browser gets the bytes and not a path it cannot read ([internal ref] D6).
 */
export const uploadFiles = async (
  state: PageState,
  target: BrowserLocator,
  files: readonly BrowserUploadFile[],
  timeoutMs: number
): Promise<void> => {
  await findOne(state, target, { timeoutMs, hidden: true })
  const payload = files.map((file) => ({
    name: file.name,
    type: file.contentType,
    data: Buffer.from(file.bytes).toString('base64'),
  }))
  const attached = await actOnAllowedPage<number>(
    state,
    pageCallOf('attachFiles', payload),
    timeoutMs
  )
  if (attached !== files.length) {
    throw new StepError('step_failed', `${describeLocator(target)} did not accept the file(s)`)
  }
}

const MODIFIERS: ReadonlySet<string> = new Set(['Shift', 'Control', 'Alt', 'Meta'])

/** `Control+A` → the key `a` with the `Control` modifier. */
const parseKey = (
  key: string
): { readonly key: string; readonly modifiers: Bun.WebView.Modifier[] } => {
  const parts = key.split('+').filter((part) => part !== '')
  const last = parts.at(-1) ?? key
  const modifiers = parts.slice(0, -1).filter((part) => MODIFIERS.has(part))
  return {
    key: last.length === 1 && modifiers.length > 0 ? last.toLowerCase() : last,
    modifiers: modifiers as Bun.WebView.Modifier[],
  }
}

export const pressKey = async (
  state: PageState,
  key: string,
  target: BrowserLocator | undefined,
  timeoutMs: number
): Promise<void> => {
  if (target !== undefined) {
    await findOne(state, target, { timeoutMs })
    await evaluate(state, pageCall('focusTarget'))
  }
  const parsed = parseKey(key)
  await assertOnAllowedPage(state, timeoutMs)
  await withDeadline(
    state.view.press(
      parsed.key,
      parsed.modifiers.length > 0 ? { modifiers: parsed.modifiers } : {}
    ),
    timeoutMs,
    `the key ${key}`
  )
  await settle(state, timeoutMs)
  throwGuardEvents(state)
}
