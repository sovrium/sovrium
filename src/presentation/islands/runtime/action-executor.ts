/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Shared client-side action executor (Consoles-as-Config CAP-3 — 3a core path).
 *
 * The one place an island dispatches a config `type: 'fetch'` action. Built as a
 * reusable seam so the data-table row-action column, the record-drawer / detail
 * buttons, bulk actions, AND the dashboard's bespoke operate gestures (GDPR
 * erase / cancel, …) all speak the SAME operate contract instead of each
 * re-implementing a credentialed fetch + envelope read.
 *
 * Core-mutate behaviour (the `fetch` mode, default):
 *  - optional `confirm`/`confirmMessage` gate — abort the operation when declined;
 *  - `fetch(url, { method, credentials: 'include', body })` to the action's
 *    ARBITRARY target path (unrestricted — `/api/admin/*`, the Better-Auth
 *    `/api/auth/admin/*` plugin, the public `/api/buckets/*`, …);
 *  - decide success/error per `responseEnvelope` (non-Sovrium body tolerance);
 *  - render the matching `onSuccess` / `onError` toast (injected, so this module
 *    stays decoupled from any one island's toast helper);
 *  - return `{ ok, status, body }` so a caller that needs the response (e.g. the
 *    GDPR erase, which reads `scheduledErasureAt`) can build state from it.
 *
 * The credentialed-fetch + envelope discipline mirrors
 * `../hooks/use-system-source-fetch.ts` (CAP-1/CAP-2 read path) on the WRITE side.
 *
 * Beyond the default `fetch`, three browser-driven modes are handled (CAP-3b):
 *  - `navigate`: drive the browser to `url` (`window.location.assign`) — for a
 *    server response that paints the browser directly (a CSV export at
 *    `?format=csv` returned with `Content-Disposition`). No fetch, no toast.
 *  - `download`: trigger a native file download of `url` (an `<a download>` click,
 *    named by `filename`) — for a binary object such as a bucket file or the GDPR
 *    archive. No fetch, no toast.
 *  - `oauth`: a fetch-THEN-redirect round-trip (distinct from `navigate`, which
 *    goes STRAIGHT to a static `url`): credentialed-fetch the authorize `url` (a
 *    server endpoint that returns the provider consent URL as DATA in its JSON
 *    body), read the destination from the body at `redirectKey` (default `url`),
 *    and `window.location.assign` it so the provider's consent flow begins — for
 *    a connection `authorize`. `callbackPath` is the provider's registered
 *    redirect_uri (config metadata) with no client navigation of its own.
 *
 * ALL modes resolve `$record.<field>` references in the target `url` (and, for
 * `download`, in `filename`) against an injected `record` context, so a row-bound
 * action (a data-table actions column over `…/files/$record.key`) targets the
 * clicked row's object. A mode that REQUESTS its `url` (`fetch`, `download`,
 * `oauth`) fills each value into it as one value, on the site the config wrote
 * (`sendableAddress`); one that cannot be requests nothing and fails. The default `fetch` mode additionally resolves the SAME
 * `$record.<field>` references in each string value of the JSON `body`, so a
 * confirm-gated row mutate (the directory's ban / set-role POST
 * `{ userId: '$record.id', role: '$record.role' }`) carries the clicked row's
 * identity into the request payload as well as the url. When an action's url
 * holds no `$record.` reference the url pass is a no-op, so sharing it across
 * every mode leaves those actions unchanged.
 *
 * `$record.` runs one way — values INTO the request. The return leg is
 * `$response.<dot.path>`, resolved in an `onSuccess.status.message` against the
 * JSON body that action's own request came back with, so a value only the SERVER
 * could produce can be shown once, where the operator is looking. It is the one
 * slot here that READS a response rather than writing to a request.
 */

import { runSuccessOutcome } from './action-outcome'
import { MUTATION_ID_HEADER, announceWrite, sendMutationId } from './automation-press-headers'
import { performNavigate, performDownload } from './fetch-action-dispatch-modes'
import {
  evaluateFetchEnvelope,
  renderActionToast,
  applyFetchSuccessEffects,
  buildRequestInit,
  emptyBody,
  fetchSuccessExit,
  settleErrorStatus,
} from './fetch-action-effects'
import { followAddress } from './follow-address'
import { sendableAddress } from './request-address'
import { exitOutcome, type SuccessExit } from './success-exit'
import type { FetchActionResult, ExecuteFetchActionOptions } from './fetch-action-effects'
import type { FetchAction } from '@/domain/models/app/pages/components/action'

/**
 * Fallback confirm copy when `confirm` is set without a `confirmMessage`.
 *
 * ENGLISH on purpose, and it must stay equal to the `en` entry of
 * `confirmGate.message` in `domain/models/app/languages/translation-resolver.ts` — the same
 * invariant `CONFIRM_AFFIRM_LABEL_FALLBACK` documents in
 * `domain/models/app/pages/confirm-gate-labels.ts`. This was hard-coded French while the
 * gate's Confirm/Cancel buttons around it resolved to English, so an app of any
 * language got a French question above two English buttons: the exact
 * two-disagreeing-fallback-chains bug that helper exists to prevent, fixed for
 * the buttons but never for the prompt.
 */
const DEFAULT_CONFIRM_MESSAGE = 'Confirm this action?'

/**
 * The headers a write of this site is sent with: a fresh mutation id, the
 * page's own from the moment it is sent (`page-write-state.ts`), so its own
 * change events are known as the page's even when one arrives before the
 * answer. None for a read, and none for another site, which would have to
 * allow the header first.
 */
function writeHeaders(method: string, url: string): Readonly<Record<string, string>> {
  if (method === 'GET' || new URL(url, location.href).origin !== location.origin) return {}
  return { [MUTATION_ID_HEADER]: sendMutationId() }
}

/** Confirm gate used outside a DOM (SSR / tests) — always proceeds. */
const ALWAYS_CONFIRM = (): boolean => true

/** The default confirm gate (`window.confirm`); always confirms outside a DOM. */
function resolveConfirm(options: ExecuteFetchActionOptions): (message: string) => boolean {
  if (options.confirm) return options.confirm
  if (typeof window !== 'undefined') return window.confirm.bind(window)
  return ALWAYS_CONFIRM
}

/** Whether the action clears its `confirm` gate (no gate, or the gate confirmed). */
function passesConfirmGate(action: FetchAction, options: ExecuteFetchActionOptions): boolean {
  if (!action.confirm) return true
  return resolveConfirm(options)(action.confirmMessage ?? DEFAULT_CONFIRM_MESSAGE)
}

/** Run the credentialed request, evaluate the envelope, and toast the outcome. */
async function performFetchAction(
  action: FetchAction,
  options: ExecuteFetchActionOptions
): Promise<FetchActionResult> {
  const envelope = action.responseEnvelope ?? 'sovrium'
  // Resolve `$record.<field>` in the target url against the injected row record,
  // each value as one value (`sendableAddress`). When the url holds no `$record.`
  // reference this is a no-op, so the operate actions whose ids ride the body,
  // or whose url is already built, are left unchanged.
  // A Retry runs the request again, past the gate it already cleared.
  const again = () => void performFetchAction(action, options)
  try {
    // An address that cannot be requested fails as an unreachable server does.
    const url = await sendableAddress(action.url, options.record)
    const sent = writeHeaders(action.method ?? 'GET', url)
    const res = await fetch(url, buildRequestInit(action, options.record, sent))
    const body = await res.json().catch(emptyBody)
    // An address the request returned on no origin the action lists is a failure.
    const exit = fetchSuccessExit(action.onSuccess, body, options.record)
    const answered = evaluateFetchEnvelope(envelope, res.status, body)
    const ok = answered && exit !== 'refused'
    const result = { ok, status: res.status, body }
    const { onSuccess } = action
    announceWrite(sent, ok && onSuccess?.reload !== true && res)
    if (ok) runFetchSuccess(action, body, exit, options)
    else renderActionToast(action.onError, options, again, result)
    return result
  } catch {
    renderActionToast(action.onError, options, again)
    return { ok: false, status: 0, body: undefined }
  }
}

/**
 * A success, in the one order every page action follows (`action-outcome.ts`):
 * the toast, then `status`/`refetch` (and `reload`, which decode keeps apart
 * from the rest), then the caller's own effect, then `close`, then `navigate`.
 * The parsed body travels into the effects so a `status.message` or a
 * `navigate` can quote a `$response.<field>` of what came back.
 */
function runFetchSuccess(
  action: FetchAction,
  body: unknown,
  exit: Exclude<SuccessExit, 'refused'>,
  options: ExecuteFetchActionOptions
): void {
  const { onSuccess } = action
  runSuccessOutcome(options.origin, {
    toast:
      options.successToast === undefined
        ? () => renderActionToast(onSuccess, options)
        : () => options.successToast?.(body),
    effects: () => {
      applyFetchSuccessEffects(onSuccess, body, options.origin)
      options.successEffects?.()
    },
    close: onSuccess?.close,
    ...exitOutcome(exit),
  })
}

/** Default `redirectKey` — the authorize body field the consent URL is read from. */
const DEFAULT_REDIRECT_KEY = 'url'

/**
 * Read the OAuth redirect destination from the authorize response body at
 * `redirectKey` (default `'url'`). Returns `undefined` when the body is not an
 * object or the named field is absent / non-string.
 */
function readRedirectDestination(
  body: unknown,
  redirectKey: string | undefined
): string | undefined {
  if (typeof body !== 'object' || !body) return undefined
  const value = (body as Record<string, unknown>)[redirectKey ?? DEFAULT_REDIRECT_KEY]
  return typeof value === 'string' ? value : undefined
}

/**
 * Initiate an OAuth authorize round-trip — a fetch-THEN-redirect gesture,
 * distinct from `navigate` (which drives the browser STRAIGHT to a static
 * `url`). The client credentialed-fetches the authorize `url` (a server
 * endpoint that returns the provider consent URL as DATA in its JSON body),
 * reads that URL from the body at `redirectKey` (default `url`), then follows
 * it (`followAddress`, the safe-web-address check) so the provider's consent
 * flow begins. The
 * action's `callbackPath` is the provider's registered redirect_uri (config
 * metadata only — no client navigation of its own). The url's `$record.<field>`
 * references are resolved against the injected row record, each as one value
 * (`sendableAddress`), so a row-bound authorize targets the clicked row's record. Unless
 * the url names its own `returnTo`, the current page is sent as one, so the
 * callback lands back where the gesture started under any console mount.
 */
async function performOauth(
  action: FetchAction,
  options: ExecuteFetchActionOptions
): Promise<FetchActionResult> {
  try {
    // An address that cannot be requested fails as an unreachable server does.
    const url = new URL(await sendableAddress(action.url, options.record), location.href)
    const query = url.searchParams
    if (!query.has('returnTo')) query.set('returnTo', location.pathname + location.search)
    const res = await fetch(url, buildRequestInit(action, options.record))
    const body = await res.json().catch(emptyBody)
    if (!res.ok) return { ok: false, status: res.status, body }
    // The consent address is read off a response body, so it is followed only
    // when it is a safe web address (an external `https` provider page is
    // legitimate here); a refused one fails the action instead.
    const destination = readRedirectDestination(body, action.redirectKey)
    const followed = destination !== undefined && followAddress(destination)
    return { ok: followed, status: res.status, body }
  } catch {
    return { ok: false, status: 0, body: undefined }
  }
}

/**
 * Dispatch a config `fetch` action. The default `fetch` mode runs the
 * credentialed core-mutate request; `navigate` / `download` / `oauth` drive the
 * browser directly (`oauth` fetches an authorize endpoint first, then redirects
 * to the URL it returns). Returns `undefined` only when the action is gated off
 * by a declined confirm.
 */
export async function executeFetchAction(
  action: FetchAction,
  options: ExecuteFetchActionOptions = {}
): Promise<FetchActionResult | undefined> {
  // Confirm gate (applies to every mode): abort silently when declined.
  if (!passesConfirmGate(action, options)) return undefined
  const mode = action.mode ?? 'fetch'
  const run = MODES[mode]
  // Any future unhandled mode: no-op.
  if (run === undefined) return undefined
  const result = await run(action, options)
  // Every mode that answers settles its inline failure alert the same way. Its
  // Retry runs the same action again, past the confirmation already given.
  const again = () => void executeFetchAction(action, { ...options, confirm: () => true })
  // An `oauth` refusal, unreachable server or refused destination shows
  // `onError` exactly as the default mode reports its own failure.
  if (mode === 'oauth' && !result.ok) renderActionToast(action.onError, options, again, result)
  settleErrorStatus(action, result, options.retry ?? again, options.record)
  return result
}

/** The dispatch of each mode. */
const MODES: Readonly<
  Record<
    NonNullable<FetchAction['mode']>,
    (
      action: FetchAction,
      options: ExecuteFetchActionOptions
    ) => FetchActionResult | Promise<FetchActionResult>
  >
> = {
  fetch: performFetchAction,
  navigate: performNavigate,
  download: performDownload,
  oauth: performOauth,
}
