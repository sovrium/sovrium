/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether the reader this document was drawn for may have changed.
 *
 * In-page navigation keeps things across clicks: the pages fetched ahead of a
 * click, the islands' query cache, and the page on screen itself. All of them
 * were fetched as whoever was signed in at the time. A sign-in, a sign-out, an
 * impersonation or a switch of organisation made from this document changes
 * who that is WITHOUT loading a new document, and from then on nothing kept may
 * be shown: the next navigation loads a full document instead.
 *
 * Every one of those changes is a request to the auth API, whichever form,
 * button or menu sent it, so no caller has to remember to announce it: the
 * click interceptor records each auth request as it leaves (every caller sends
 * through the global `fetch`), and the browser's own record of finished
 * requests (`PerformanceObserver`, `resource` entries) backs it up. A request
 * that changed nothing (a refused sign-in) only costs one full load, the safe
 * direction.
 *
 * Two more signals say the same from outside this document:
 *
 *  - another tab of the same browser changed the account: each tab announces
 *    its auth requests on the {@link ACCOUNT_CHANNEL} `BroadcastChannel` as
 *    they leave (the click interceptor does, from the first byte of the page).
 *    A channel is not storage: it holds nothing once the tabs close;
 *  - a live connection of the page was closed because the session ended
 *    (`4401`) or the reader's access changed (`4001`): the socket that saw it
 *    raises `sovrium:reader-changed` on `document` and leaves
 *    {@link READER_CHANGED_ATTRIBUTE} on the root element, so a close that came
 *    before this module loaded still counts.
 */

/**
 * The channel each tab announces its auth requests on (spelled out again in
 * the click interceptor, which cannot import this module without loading it on
 * every page).
 */
export const ACCOUNT_CHANNEL = 'sovrium-auth'

/** The event a page socket raises when it is closed with `4401` or `4001`. */
const READER_CHANGED_EVENT = 'sovrium:reader-changed'

/** The root element's mark of the same close, for a listener that arrived after it. */
const READER_CHANGED_ATTRIBUTE = 'data-reader-changed'

/**
 * The auth API's steps that change who is reading, as a path segment, and the
 * steps by which she moves to another of her customer organisations, or out of
 * one. Opening one is not told apart from listing hers by its address: the
 * session mark its answer sets says it.
 */
const ACCOUNT_STEP =
  /^\/api\/organizations\/(?:active|[^/]+\/(?:leave|close))\/?$|^\/api\/auth\/(?:[\w-]+\/)*(?:sign-(?:in|up|out)|impersonate-user|stop-impersonating|set-active|accept-invitation|delete-user|revoke-[\w-]+|verify[\w-]*|callback)(?:\/|$)/

/** Whether a request to `url` from a page on `origin` may have changed the reader. */
export function isAccountChangeRequest(url: string, origin: string): boolean {
  try {
    const parsed = new URL(url, origin)
    return parsed.origin === origin && ACCOUNT_STEP.test(parsed.pathname)
  } catch {
    return false
  }
}

/**
 * How many distinct auth addresses the click interceptor records between two
 * reads (its own `AUTH_REQUESTS_CAP`, the same number: the interceptor cannot
 * import this module without loading it on every page).
 */
export const SENT_CAP = 64

/**
 * Whether `sent`, the auth requests recorded as they left (the click
 * interceptor's set), holds an account-changing one. Empties `sent`: each
 * request is read once. A set that reached {@link SENT_CAP} may have dropped one, and
 * reads as a change: one full load is the safe direction.
 */
export function drainAccountRequests(sent: Set<string>, origin: string): boolean {
  const changed =
    sent.size >= SENT_CAP || [...sent].some((url) => isAccountChangeRequest(url, origin))
  sent.clear()
  return changed
}

/**
 * Call `onChange` once the reader of this document may have changed. Four
 * signals, read together: `sent`, the requests recorded as they left (a
 * sign-out counts from the moment it is sent, before its answer is whole); the
 * browser's record of finished requests, including those made before the
 * recording began (`buffered`) and native form posts; another tab's auth
 * requests, announced on {@link ACCOUNT_CHANNEL}; and a page socket closed with
 * `4401` or `4001`. Returns a check that reads them for the moment a click or
 * a prefetch needs the answer: the observer's callback runs later than the
 * request ends.
 */
export function watchAccountChanges(onChange: () => void, sent: Set<string>): () => void {
  const { origin } = window.location
  const channel =
    typeof BroadcastChannel === 'undefined' ? undefined : new BroadcastChannel(ACCOUNT_CHANNEL)
  if (channel !== undefined) {
    channel.onmessage = (event: MessageEvent<unknown>) => {
      if (typeof event.data === 'string' && isAccountChangeRequest(event.data, origin)) onChange()
    }
  }
  document.addEventListener(READER_CHANGED_EVENT, onChange)
  const seen = (entries: readonly PerformanceEntry[]): void => {
    const changes = entries.filter((entry) => isAccountChangeRequest(entry.name, origin))
    if (changes.length === 0) return
    // A native form post is not seen by the interceptor: tell the other tabs
    // here, by its path alone (a query may carry a one-time token).
    changes.forEach((entry) => channel?.postMessage(new URL(entry.name, origin).pathname))
    onChange()
  }
  const drain = (): void => {
    if (drainAccountRequests(sent, origin)) onChange()
    if (document.documentElement.hasAttribute(READER_CHANGED_ATTRIBUTE)) onChange()
  }
  if (typeof PerformanceObserver === 'undefined') return drain
  const observer = new PerformanceObserver((list) => seen(list.getEntries()))
  observer.observe({ type: 'resource', buffered: true })
  return () => {
    drain()
    seen(observer.takeRecords())
  }
}
