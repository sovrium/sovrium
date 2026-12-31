/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A request that carries the visitor's session cookie and changes something,
 * or opens a live subscription, is refused `403` when another site sent it.
 *
 * `SameSite=Lax` keeps the cookie off most forged requests, but not all: a
 * top-level form post, a same-site sibling domain, a `SameSite=None` cookie
 * on a deployment that lists other origins, and a WebSocket handshake (which
 * no CORS preflight ever guards) all carry it. The JSON-only guard
 * (`json-body.ts`) refuses a forged body, but a POST with no body at all, a
 * multipart form, a WebSocket or an event stream has no body to refuse. So
 * every route is judged here, at the head of the chain, before any session is
 * read or any handler runs.
 *
 * Judged: a request carrying the session cookie that is `POST`, `PUT`,
 * `PATCH` or `DELETE`, a WebSocket upgrade, a `GET` on one of the
 * event-stream subscriptions, or ANY request to an automation's webhook. A
 * `GET` is otherwise safe to let through, since it reads and changes
 * nothing; a webhook breaks that assumption, because a `GET` to one starts a
 * run, and a link on another site that a signed-in visitor follows is a
 * cross-site `GET` carrying her cookie. A function endpoint (`/fn/<path>`) is
 * judged the same way, its declared `cors` origins trusted beside the app's;
 * only a path the app declares as one is, so a page an app keeps under `/fn`
 * is judged as every other page is.
 * Refused when its `Origin` is neither trusted
 * (the app's own, an SSO provider's, one `SOVRIUM_CORS_ORIGINS` lists, each
 * exactly as written, scheme included) nor the request's own origin (the host
 * it was addressed to, over its scheme: {@link isOwnOrigin}), or, with no `Origin`, when
 * the browser marks it `Sec-Fetch-Site: cross-site`. A request with neither
 * header comes from a server or a script, not a browser acting for a visitor,
 * and is served — except a `GET` or `HEAD` to a webhook or a declared function
 * endpoint that carries the session cookie: every supported browser names one
 * of the two on a link it follows, so a cookie with no sign of its origin is
 * refused there (a call without the cookie is unaffected). The sign-in routes are judged too: Better Auth's own check,
 * which is stricter, still runs after this one, and the routes Sovrium
 * registers under `/api/auth/*` itself have no other.
 *
 * Armed on a secure posture (`isTransportRelaxed()` false), and on loopback
 * under the desktop app's marker, where every app runs on `127.0.0.1` and a
 * cookie ignores the port (`isCrossOriginGuarded`). A loopback development
 * server, where the cookie is not `Secure` either, is left alone.
 */

import { parseUrl } from '@/domain/kernel/url/parse-url'
import { isAddressedOrigin } from '@/domain/kernel/url/request-base-url'
import { hasSessionCookie } from '@/domain/models/app/auth/session-cookie'
import { isCrossOriginGuarded, isTransportRelaxed } from '@/infrastructure/process/security-posture'
import { forbidden } from '@/presentation/api/runtime/auth-helpers'
import { readRequestOriginSettings } from '@/presentation/api/runtime/request-origin'
import type { Context, MiddlewareHandler } from 'hono'

/** The methods that change state. */
const STATE_CHANGING_METHODS: ReadonlySet<string> = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])

/** The event-stream subscriptions a `GET` opens: a table's feed, presence, the app connection. */
const SUBSCRIPTION_PATH =
  /^\/api\/(?:tables\/[^/]+\/subscribe(?:\/sse)?|realtime\/(?:presence|connection))$/

/** An automation's webhook, whatever its method: every call to one starts a run. */
const WEBHOOK_PATH = /^\/api\/automations\/[^/]+\/webhook$/

/** The reading methods, which a link a visitor follows sends. */
const READING_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD'])

const isWebSocketUpgrade = (c: Context): boolean =>
  (c.req.header('upgrade') ?? '').toLowerCase() === 'websocket'

/**
 * Does this request act for the signed-in visitor in a way another site must
 * not trigger? A declared function endpoint (a webhook served at `/fn/<path>`,
 * a key of `functionOrigins`) is judged whatever its method, as a webhook is.
 */
const isJudged = (c: Context, functionOrigins: ReadonlyMap<string, readonly string[]>): boolean => {
  if (!hasSessionCookie(c.req.header('cookie'))) return false
  if (STATE_CHANGING_METHODS.has(c.req.method) || isWebSocketUpgrade(c)) return true
  if (WEBHOOK_PATH.test(c.req.path) || functionOrigins.has(c.req.path)) return true
  return c.req.method === 'GET' && SUBSCRIPTION_PATH.test(c.req.path)
}

/**
 * A cookie-carrying `GET` or `HEAD` to a webhook or a declared function
 * endpoint that names neither an `Origin` nor a `Sec-Fetch-Site`: a run would
 * start for the visitor with no sign of where the request came from. Called
 * only on a judged request, so the session cookie is already known present.
 */
const isUnmarkedRunningRead = (
  c: Context,
  functionOrigins: ReadonlyMap<string, readonly string[]>
): boolean =>
  READING_METHODS.has(c.req.method) &&
  (WEBHOOK_PATH.test(c.req.path) || functionOrigins.has(c.req.path)) &&
  c.req.header('origin') === undefined &&
  c.req.header('sec-fetch-site') === undefined

/**
 * Is `origin` the request's own origin: the host it was addressed to, over the
 * scheme `BASE_URL` declares, else the one a declared proxy forwarded, else
 * `https`; on a relaxed posture, that host over either scheme?
 */
export const isOwnOrigin = (c: Context, origin: string): boolean =>
  isAddressedOrigin(
    origin,
    (name) => c.req.header(name),
    readRequestOriginSettings(c),
    isTransportRelaxed()
  )

/**
 * The origin `BASE_URL` declares, as a browser writes it in `Origin` (scheme,
 * host and port), read per request as {@link isOwnOrigin} reads it; none when
 * `BASE_URL` is unset or not a URL.
 */
const declaredOrigins = (c: Context): readonly string[] => {
  const declared = parseUrl(readRequestOriginSettings(c).baseUrl ?? '')?.origin
  return declared === undefined || declared === 'null' ? [] : [declared]
}

/**
 * Is `origin` the app's own for a route that judges it on every posture (a
 * booking's private links, the embedded widget's turn, the signing routes):
 * the request's own origin, or the one `BASE_URL` declares exactly as written.
 * Behind a proxy that passes its own name as `Host`, the second is how the
 * app's public page is recognised. Never the `SOVRIUM_CORS_ORIGINS` or SSO
 * origins the general guard also trusts.
 */
export const isAppOwnOrigin = (c: Context, origin: string): boolean =>
  declaredOrigins(c).includes(origin) || isOwnOrigin(c, origin)

/** Did another site send this request? The signing routes ask it through {@link isCrossSiteToApp}. */
export const isCrossSite = (c: Context, trustedOrigins: readonly string[]): boolean => {
  const origin = c.req.header('origin')
  const fetchSite = c.req.header('sec-fetch-site')
  if (origin === undefined) return fetchSite === 'cross-site'
  // A same-origin form sent with `no-referrer` names its origin `null`; the
  // browser still says where it came from.
  if (origin === 'null') return fetchSite !== 'same-origin'
  return !trustedOrigins.includes(origin) && !isOwnOrigin(c, origin)
}

/**
 * Did another site send this request, judged as {@link isAppOwnOrigin} judges
 * an origin: the signing routes' test, on every posture.
 */
export const isCrossSiteToApp = (c: Context): boolean => isCrossSite(c, declaredOrigins(c))

/**
 * Whether the request is an identity provider's form post to its own
 * callback, from the one origin that callback accepts (Apple's answer to Sign
 * in with Apple): only that origin, only that path, only a `POST`.
 */
const isProviderFormPost = (c: Context, callbacks: ReadonlyMap<string, string>): boolean =>
  c.req.method === 'POST' &&
  callbacks.get(c.req.path) !== undefined &&
  callbacks.get(c.req.path) === c.req.header('origin')

/**
 * The origins trusted for this request: the app's, plus those the function
 * endpoint at its path declares (`*`, accepted only on a public endpoint whose
 * handler never reads a cookie, trusts every origin).
 */
const trustedFor = (
  c: Context,
  trustedOrigins: readonly string[],
  functionOrigins: ReadonlyMap<string, readonly string[]>
): readonly string[] | 'any' => {
  const declared = functionOrigins.get(c.req.path) ?? []
  if (declared.includes('*')) return 'any'
  return declared.length === 0 ? trustedOrigins : [...trustedOrigins, ...declared]
}

/**
 * The guard, or a pass-through when the posture is relaxed. `trustedOrigins`
 * is the app's list (`appTrustedOrigins`), normalised as `Origin` writes them;
 * `formPostCallbacks` maps a provider callback to the one origin that posts
 * to it (`formPostCallbackOrigins`); `functionOrigins` maps each function
 * endpoint's path to the origins its `cors` declares (`functionEndpointOrigins`).
 */
export const crossSiteRequestGuard = (
  trustedOrigins: readonly string[],
  formPostCallbacks: ReadonlyMap<string, string> = new Map(),
  functionOrigins: ReadonlyMap<string, readonly string[]> = new Map()
): MiddlewareHandler => {
  if (!isCrossOriginGuarded()) return async (_c, next) => next()
  return async (c, next) => {
    if (!isJudged(c, functionOrigins) || isProviderFormPost(c, formPostCallbacks)) return next()
    if (isUnmarkedRunningRead(c, functionOrigins)) {
      return forbidden(c, 'Cross-site request refused')
    }
    const trusted = trustedFor(c, trustedOrigins, functionOrigins)
    return trusted !== 'any' && isCrossSite(c, trusted)
      ? forbidden(c, 'Cross-site request refused')
      : next()
  }
}
