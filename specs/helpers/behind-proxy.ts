/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { request as httpRequest } from 'node:http'
import type { Page } from '@playwright/test'

/**
 * READ A PAGE THE WAY A REVERSE PROXY DELIVERS IT.
 *
 * Every production deployment of Sovrium sits behind something — a platform's router,
 * Caddy, nginx, a load balancer. That hop changes exactly one thing the running server
 * can observe about a request: the `Host` it was addressed to is the PUBLIC name
 * (`sovrium.com`), not the socket the process is listening on. `X-Forwarded-Proto:
 * https` rides along, because TLS ended at the edge.
 *
 * The E2E fixture never produces that request. It talks to the listener at
 * `http://127.0.0.1:<port>`, so the request's own URL and the listener are the
 * same address — and any server-side code that re-derives "where am I?" from
 * the incoming URL happens to be right, locally and only locally.
 *
 * This helper sends the request a proxy would forward: TCP to the real
 * listener, `Host` naming a public origin. The origin is under `.invalid`
 * (RFC 2606), which is guaranteed never to resolve — so if the server tries to
 * reach ITSELF through the name it was addressed by, the attempt fails loudly
 * and deterministically instead of depending on the test host's DNS.
 *
 * ─── WHY NOT `page.request.get(url, { headers: { host } })` ───────────────
 *
 * Custom headers on `page.request` can make a spec silently lose its session: the same
 * authenticated call with one extra header may answer 401, which would turn an
 * authenticated reproduction into an anonymous one and make its failure mean something
 * else entirely. A raw `node:http` request makes every identity header explicit
 * instead:
 *
 *   - the session COOKIES, copied from the browser context the fixture's
 *     `signIn` wrote them into;
 *   - the `User-Agent` the session was CREATED under, read back from
 *     `/api/auth/get-session` rather than guessed — the auth middleware binds a
 *     session to its user agent and resolves no session under another one.
 *
 * So the one variable between this request and the fixture's ordinary ones is
 * the address the request claims to have been sent to.
 *
 * `postBehindProxy` sends the same proxied request as a POST with a JSON body
 * and headers the caller chooses (an OAuth bearer token, for instance). It
 * borrows nothing from a browser session, because a token request has none.
 */

/** A public origin that can never resolve — the name a proxy would forward. */
export const UNREACHABLE_PUBLIC_HOST = 'console.sovrium-proxy.invalid'

export interface BehindProxyOptions {
  /**
   * The `Host` the request claims. Defaults to {@link UNREACHABLE_PUBLIC_HOST};
   * pass the listener's own `host` to keep the address honest and vary only
   * the identity.
   */
  readonly publicHost?: string
  /**
   * Override the `User-Agent` instead of borrowing the one the session was
   * created under — a caller whose cookie is valid but whose session BINDING
   * is not.
   */
  readonly userAgent?: string
}

export interface BehindProxyResponse {
  readonly status: number
  /**
   * The response headers, names in lower case. A header sent more than once
   * (`set-cookie`) is joined with `, `.
   */
  readonly headers: Readonly<Record<string, string>>
  readonly body: string
}

/**
 * The headers a TLS-terminating proxy adds when it forwards a request for
 * `publicHost`: the public `Host`, and the scheme and host the client used.
 */
const forwardedHeadersOf = (publicHost: string): Readonly<Record<string, string>> => ({
  host: publicHost,
  'x-forwarded-proto': 'https',
  'x-forwarded-host': publicHost,
})

/**
 * Send ONE raw request to the listener at `origin`, with exactly `headers`
 * (no default the caller did not write), and read the whole answer. Both
 * exported helpers go through it, so the proxied request has one shape.
 */
interface RawRequest {
  readonly origin: string
  readonly path: string
  readonly method: 'GET' | 'POST'
  readonly headers: Readonly<Record<string, string>>
  readonly body?: string
}

const sendRaw = ({
  origin,
  path,
  method,
  headers,
  body,
}: RawRequest): Promise<BehindProxyResponse> => {
  const target = new URL(path, origin)
  const payload = body === undefined ? undefined : Buffer.from(body, 'utf8')
  return new Promise<BehindProxyResponse>((resolve, reject) => {
    const outgoing = httpRequest(
      {
        hostname: target.hostname,
        port: target.port,
        path: `${target.pathname}${target.search}`,
        method,
        headers:
          payload === undefined
            ? headers
            : { ...headers, 'content-length': String(payload.byteLength) },
      },
      (incoming) => {
        const chunks: Buffer[] = []
        incoming.on('data', (chunk: Buffer) => chunks.push(chunk))
        incoming.on('end', () =>
          resolve({
            status: incoming.statusCode ?? 0,
            headers: Object.fromEntries(
              Object.entries(incoming.headers).flatMap(([name, value]) =>
                value === undefined ? [] : [[name, Array.isArray(value) ? value.join(', ') : value]]
              )
            ),
            body: Buffer.concat(chunks).toString('utf8'),
          })
        )
        incoming.on('error', reject)
      }
    )
    outgoing.on('error', reject)
    if (payload !== undefined) outgoing.write(payload)
    outgoing.end()
  })
}

/**
 * GET `path` on the server at `origin`, as a reverse proxy in front of it would
 * forward the request of the signed-in caller held by `page`.
 *
 * `origin` is the fixture server's own origin (`http://127.0.0.1:<port>`) —
 * where the bytes are actually SENT. The `Host` header is what the request
 * CLAIMS it was sent to.
 */
export const getBehindProxy = async (
  page: Page,
  origin: string,
  path: string,
  options: BehindProxyOptions = {}
): Promise<BehindProxyResponse> => {
  const publicHost = options.publicHost ?? UNREACHABLE_PUBLIC_HOST
  const cookies = await page.context().cookies(origin)
  const cookieHeader = cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; ')

  // The user agent the session is bound to, as the server recorded it.
  const sessionResponse = await page.request.get('/api/auth/get-session')
  const sessionBody = (await sessionResponse.json()) as {
    readonly session?: { readonly userAgent?: string | null }
  } | null
  const userAgent = options.userAgent ?? sessionBody?.session?.userAgent ?? ''

  return sendRaw({
    origin,
    path,
    method: 'GET',
    headers: {
      ...forwardedHeadersOf(publicHost),
      cookie: cookieHeader,
      'user-agent': userAgent,
      accept: 'text/html',
    },
  })
}

export interface PostBehindProxyOptions {
  /**
   * The `Host` the request claims, also sent as `X-Forwarded-Host`. Defaults
   * to {@link UNREACHABLE_PUBLIC_HOST}. To match a server booted with
   * `BASE_URL: 'https://app.example'`, pass `new URL(baseUrl).host`.
   */
  readonly publicHost?: string
  /**
   * The JSON body. A string is sent as it is; anything else goes through
   * `JSON.stringify`. Leave it out to send no body.
   */
  readonly json?: unknown
  /**
   * Extra request headers, for instance `authorization: 'Bearer <token>'`,
   * `accept: 'application/json, text/event-stream'` or
   * `'mcp-protocol-version': '2025-06-18'`. Names are matched in lower case,
   * and a header given here replaces the helper's own (`content-type`,
   * `host`, `x-forwarded-*`).
   *
   * No cookie and no user agent are added: a bearer request carries no
   * session, so the caller's identity is only what these headers say.
   */
  readonly headers?: Readonly<Record<string, string>>
}

/**
 * POST `path` on the server at `origin`, as a reverse proxy in front of it
 * would forward it: TCP to the real listener, `Host` naming the public origin,
 * `X-Forwarded-Proto: https`.
 *
 * Built for token-authenticated calls (the `/mcp` endpoint with an OAuth
 * bearer token), where a server that rebuilds its own address from the
 * request URL calls the public name instead of itself. Unlike
 * {@link getBehindProxy} it needs no `page`: nothing is borrowed from a
 * browser session.
 */
export const postBehindProxy = (
  origin: string,
  path: string,
  options: PostBehindProxyOptions = {}
): Promise<BehindProxyResponse> => {
  const publicHost = options.publicHost ?? UNREACHABLE_PUBLIC_HOST
  const body =
    options.json === undefined
      ? undefined
      : typeof options.json === 'string'
        ? options.json
        : JSON.stringify(options.json)
  const callerHeaders = Object.fromEntries(
    Object.entries(options.headers ?? {}).map(([name, value]) => [name.toLowerCase(), value])
  )
  return sendRaw({
    origin,
    path,
    method: 'POST',
    headers: {
      ...forwardedHeadersOf(publicHost),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...callerHeaders,
    },
    body,
  })
}
