/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the listener's idle guard (`request-idle-guard.ts`) answers and says
 * when it cuts a request: its timings against Bun's own timeout, the `503` it
 * writes in the handler's place (the busy page for a page load), the one log
 * line, and the error it reports.
 */

import { MAX_SILENT_ANSWER_SECONDS } from '@/domain/models/process-env/server-lifecycle'
import { isPageLoad } from '@/infrastructure/server/admission-classes'
import { serviceUnavailableBody } from '@/infrastructure/server/api-error-envelope'
import { busyPageFor, refusedAddressOf } from '@/infrastructure/server/busy-page'
import type { BusyPageSpeaker } from '@/domain/models/app/languages/busy-page-words-service'

/**
 * How far past the deadline Bun's own timeout is set. Bun counts timeouts in
 * four-second ticks and fires between `(k - 1) * 4` and `k * 4` seconds after
 * arming, `k = floor((seconds + 3) / 4)`; eight seconds keeps its earliest
 * close at least four seconds after the deadline, for every guard value.
 */
export const BACKSTOP_MARGIN_SECONDS = 8

/** The largest timeout Bun accepts on a socket. */
export const BUN_MAX_TIMEOUT_SECONDS = 255

/**
 * The latest deadline Bun's capped backstop still leaves room for: 255 s fires
 * no earlier than 252 s, so a guard above 251 s is answered at 251 s.
 */
const MAX_DEADLINE_SECONDS = MAX_SILENT_ANSWER_SECONDS

/** When the server answers in the handler's place, and when Bun closes anyway. */
export interface IdleGuardTimings {
  /** Milliseconds of silence after which the server answers `503`. */
  readonly deadlineMs: number
  /** The per-request timeout handed to Bun, the backstop. */
  readonly backstopSeconds: number
  /** The `Retry-After` value of the `503`, in whole seconds. */
  readonly retryAfterSeconds: number
}

/** The deadline, the backstop and the `Retry-After` of a guard of `guardSeconds`. */
export const idleGuardTimings = (guardSeconds: number): IdleGuardTimings => ({
  deadlineMs: Math.min(guardSeconds, MAX_DEADLINE_SECONDS) * 1000,
  backstopSeconds: Math.min(BUN_MAX_TIMEOUT_SECONDS, guardSeconds + BACKSTOP_MARGIN_SECONDS),
  retryAfterSeconds: guardSeconds,
})

/**
 * The one line a cut request leaves in the engine log. `answered` is the status
 * the server wrote in the handler's place, or `undefined` when Bun had already
 * closed the connection. The time stated is never below the limit that fired:
 * the timer cannot fire early, and a figure under it would contradict it. A
 * cut by the body ceiling (`bodyCeilingMs`) names `API_TIMEOUT_MS`, the limit
 * that fired, rather than the idle guard, so the operator widens the right one.
 */
export const idleCutMessage = (cut: {
  readonly method: string
  readonly path: string
  readonly elapsedMs: number
  readonly guardSeconds: number
  readonly answered: number | undefined
  readonly bodyCeilingMs?: number | undefined
}): string => {
  const { method, path, elapsedMs, guardSeconds, answered, bodyCeilingMs } = cut
  const outcome =
    answered === undefined ? 'connection closed before an answer' : `answered ${String(answered)}`
  if (bodyCeilingMs !== undefined) {
    const elapsed = String(Math.round(Math.max(elapsedMs, bodyCeilingMs)))
    return `[server] request cut after ${elapsed} ms: its body had not arrived within API_TIMEOUT_MS (${String(bodyCeilingMs / 1000)} s), ${outcome}: ${method} ${path} (raise API_TIMEOUT_MS)`
  }
  const { deadlineMs } = idleGuardTimings(guardSeconds)
  const elapsed = String(Math.round(Math.max(elapsedMs, deadlineMs)))
  return `[server] request cut after ${elapsed} ms by the ${String(deadlineMs / 1000)} s idle guard, ${outcome}: ${method} ${path} (raise SOVRIUM_REQUEST_IDLE_TIMEOUT_S)`
}

/** The message of the `503` body: fixed, with nothing of the handler in it. */
export const IDLE_CUT_ANSWER_MESSAGE =
  'The server did not answer this request in time. Try again later.'

/**
 * The `503` the server answers in `request`'s handler's place: a page load is
 * answered the busy page the admission line shows (the same for any address,
 * in the words `speaker` picks from the address's language segment, the
 * remembered choice and `Accept-Language`), anything
 * else the API error envelope.
 */
export const idleCutResponse = (
  guardSeconds: number,
  request: Request,
  speaker?: BusyPageSpeaker
): Response => {
  const seconds = idleGuardTimings(guardSeconds).retryAfterSeconds
  // The rest of the body is never read: the socket closes as soon as the answer is written.
  const closing = { Connection: 'close' }
  const url = refusedAddressOf(request.url)
  if (isPageLoad(request.method, url.pathname)) {
    const words = speaker?.({
      path: url.pathname,
      cookie: request.headers.get('cookie'),
      acceptLanguage: request.headers.get('accept-language'),
    })
    const page = busyPageFor(url, request.headers.get('cookie'), seconds, words)
    return new Response(page.html, {
      status: 503,
      headers: { ...page.headers, ...closing, 'Content-Type': 'text/html; charset=UTF-8' },
    })
  }
  return Response.json(serviceUnavailableBody(IDLE_CUT_ANSWER_MESSAGE), {
    status: 503,
    headers: { 'Retry-After': String(seconds), ...closing },
  })
}

/**
 * The error a cut is reported as: it names the limit that fired (the idle
 * guard, or `API_TIMEOUT_MS` for a body that had not arrived), the method and
 * the route.
 */
export const idleCutError = (
  method: string,
  path: string,
  guardSeconds: number,
  bodyCeilingMs?: number
): Error =>
  Object.assign(
    new Error(
      bodyCeilingMs === undefined
        ? `Request cut by the ${String(idleGuardTimings(guardSeconds).deadlineMs / 1000)} s idle guard: ${method} ${path}`
        : `Request body not received within API_TIMEOUT_MS (${String(bodyCeilingMs / 1000)} s): ${method} ${path}`
    ),
    { name: 'RequestIdleCut' }
  )
