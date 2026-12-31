/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The local proxy every `--url` scan goes through.
 *
 * ## Why every URL scan is proxied
 *
 * A Sovrium server started with `NODE_ENV` unset — `sovrium start`,
 * `bun run app:template <slug>`, with or without `--watch` — serves the dev
 * live-reload pair: a `<script src="/assets/dev-reload.js">` on every page,
 * which opens an `EventSource` on `/__sovrium_dev/reload`. That SSE response
 * never closes, so puppeteer's `networkidle0` never arrives and Impeccable's
 * navigation times out (see `design-review-outcome.ts` for how that timeout is
 * classified).
 *
 * The proxy answers every `/__sovrium_dev/*` request with **204 No Content**.
 * An `EventSource` that receives a 204 fails the connection and does NOT
 * reconnect (the HTML living standard's rule for 204), so the page goes quiet
 * and settles. Everything else is forwarded verbatim. It is the default
 * because there is no Sovrium page on which the reload stream is part of what
 * a design review should see.
 *
 * ## `--cookie`
 *
 * Impeccable cannot sign in, so a gated page scanned directly is the sign-in
 * page it redirects to. `--cookie '<name>=<value>; …'` is appended to the
 * `Cookie` header of every forwarded request, so a signed-in page can be
 * scanned. A public page should be scanned WITHOUT it: a signed-in session can
 * redirect a public route elsewhere.
 *
 * ## Effect usage
 *
 * The listening server is a scoped resource: acquired with
 * `Effect.acquireRelease`, stopped on every exit path of the enclosing scope.
 * Each forwarded request carries an `AbortSignal.timeout`.
 */

import * as Effect from 'effect/Effect'

/** The dev-only route namespace a Sovrium server mounts when `NODE_ENV` is unset. */
export const DEV_ROUTE_PREFIX = '/__sovrium_dev/'

/**
 * Per-request upstream deadline. Long enough for a cold SSR render of a heavy
 * page, short enough that one wedged upstream request cannot outlive the
 * scanner's own 30 s navigation budget by much.
 */
const UPSTREAM_TIMEOUT_MS = 45_000

export interface ProxyOptions {
  /** Origin of the server being scanned, e.g. `http://localhost:5002`. */
  readonly upstreamOrigin: string
  /** Extra `Cookie` header content, appended to whatever the browser sends. */
  readonly cookie?: string
  /**
   * Called with the upstream status of every forwarded request, keyed by its
   * path + query. The runner reads the scanned document's status off it: a page
   * that answered 4xx/5xx was not the page anyone meant to review.
   */
  readonly onStatus?: (pathAndQuery: string, status: number) => void
}

export const isDevRoute = (pathname: string): boolean => pathname.startsWith(DEV_ROUTE_PREFIX)

/**
 * The URL the scanner is pointed at: the original path, query, hash and
 * credentials, on the proxy's origin. Credentials are kept because Impeccable
 * turns them into an `Authorization` header scoped to the scanned origin, and
 * the proxy forwards that header.
 */
export function proxiedScanUrl(original: string, proxyOrigin: string): string {
  const url = new URL(original)
  const proxy = new URL(proxyOrigin)
  url.protocol = proxy.protocol
  url.hostname = proxy.hostname
  url.port = proxy.port
  return url.href
}

/** Merge the browser's own cookies with the injected ones. */
export function mergeCookieHeader(browser: string | null, injected: string | undefined): string {
  return [browser, injected]
    .filter((part) => part !== null && part !== undefined && part !== '')
    .join('; ')
}

/**
 * A `Location` on the upstream origin is rewritten onto the proxy's, so a
 * redirect keeps the browser inside the proxy; any other location is left as is.
 */
export function rewriteLocation(
  location: string,
  upstreamOrigin: string,
  proxyOrigin: string
): string {
  return location.startsWith(upstreamOrigin)
    ? `${proxyOrigin}${location.slice(upstreamOrigin.length)}`
    : location
}

/**
 * A copy of `headers` without the named ones (lower-case). Built by filtering
 * rather than by `Headers.delete`, whose name the Drizzle lint rule reads as an
 * unguarded table delete. Iteration yields each `set-cookie` separately, so a
 * multi-cookie response survives the copy.
 */
export function copyHeadersWithout(headers: Headers, names: readonly string[]): Headers {
  return new Headers([...headers].filter(([name]) => !names.includes(name.toLowerCase())))
}

/** Forward one request, or answer a dev route with 204. Never throws: an upstream failure is a 502. */
export async function forwardRequest(request: Request, options: ProxyOptions): Promise<Response> {
  const incoming = new URL(request.url)
  if (isDevRoute(incoming.pathname)) return new Response(null, { status: 204 })

  // Bun's fetch decompresses the body it hands back, so the upstream encoding
  // must not be advertised downstream; asking for identity keeps the two honest.
  const headers = copyHeadersWithout(request.headers, ['host', 'accept-encoding'])
  const cookie = mergeCookieHeader(headers.get('cookie'), options.cookie)
  if (cookie !== '') headers.set('cookie', cookie)

  const hasBody = request.method !== 'GET' && request.method !== 'HEAD'
  try {
    const upstream = await fetch(
      `${options.upstreamOrigin}${incoming.pathname}${incoming.search}`,
      {
        method: request.method,
        headers,
        body: hasBody ? await request.arrayBuffer() : undefined,
        redirect: 'manual',
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      }
    )
    options.onStatus?.(`${incoming.pathname}${incoming.search}`, upstream.status)
    const out = copyHeadersWithout(upstream.headers, ['content-encoding', 'content-length'])
    const location = out.get('location')
    if (location !== null) {
      out.set('location', rewriteLocation(location, options.upstreamOrigin, incoming.origin))
    }
    return new Response(upstream.body, {
      status: upstream.status,
      statusText: upstream.statusText,
      headers: out,
    })
  } catch (cause) {
    options.onStatus?.(`${incoming.pathname}${incoming.search}`, 502)
    return new Response(`design-review proxy: upstream request failed: ${String(cause)}`, {
      status: 502,
    })
  }
}

/**
 * Start the proxy on a free loopback port for the lifetime of the enclosing scope.
 * `documentStatus(pathAndQuery)` answers the FIRST upstream status seen for that
 * path — the navigation's own response, before any redirect it issued.
 */
export const acquireScanProxy = (options: Omit<ProxyOptions, 'onStatus'>) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const statuses = new Map<string, number>()
      const server = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        // Bun's default, spelled out because it is load-bearing: any OTHER
        // long-lived stream a page opens (a realtime SSE feed) is cut after 10 s
        // of silence, so the page reaches network idle and is scanned rather than
        // timing out. Only the dev routes are answered outright.
        idleTimeout: 10,
        fetch: (request) =>
          forwardRequest(request, {
            ...options,
            onStatus: (key, status) => {
              if (!statuses.has(key)) statuses.set(key, status)
            },
          }),
      })
      return {
        server,
        origin: `http://127.0.0.1:${server.port}`,
        documentStatus: (pathAndQuery: string): number | undefined => statuses.get(pathAndQuery),
      }
    }),
    // effect-promise: total -- `stop(true)` closes the listener and open connections; it has no rejection path
    ({ server }) => Effect.promise(() => server.stop(true))
  )
