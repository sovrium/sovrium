/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/* eslint-disable react-refresh/only-export-components -- the 429 rule and the
   notice share one module on purpose: every module boundary an island adds is
   a row in the eager island entry's chunk graph (see the module doc). */
import { useEffect, useRef, useState, type ReactElement } from 'react'
import { MAX_READ_WAIT_S, retryAfterSeconds } from './retry-after'

/**
 * How a records read refused with 429 is told apart from a fault, and what a
 * KPI, a list or a table shows then. (`use-records-query` keeps its own copy of
 * the status rule, so the islands that page through it do not pay for the
 * notice.)
 *
 * The status travels on the thrown error's `cause`, so a widget branches on the
 * number, never on the wording of a response body. The notice lives beside the
 * rule, in one module, because every island that reads it pays for each module
 * boundary in the eager island entry.
 */

/** What a failed read carried on its `cause`: its status, and the wait a refusal named. */
const causeOf = (
  error: unknown
): { readonly status?: unknown; readonly retryAfter?: unknown } | undefined =>
  error instanceof Error ? (error.cause as { readonly status?: unknown } | undefined) : undefined

/** The HTTP status a failed read carried, when it got a response. */
const statusOf = (error: unknown): unknown => causeOf(error)?.status

/** Whether a records query was refused because its caller's read budget is spent (429). */
export const isRateLimitedRead = (error: unknown): boolean => statusOf(error) === 429

/**
 * Whether a read was refused because the caller's session has ended (401).
 * Asking again cannot succeed until the reader signs in, so it is not retried
 * either, and a console answers it by leaving for its sign-in page.
 */
export const isSessionEndedRead = (error: unknown): boolean => statusOf(error) === 401

/**
 * Whether a read was answered 404: the reader may not read it, or it is gone.
 * Asking again cannot change that answer, so no Retry is offered for it.
 */
export const isNotFoundRead = (error: unknown): boolean => statusOf(error) === 404

/**
 * Whether a read was refused as malformed (400): the reader's own search,
 * filter or sort. The same request is refused again, so no Retry is offered.
 */
export const isMalformedRead = (error: unknown): boolean => statusOf(error) === 400

/**
 * The read retry of the grid, the chart and the KPI, the same rule as the
 * query layer's default (`retryBusyOnce`), with the same reader of the wait
 * (`retry-after.ts`, seconds or a date): a read
 * the instance answered busy is asked again once, after the wait it named; a
 * read the server refused with a 4xx — a sort key it does not accept (400), a
 * session that ended (401), a reader it does not serve (404), a spent budget
 * (429) — or failed, is never asked again on its own. Retrying a refusal only
 * holds the widget in its optimistic state for the length of the backoff: a
 * header claiming a sort the server already refused, with nothing on screen
 * saying so. The widget offers its own Retry.
 */
export const retryFaultsOnly = (failureCount: number, error: unknown): boolean =>
  !failureCount &&
  statusOf(error) === 503 &&
  retryAfterSeconds(causeOf(error)?.retryAfter, MAX_READ_WAIT_S) > 0

/**
 * The notice's English words. The page-language text comes from the server
 * catalogue (`rateLimit.message`, `rateLimit.retry`) through the host island's
 * resolved strings; these are what an English page, or a host that sent none,
 * reads.
 */
const RATE_LIMITED_MESSAGE = 'Too many requests. Wait a moment, then retry.'
const RATE_LIMITED_RETRY = 'Retry'

/**
 * The page's refusal, shared by every notice on it (the islands share this
 * module): the notices shown now, each with how its widget asks again; whether
 * the refusal was announced; and its one automatic re-ask, `idle`, waiting
 * (its timer), or `asked`.
 *
 * The first refusal a notice shows starts one wait of the `Retry-After` it
 * named (seconds or a date, at least 1 s, at most {@link MAX_READ_WAIT_S});
 * when it ends, with the page shown, every notice still
 * shown asks again in the same turn, so the batched reads travel in one batch.
 * Once asked, nothing asks again on its own: the widgets drop their notice
 * while they read (a pending read, a cleared notice) and show it again if
 * refused, which is the same refusal. Only once no notice has been back for
 * {@link SETTLE_MS} (the page drew its data) does a later refusal start a new
 * wait; a page whose notices all left before the wait ended (each reader's own
 * Retry) drops that wait at once.
 */
interface Retry {
  current: () => void
}
const shown = new Set<Retry>()
let announced = false
let reask: 'idle' | 'asked' | ReturnType<typeof setTimeout> = 'idle'
let settle: ReturnType<typeof setTimeout> | undefined = undefined
const SETTLE_MS = 10_000

/** Whether this notice is the first of the page's refusal, the one announced. */
const claimAnnouncement = (): boolean => {
  const first = !announced
  announced = true
  return first
}

const askAgain = (): void => {
  if (document.hidden) {
    document.addEventListener('visibilitychange', askAgain, { once: true })
    return
  }
  reask = 'asked'
  shown.forEach((retry) => retry.current())
}

/** Show a notice of the page's refusal, starting its wait if none is out; returns its removal. */
const joinRefusal = (retry: Retry, seconds: number): (() => void) => {
  clearTimeout(settle)
  shown.add(retry)
  if (reask === 'idle') reask = setTimeout(askAgain, seconds * 1000)
  return () => {
    shown.delete(retry)
    if (shown.size > 0) return
    announced = false
    document.removeEventListener('visibilitychange', askAgain)
    if (reask === 'asked') {
      settle = setTimeout(() => {
        reask = 'idle'
      }, SETTLE_MS)
      return
    }
    if (reask !== 'idle') clearTimeout(reask)
    reask = 'idle'
  }
}

/**
 * What a KPI, a list or a table shows when its records read was refused with
 * 429: a sentence a reader understands and a Retry that asks again — never the
 * raw response body, and never "refresh the page", which would re-spend the
 * budget of every widget on it. The page asks again once on its own when the
 * wait the refusal named has passed, and the refusal is announced once per
 * page: only its first notice is an alert.
 */
export function RateLimitedNotice({
  onRetry,
  strings,
  error,
}: {
  /** Ask for the data again. */
  readonly onRetry: () => void
  /** The host island's server-resolved strings, when they differ from English. */
  readonly strings?: Readonly<Record<string, string>> | undefined
  /** The refused read, whose `cause` names the wait (`Retry-After`). */
  readonly error: unknown
}): ReactElement {
  const [alert] = useState(claimAnnouncement)
  const [seconds] = useState(
    () => retryAfterSeconds(causeOf(error)?.retryAfter, MAX_READ_WAIT_S) || 1
  )
  const retry = useRef(onRetry)
  useEffect(() => {
    retry.current = onRetry
  })
  useEffect(() => joinRefusal(retry, seconds), [seconds])
  return (
    <div
      role={alert ? 'alert' : undefined}
      className="border-warning-border bg-warning-bg text-warning-fg rounded border p-3"
    >
      <p>{strings?.['rateLimit.message'] ?? RATE_LIMITED_MESSAGE}</p>
      <button
        type="button"
        onClick={onRetry}
        className="mt-2 font-medium underline"
      >
        {strings?.['rateLimit.retry'] ?? RATE_LIMITED_RETRY}
      </button>
    </div>
  )
}
