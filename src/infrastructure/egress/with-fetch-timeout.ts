/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The part of `fetch` this helper calls, declared structurally: the global type
 * carries Bun-only extras (`preconnect`) that a test stub has no reason to fake.
 */
export type FetchLike = (input: RequestInfo | URL, init?: RequestInit) => Promise<Response>

/** Optional extras for {@link withFetchTimeout}. */
export interface WithFetchTimeoutOptions {
  /** The caller's own cancel signal, merged with the deadline's. */
  readonly abortSignal?: AbortSignal
  /** The `fetch` that sends the request; the global one when unset. */
  readonly fetchImpl?: FetchLike
}

/**
 * Wrap a `fetch` call with a hard timeout via `AbortController` + `setTimeout`.
 *
 * Six identical copies of this pattern were scattered across the codebase
 * (CLI updater, OAuth code exchange + refresh, webhook dispatcher, two
 * automation action handlers). Consolidating the boilerplate here removes
 * ~30 lines of duplication and ensures that `clearTimeout` always runs in
 * the `finally` block — even on the error path — without the caller having
 * to remember it.
 *
 * The timeout fires `controller.abort()` after `timeoutMs`. When that races
 * with a slow upstream, `fetch` rejects with an `AbortError`; callers
 * surface this through their own error mapping (each call site has its own
 * tagged error / discriminated union).
 *
 * Composition with `validateOutboundUrl`:
 *   const validation = validateOutboundUrl(url)
 *   if (!validation.ok) return failureFor(validation.issue)
 *   const response = await withFetchTimeout(validation.url, init, timeoutMs)
 *
 * Redirects are NOT followed unless the caller says so. `redirect` defaults
 * to `'manual'`, so a 3xx comes back as itself: `validateOutboundUrl` judged
 * the first URL only, and a followed redirect would send the request — and
 * its headers — wherever the answer points, unchecked. A caller that fetches
 * a user-influenced URL goes through `guardedFetch`, which re-checks every
 * hop; a caller whose redirects are legitimate and whose target is fixed (the
 * release download, a configured AI endpoint) passes `redirect: 'follow'`.
 *
 * A caller's own signal is not read from `init`: it is `options.abortSignal`,
 * merged with the deadline's (`AbortSignal.any`), so either one aborts the
 * request — a cancelled automation run stops its request in flight this way.
 *
 * `options.fetchImpl` swaps the `fetch` that sends the request. It exists for a
 * caller whose unit tests inject a stub `fetch` (the telemetry error reporter
 * and boot probe), so the deadline and the redirect default stay this helper's
 * even under test. Production callers leave it unset.
 */
export async function withFetchTimeout(
  input: RequestInfo | URL,
  init: Readonly<Omit<RequestInit, 'signal'>>,
  timeoutMs: number,
  options: WithFetchTimeoutOptions = {}
): Promise<Response> {
  const { abortSignal, fetchImpl } = options
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  const signal =
    abortSignal === undefined
      ? controller.signal
      : AbortSignal.any([controller.signal, abortSignal])
  const redirect = init.redirect ?? 'manual'
  try {
    // Two calls rather than `(fetchImpl ?? fetch)(…)`: the outbound request
    // census and `sovrium/require-egress-timeout` read a bare `fetch(…)` call,
    // and would lose sight of this primitive behind an alias.
    return fetchImpl === undefined
      ? await fetch(input, { ...init, redirect, signal })
      : await fetchImpl(input, { ...init, redirect, signal })
  } finally {
    clearTimeout(timer)
  }
}

/**
 * `withFetchTimeout` for a response whose BODY is the long part — a download.
 *
 * `withFetchTimeout` clears its timer as soon as the headers arrive, so a peer
 * that answers `200` and then stops sending holds the body read forever. A
 * total deadline is the wrong cure for a download: a 70 MB archive on a slow
 * link legitimately takes minutes, and a cap tight enough to catch a stall
 * would fail an honest slow connection.
 *
 * So this deadline is an INACTIVITY one: the request aborts when `stallMs`
 * passes with no progress — first while waiting for the headers, then between
 * two chunks of the body. Every chunk re-arms the timer. The body is read by
 * `read`, inside the deadline, and the timer is cleared once it settles.
 *
 * The response handed to `read` keeps the status, the headers and the final
 * `url` of the one fetched, redirects included.
 *
 * The abort errors the body stream, so `read` rejects with the same
 * `AbortError` a timed-out `withFetchTimeout` rejects with.
 */
export async function withFetchStallTimeout<T>(
  input: RequestInfo | URL,
  init: Readonly<Omit<RequestInit, 'signal'>>,
  stallMs: number,
  read: (response: Response) => Promise<T>
): Promise<T> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), stallMs)
  try {
    const response = await fetch(input, { ...init, signal: controller.signal })
    timer.refresh()
    const watched =
      response.body === null
        ? response
        : new Response(
            response.body.pipeThrough(
              new TransformStream<Uint8Array, Uint8Array>({
                transform(chunk, stream) {
                  timer.refresh()
                  stream.enqueue(chunk)
                },
              })
            ),
            { status: response.status, statusText: response.statusText, headers: response.headers }
          )
    // A constructed Response has an empty `url`; the caller judges the FINAL url
    // after redirects (an HTTPS downgrade hides there), so carry it across.
    if (watched !== response) Object.defineProperty(watched, 'url', { value: response.url })
    return await read(watched)
  } finally {
    clearTimeout(timer)
  }
}
