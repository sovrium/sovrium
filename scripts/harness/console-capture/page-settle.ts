/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The request settle: when a page counts as quiet enough to shoot.
 *
 * Both the capture and the structural oracle import it from here, so the two
 * open a page the SAME way — which is the only reason their heights are
 * comparable. Trap 6 in `capture-console.ts` says why it exists.
 *
 * @see scripts/harness/console-capture/capture-console.ts — trap 6
 */

import { printStderr } from '@/infrastructure/logging/cli-output'
import type { Page } from '@playwright/test'

/**
 * Request path prefixes that must NOT count towards "the page has settled".
 *
 * Exactly one entry, and it is not a convenience: `/__sovrium_dev/reload` is
 * the live-reload SSE stream, a response that by construction never completes.
 * Counting it makes a quiet period unreachable, which is trap 6 above.
 *
 * Keep this list minimal. Every prefix added here is a class of traffic the
 * capture stops waiting for, and the whole point of settling is to wait.
 */
const SETTLE_IGNORED_PATH_PREFIXES: readonly string[] = ['/__sovrium_dev/']

/** Quiet window before a page counts as settled. Matches `networkidle`'s 500 ms. */
const SETTLE_QUIET_MS = 500

/** How often the in-flight set is sampled while waiting for that window. */
const SETTLE_POLL_MS = 50

/**
 * Ceiling on the post-load settle, independent of `--timeout`.
 *
 * Separate because the two measure different things: `--timeout` bounds one
 * navigation, this bounds the quiet-period wait that follows it. Folding them
 * together would let a single route cost 2 x `--timeout`, which across a
 * 98-route corpus is the difference between minutes and a coffee break.
 */
export const SETTLE_TIMEOUT_MS = 15_000

/**
 * Whether a request is exempt from the settle accounting (trap 6).
 *
 * Matched on the PATH, never on the whole URL, so the rule holds across
 * whatever host and port the preview happens to be on and cannot be defeated by
 * a query string. A URL that does not parse is compared as-is, which is what
 * makes a bare path like `/__sovrium_dev/reload` work too.
 *
 * The prefix must be anchored: a page legitimately serving, say,
 * `/api/proxy?to=/__sovrium_dev/reload` is ordinary traffic and the capture
 * must still wait for it.
 */
export const isIgnoredForSettle = (url: string): boolean => {
  const path = URL.canParse(url) ? new URL(url).pathname : url
  return SETTLE_IGNORED_PATH_PREFIXES.some((prefix) => path.startsWith(prefix))
}

/** The live set of requests that count towards the page being settled. */
export interface RequestTracker {
  /** URLs currently in flight, excluding the exempt ones. */
  readonly pending: () => readonly string[]
  /** Detach the listeners. Always call it, or they accumulate per capture. */
  readonly dispose: () => void
}

/**
 * Start counting in-flight requests on a page.
 *
 * MUST be attached before `goto`: a request that began while nobody was
 * listening never enters the set, so the page would read as quiet while a lazy
 * island chunk was still on the wire.
 */
export const trackRequests = (
  page: Page,
  ignore: (request: unknown) => boolean = () => false
): RequestTracker => {
  const inFlight = new Map<unknown, string>()
  const start = (request: { url: () => string }): void => {
    // `ignore`: a request the caller is HOLDING on purpose (a loading fault)
    // would otherwise keep the page from ever settling.
    if (!isIgnoredForSettle(request.url()) && !ignore(request)) inFlight.set(request, request.url())
  }
  const finish = (request: unknown): void => {
    inFlight.delete(request)
  }
  page.on('request', start)
  page.on('requestfinished', finish)
  page.on('requestfailed', finish)
  return {
    pending: () => [...inFlight.values()],
    dispose: () => {
      page.off('request', start)
      page.off('requestfinished', finish)
      page.off('requestfailed', finish)
    },
  }
}

/**
 * Wait until nothing has been in flight for {@link SETTLE_QUIET_MS}.
 *
 * This is `networkidle` reimplemented over a FILTERED request set, and the
 * filter is the whole point — see trap 6. The guarantee `networkidle` was
 * chosen for survives intact: lazy island chunks, webfonts and bound data all
 * still have to land before the shot, because they are all counted.
 *
 * Aborting the dev stream is not sufficient on its own, which is why this
 * exists rather than a one-line route rule. An `EventSource` whose connection
 * fails RECONNECTS, so the aborted stream reappears as a fresh request on a
 * cadence this script does not control — and the server advertises
 * `retry: 100` (`dev-reload.ts`), which is well under the 500 ms window. Abort
 * alone would therefore leave `networkidle` just as unreachable, for a reason
 * far harder to see than the original.
 *
 * A page that never goes quiet WARNS and proceeds rather than failing. Failing
 * would cost the whole route over one chatty endpoint, when the shot is very
 * probably fine — `document.fonts.ready` and the double-rAF still run after
 * this. Naming the open URLs is the part that matters: it is exactly the
 * diagnostic whose absence made trap 6 read as a dead preview.
 */
export const waitForSettled = async (tracker: RequestTracker, label: string): Promise<void> => {
  const deadline = Date.now() + SETTLE_TIMEOUT_MS
  let quietSince: number | undefined
  while (Date.now() < deadline) {
    if (tracker.pending().length === 0) {
      quietSince ??= Date.now()
      if (Date.now() - quietSince >= SETTLE_QUIET_MS) return
    } else {
      quietSince = undefined
    }
    await new Promise((done) => setTimeout(done, SETTLE_POLL_MS))
  }
  const open = [...new Set(tracker.pending())]
  printStderr(
    `⚠ ${label} never went quiet within ${String(SETTLE_TIMEOUT_MS)}ms — capturing anyway. ` +
      `Still in flight: ${open.slice(0, 5).join(', ')}${open.length > 5 ? ', …' : ''}`
  )
}
