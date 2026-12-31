/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Take the page off a server before that server is stopped.
 *
 * `startServerWithSchema` may be called again inside one test: it boots the
 * replacement on a new port, then stops the outgoing server. The page is
 * usually still showing a console page of the OUTGOING server at that moment,
 * with its islands still hydrating. Once that server is gone, the page's
 * remaining chunk imports fail, and the island loader answers a failed chunk
 * import the way it answers a stale deploy: it reloads the document, once
 * (`src/presentation/islands/runtime/stale-chunk-reload.ts`). That reload is a
 * navigation the page starts on its own, and when it lands inside the test's
 * next `page.goto` it cancels it — `net::ERR_ABORTED`, under load only, since
 * the outgoing page must still be loading chunks when its server stops.
 *
 * Moving the page off the outgoing server while that server is still up ends
 * that document, its pending imports and its timers, so nothing of it is left
 * to navigate after the server goes. A page that is not on the outgoing server
 * (never navigated, already blank, on another origin) is left alone.
 *
 * WHERE it is parked matters as much as leaving. When the replacement server is
 * already up, the page is parked on that server's health document: a real
 * origin, so a step that reads `localStorage`, sets a cookie from
 * `page.url()` or evaluates script before its next `goto` keeps working — and
 * now acts on the server it is about to talk to rather than on a dead one.
 * `about:blank` is the fallback for when no replacement is up yet
 * (`stopPreviousFirst`): its opaque origin refuses storage access.
 */

/** The slice of a Playwright `Page` this module needs; a fake suffices in a unit test. */
export interface DetachablePage {
  readonly url: () => string
  readonly isClosed: () => boolean
  readonly goto: (url: string, options?: { readonly waitUntil?: 'commit' }) => Promise<unknown>
}

const BLANK = 'about:blank'

/**
 * How many times the move is tried. Each attempt is checked
 * by reading where the page ended up, not by trusting the call: the outgoing
 * page may start a navigation of its own in the same instant, which wins the
 * race and aborts ours. A second attempt then finds a page whose document is
 * already the one that page navigated to — still on the outgoing server, and
 * still worth leaving.
 */
const ATTEMPTS = 3

/** Whether `pageUrl` is a document served by the server at `serverUrl`. */
export function isOnServer(pageUrl: string, serverUrl: string): boolean {
  if (serverUrl === '') return false
  try {
    return new URL(pageUrl).origin === new URL(serverUrl).origin
  } catch {
    return false
  }
}

/** The document a page is parked on: the replacement server's health route, else `about:blank`. */
export function parkingUrlFor(nextServerUrl: string | undefined): string {
  return nextServerUrl === undefined || nextServerUrl === ''
    ? BLANK
    : `${nextServerUrl.replace(/\/+$/, '')}/api/health`
}

/**
 * Move `page` to `parkingUrl` when it is showing a document of `serverUrl`.
 *
 * Call it BEFORE stopping that server. Returns whether the page was moved.
 * Throws when the page is still on the server after every attempt: a test
 * that carried on would race the stale document again, which is the failure
 * this exists to remove.
 */
export async function detachPageFromServer(
  page: DetachablePage,
  serverUrl: string,
  parkingUrl: string = BLANK
): Promise<boolean> {
  if (isOnServer(parkingUrl, serverUrl)) {
    throw new Error(`Cannot park the page on ${parkingUrl}: that is the server being left`)
  }
  if (page.isClosed() || !isOnServer(page.url(), serverUrl)) return false
  const failures: string[] = []
  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    try {
      await page.goto(parkingUrl, { waitUntil: 'commit' })
    } catch (error) {
      failures.push(error instanceof Error ? error.message.split('\n')[0]! : String(error))
    }
    if (page.isClosed() || !isOnServer(page.url(), serverUrl)) return true
  }
  throw new Error(
    `Could not move the page off ${serverUrl} before stopping it; still on ${page.url()}` +
      (failures.length > 0 ? ` (${failures.join('; ')})` : '')
  )
}
