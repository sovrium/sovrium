/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { eventData, stringField, type CdpSend } from './browser-cdp'
import {
  decideRequest,
  servedHeaders,
  type AddressRefusal,
  type GuardDecision,
} from './browser-host-guard'
import { resolvedAddressRefusal, resolvedConnectableHosts } from './browser-host-resolution'
import { networkLockdownSource } from './browser-network-lockdown-runtime'
import { followGestureNavigations, narrowCarry, type PendingCarry } from './browser-page-carry'
import { answerDialogs } from './browser-page-dialogs'
import { failRequest, gateRequest } from './browser-page-gate'
import { gatesSends } from './browser-send-gate'
import type { TypedSince } from './browser-send-gate'
import type {
  BrowserDialog,
  BrowserSend,
  BrowserSendGate,
} from '@/application/ports/services/browser-driver'

/**
 * What a browser session knows about its page while it runs, and the CDP
 * listeners that keep it current on Chrome ([internal ref] D3, D4, D6).
 *
 * The listeners are attached BEFORE the first navigation: an unanswered
 * `alert` wedges every later input and evaluation (measured), so the dialog
 * handler is not optional, and a request that pauses with nobody to answer it
 * never completes.
 */

/** The mutable state of one page. Mutable on purpose: event streams write it. */
export interface PageState {
  readonly view: Bun.WebView
  /** The CDP queue — `undefined` on WebKit, which has none. */
  readonly send: CdpSend | undefined
  readonly allowedHosts: readonly string[]
  mainFrameId: string | undefined
  topOrigin: string | undefined
  /** The top frame is loading a document. */
  loading: boolean
  /** Dialogs answered since the last step read them. */
  dialogs: readonly BrowserDialog[]
  /** The addresses the page requested since the run last read them, top frame or not. */
  requested: readonly string[]
  /** A top-frame navigation the guard refused, since the last step read it. */
  refused: AddressRefusal | undefined
  /** A top-frame response that was a file rather than a page, since the last step read it. */
  notDocument: string | undefined
  /** A field of the current top document was filled with a sensitive value: a picture of it needs its covers. */
  sensitiveFilled: boolean
  /**
   * The sensitive values typed into the current top document, so a picture of
   * it covers every field and text that holds one. Never logged or returned.
   */
  typedSecrets: readonly string[]
  /**
   * The stamp of the document `typedSecrets` were typed on. On WebKit no event
   * says a new document came, so the page is asked for its stamp before any
   * value is handed to it, and a document with another stamp gets none.
   */
  secretsDocument: string | undefined
  /**
   * The plain texts the engine typed into fields of the document stamped
   * `ownDocument`, each kept by its field: a field still holding one is the
   * reader's own text, never searched for a secret.
   */
  ownTexts: readonly string[]
  ownDocument: string | undefined
  /** Each played model call's arguments by action number, for the run: never logged or returned. */
  written: readonly { readonly step: number; readonly written: unknown }[]
  /**
   * The origin of the document `typedSecrets` were typed on, as the browser
   * committed it (its frame tree), never as a request or the page says it.
   */
  secretsOrigin: string | undefined
  /**
   * The secrets typed on the page a gesture of the engine left for this one
   * (a click, a key or a fill that followed a link or sent a form): hidden
   * here as if typed here, never exempting a send, forgotten when this page
   * is left. Handed to the page script only when the browser says this page
   * has `carriedFrom`, the origin of the one they were typed on.
   */
  carriedSecrets: readonly string[]
  carriedFrom: string | undefined
  /**
   * Every sensitive value typed in the run, on any document: a model's call
   * holding one is not played. Never logged or returned.
   */
  runSecrets: readonly string[]
  /**
   * Whether a secret was typed into a document since the engine last asked
   * (`open`), and whether that document has gone since (`left`).
   */
  seal: 'none' | 'open' | 'left'
  /** On WebKit, the last address of the list the page was proven to stand at. */
  provenAddress: string | undefined
  /** How many top documents committed since the session opened: a new one counts one more. */
  documents: number
  /** The count of {@link documents} when the elements of a typing turn were kept, if any are. */
  pinnedDocument: number | undefined
  /**
   * The history entries (Chrome's ids) of every document an agent typed a
   * secret into: one shown again by going back in history is never read nor
   * acted on by a model.
   */
  sealedEntries: readonly number[]
  /** When the top frame last asked for a new document, in epoch milliseconds. */
  navigationRequestedAt: number
  /** An input of the engine is being played, so a navigation it requests is its gesture's. */
  inputInFlight: boolean
  /** What the navigation the current gesture requested carries to the next document. */
  pendingCarry: PendingCarry | undefined
  closed: boolean
  /** The submission gate; its policy is `undefined` when nothing is gated. */
  readonly gate: SendGateState
}

/** A send held unanswered in the browser, with what continuing it needs. */
export interface HeldSend extends BrowserSend {
  readonly requestId: string
  readonly topDocument: boolean
}

/** What the submission gate keeps. Mutable on purpose: the request stream writes it. */
export interface SendGateState {
  readonly policy: BrowserSendGate | undefined
  /** The gesture in flight; `exempt` is settled by its first send. */
  gesture: { exempt: boolean | undefined } | undefined
  typed: TypedSince
  held: readonly HeldSend[]
  refused: readonly BrowserSend[]
  heldBack: readonly BrowserSend[]
  /** Requests a person released, so a 307/308 of one follows its release. */
  released: ReadonlySet<string>
}

/** A fresh page state. */
export const newPageState = (
  view: Bun.WebView,
  send: CdpSend | undefined,
  allowedHosts: readonly string[],
  policy?: BrowserSendGate
): PageState => ({
  view,
  send,
  allowedHosts,
  mainFrameId: undefined,
  topOrigin: undefined,
  loading: false,
  dialogs: [],
  requested: [],
  refused: undefined,
  notDocument: undefined,
  sensitiveFilled: false,
  typedSecrets: [],
  secretsDocument: undefined,
  ownTexts: [],
  written: [],
  ownDocument: undefined,
  secretsOrigin: undefined,
  carriedSecrets: [],
  carriedFrom: undefined,
  runSecrets: [],
  seal: 'none',
  provenAddress: undefined,
  documents: 0,
  pinnedDocument: undefined,
  sealedEntries: [],
  navigationRequestedAt: 0,
  inputInFlight: false,
  pendingCarry: undefined,
  closed: false,
  gate: {
    policy,
    gesture: undefined,
    typed: { secret: 0, plain: 0 },
    held: [],
    refused: [],
    heldBack: [],
    released: new Set(),
  },
})

/**
 * The shortest sensitive value a picture looks for in the page's fields and
 * text, counted once its whitespace and invisible characters are removed (the
 * page script compares values that way). Three characters keep a card's
 * security code in reach; one or two would match most of any page's text and
 * paint the picture over. A shorter value is still covered in the field it
 * was typed into, while that field keeps its mark.
 */
export const SHORTEST_SOUGHT_SECRET = 3

/** A value as the page script compares it: Unicode form NFC, no whitespace or zero-width character. */
const flattenedSecret = (value: string): string =>
  value.normalize('NFC').replace(/[\s\u200B-\u200D\uFEFF]/g, '')

/** The typed secrets with `value` added: once, and only when it is long enough to look for. */
export const withTypedSecret = (secrets: readonly string[], value: string): readonly string[] =>
  flattenedSecret(value).length < SHORTEST_SOUGHT_SECRET || secrets.includes(value)
    ? secrets
    : [...secrets, value]

/** Follow whether the top frame is loading a document. */
const followLoading = (state: PageState): void => {
  state.view.addEventListener('Page.frameStartedLoading', (event: Event) => {
    if (stringField(eventData(event), 'frameId') === state.mainFrameId) state.loading = true
  })
  state.view.addEventListener('Page.frameStoppedLoading', (event: Event) => {
    if (stringField(eventData(event), 'frameId') === state.mainFrameId) state.loading = false
  })
  // A new top document: no field of it was filled yet, and what was typed on
  // the last one no longer exempts anything. Chrome clears every script
  // context only when the top frame commits a new document; Bun keeps
  // `Page.frameNavigated` to itself, so that event never reaches a listener.
  state.view.addEventListener('Runtime.executionContextsCleared', () => {
    const carry = state.pendingCarry
    state.documents += 1
    if (state.seal === 'open') state.seal = 'left'
    forgetPageSecrets(state)
    state.carriedSecrets = carry?.secrets ?? []
    state.carriedFrom = carry?.from
    state.sensitiveFilled = false
    state.gate.typed = { secret: 0, plain: 0 }
  })
  followGestureNavigations(state)
}

/** Forget every secret remembered for the page: typed on it or carried onto it. */
export const forgetPageSecrets = (state: PageState): void => {
  state.typedSecrets = []
  state.secretsDocument = undefined
  state.ownTexts = []
  state.ownDocument = undefined
  state.secretsOrigin = undefined
  state.carriedSecrets = []
  state.carriedFrom = undefined
}

/** A paused request, as the guard and the gate read it. */
export interface Paused {
  readonly requestId: string
  readonly method: string
  readonly redirectedRequestId: string | undefined
  readonly url: string
  readonly resourceType: string
  readonly frameId: string | undefined
  readonly status: number | undefined
  readonly headers: readonly { readonly name: string; readonly value: string }[]
  /** The body sent, when Chrome hands it over; `hasBody` when it sent one, read or not. */
  readonly body: string | undefined
  readonly hasBody: boolean
}

const pausedOf = (event: Event): Paused | undefined => {
  const data = eventData(event)
  const request = data['request'] as Readonly<Record<string, unknown>> | undefined
  const requestId = stringField(data, 'requestId')
  const url = stringField(request, 'url')
  if (requestId === undefined || url === undefined) return undefined
  const status = data['responseStatusCode']
  const headers = Array.isArray(data['responseHeaders'])
    ? (data['responseHeaders'] as { readonly name: string; readonly value: string }[])
    : []
  return {
    requestId,
    method: stringField(request, 'method') ?? 'GET',
    redirectedRequestId: stringField(data, 'redirectedRequestId'),
    url,
    resourceType: stringField(data, 'resourceType') ?? '',
    frameId: stringField(data, 'frameId'),
    status: typeof status === 'number' ? status : undefined,
    headers,
    body: stringField(request, 'postData'),
    hasBody: request?.['hasPostData'] === true || stringField(request, 'postData') !== undefined,
  }
}

/**
 * Re-serve a document with the browser policy added; a body that cannot be read
 * is failed. The policy lists only the allowed hosts whose names resolve to no
 * private address, judged afresh for every document.
 */
const serveDocument = async (state: PageState, send: CdpSend, paused: Paused): Promise<void> => {
  const sockets = !gatesSends(state.gate.policy)
  const connectable = await resolvedConnectableHosts(state.allowedHosts)
  const { body, base64Encoded } = await send<{ body: string; base64Encoded: boolean }>(
    'Fetch.getResponseBody',
    { requestId: paused.requestId }
  )
  await send('Fetch.fulfillRequest', {
    requestId: paused.requestId,
    responseCode: paused.status,
    responseHeaders: servedHeaders(paused.headers, connectable, { sockets }),
    body: base64Encoded ? body : Buffer.from(body).toString('base64'),
  })
}

/** Record what a step must hear about a request the guard refused. */
const recordRefusal = (
  state: PageState,
  decision: GuardDecision,
  paused: Paused,
  topFrame: boolean
): void => {
  if (decision.kind === 'not-document' && decision.topFrame) state.notDocument = paused.url
  const topDocument = topFrame && paused.resourceType === 'Document'
  if (decision.kind === 'fail' && decision.refusal !== undefined && topDocument) {
    state.refused = decision.refusal
  }
}

/**
 * A request the spelling rules let through is refused when its host name
 * resolves to a private address. Only the request stage is judged: a
 * response's request already went through it.
 */
const resolvedDecision = async (
  paused: Paused,
  decision: GuardDecision
): Promise<GuardDecision> => {
  if (decision.kind !== 'continue' || paused.status !== undefined) return decision
  const refusal = await resolvedAddressRefusal(paused.url)
  return refusal === undefined ? decision : { kind: 'fail', refusal }
}

/** Answer one paused request, recording what a step must hear about. */
const answerPaused = async (state: PageState, send: CdpSend, paused: Paused): Promise<void> => {
  const topFrame = paused.frameId === undefined || paused.frameId === state.mainFrameId
  const decision = await resolvedDecision(
    paused,
    decideRequest(paused, {
      allowedHosts: state.allowedHosts,
      mainFrameId: state.mainFrameId,
      topOrigin: state.topOrigin,
    })
  )
  if (decision.kind === 'continue') {
    if (paused.status === undefined) state.requested = [...state.requested, paused.url]
    if (paused.status !== undefined) {
      await send('Fetch.continueRequest', { requestId: paused.requestId })
      return
    }
    const topDocument = topFrame && paused.resourceType === 'Document'
    if (topDocument) narrowCarry(state, paused)
    await gateRequest(state, send, paused, topDocument)
    return
  }
  if (decision.kind === 'serve') {
    // Not a swallow: a document that cannot be served is failed like a blocked request,
    // so the page reports it instead of waiting on a request nobody answers.
    await serveDocument(state, send, paused).catch(() => failRequest(send, paused.requestId))
    return
  }
  recordRefusal(state, decision, paused, topFrame)
  await failRequest(send, paused.requestId)
}

/** Decide every request the page makes, before Chrome resolves a name or opens a socket. */
const guardRequests = (state: PageState, send: CdpSend): void => {
  state.view.addEventListener('Fetch.requestPaused', (event: Event) => {
    const paused = pausedOf(event)
    if (paused === undefined) return
    // A view closed mid-request rejects here; there is nothing left to answer.
    void answerPaused(state, send, paused).catch(() => undefined)
  })
}

/** Attach every Chrome listener a session needs. */
export const attachChromeListeners = (state: PageState, send: CdpSend): void => {
  answerDialogs(state, send)
  followLoading(state)
  guardRequests(state, send)
}

/** The CDP domains and the interception a Chrome session turns on, after its first navigation. */
export const enableChromeGuard = async (state: PageState, send: CdpSend): Promise<void> => {
  await send('Page.enable')
  const tree = await send<{ frameTree: { frame: { id: string } } }>('Page.getFrameTree')
  state.mainFrameId = tree.frameTree.frame.id
  await send('Page.addScriptToEvaluateOnNewDocument', {
    source: networkLockdownSource,
    runImmediately: true,
  })
  await send('Fetch.enable', {
    patterns: [
      { urlPattern: '*', requestStage: 'Request' },
      { urlPattern: '*', resourceType: 'Document', requestStage: 'Response' },
    ],
  })
}
