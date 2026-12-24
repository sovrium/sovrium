/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { forwardedEntryByHops, parseForwardedForChain } from '@/domain/kernel/url/client-ip'

/**
 * The slice of a Hono `Context` the resolver reads. Structural rather than the
 * `Context` type itself: `Context`'s env generic defaults to
 * `{ Variables: ContextVariableMap & Record<string, any> }`, which the `BlankEnv`
 * (`{}`) context produced by a plain `app.get('/x', (c) => …)` handler does not
 * satisfy — `Readonly<Context>` fails with TS2345 at the `/api/openapi.json`,
 * `/sitemap.xml` and `/robots.txt` call sites. Naming the two members we touch
 * keeps every call site assignable without a cast.
 *
 * A generic `<E extends Env>(c: Readonly<Context<E>>)` also typechecks, and was
 * rejected rather than overlooked: it re-couples a pure function to Hono's type
 * surface and carries a type parameter the body never uses, in exchange for
 * documentation this comment already provides. The structural form additionally
 * makes the resolver unit-testable from a literal — no Hono import, no cast.
 */
type OriginRequestContext = {
  readonly req: {
    readonly url: string
    readonly header: (name: string) => string | undefined
  }
}

/**
 * The two operator declarations the origin resolver reads, resolved by the
 * CALLER from the process environment rather than read here: the kernel stays
 * pure, and the hop count is decoded by the one parser every other trust
 * decision uses (`resolveTrustedProxyHops`, `models/process-env/proxy.ts`), so
 * the address this instance prints and the client address it keys rate limits
 * on can never disagree about whether a proxy was declared.
 */
export type RequestOriginSettings = {
  /** `TRUSTED_PROXY_HOPS`, already decoded — `0` when undeclared or invalid. */
  readonly trustedProxyHops: number
  /** `BASE_URL` as declared; absent or empty means undeclared. */
  readonly baseUrl: string | undefined
}

/**
 * Whether this process sits behind a reverse proxy the operator DECLARED.
 *
 * `TRUSTED_PROXY_HOPS` is the one switch that decides whether any forwarding
 * header is believed — `X-Forwarded-For` for the client address, and here
 * `X-Forwarded-Host` / `X-Forwarded-Proto` for the address this instance
 * prints. With no proxy declared (the default, `0`) those headers are whatever
 * the CLIENT typed, and an address built from them lets a caller plant its own
 * domain in a page a shared cache keeps.
 */
export const isBehindDeclaredProxy = (trustedProxyHops: number): boolean =>
  Number.isInteger(trustedProxyHops) && trustedProxyHops >= 1

/**
 * One forwarded scheme, confined to the two an address can have. Anything else
 * — a list, markup — is ignored rather than printed. Which entry of a
 * forwarded list is read is {@link trustedForwarding}'s rule, not this one's.
 */
export const confineForwardedScheme = (value: string | undefined): 'http' | 'https' | undefined => {
  const scheme = value?.trim().toLowerCase()
  return scheme === 'http' || scheme === 'https' ? scheme : undefined
}

/**
 * A host as an address may carry it: a DNS name or dotted IPv4 (letters,
 * digits, `-`, `_`, dots, a trailing dot for a fully qualified name), or a
 * bracketed IPv6 literal, with an optional port. Nothing else — no scheme,
 * path, userinfo (`@`), query, fragment, quote or whitespace. The shape alone
 * still lets through values no URL parser reads (`x:99999`, `1.2.3.999`,
 * `[1:2:3:4:5:6:7:8:9]`), which {@link isHost} refuses.
 */
const HOST_PATTERN = /^(?:[\w-]+(?:\.[\w-]+)*\.?|\[[\d.:a-f]+\])(?::(\d{1,5}))?$/i

/** A TCP port a client can address: `1`–`65535` (`0` names no listener). */
const isAddressablePort = (digits: string | undefined): boolean =>
  digits === undefined || (Number(digits) >= 1 && Number(digits) <= 65_535)

/**
 * Whether a value is one host as an address may carry it: the shape of
 * {@link HOST_PATTERN}, a port a client can address, and an address a URL
 * parser reads. Bun builds a request's URL from its `Host` verbatim, so a value
 * that passed the shape but not the parser (a port above 65535, a dotted
 * address with a part above 255, a malformed IPv6 literal) left every route
 * that reads the URL unable to.
 */
const isHost = (value: string): boolean => {
  const match = HOST_PATTERN.exec(value)
  return match !== null && isAddressablePort(match[1]) && URL.canParse(`http://${value}/`)
}

/**
 * One `Host` or forwarded host value confined to a host, or `undefined`.
 *
 * Both headers are text a client can type — `Host` always, a forwarded one
 * whenever the proxy passes it through — and the server accepts any value:
 * `evil.com/<img src=x onerror=…>` reaches a handler verbatim. An origin built
 * by concatenating it would carry that markup, path or userinfo into every
 * absolute URL this instance prints, so a value that is not one host (a list
 * included) is ignored rather than printed.
 */
export const confineHost = (value: string | undefined): string | undefined => {
  const host = value?.trim()
  return host !== undefined && isHost(host) ? host : undefined
}

/**
 * The entry of a forwarded host or scheme list a declared proxy vouches for.
 * A list of exactly one entry is believed whatever the hop count: most proxies
 * SET these two headers rather than append to them, so a single value is the
 * one the proxy nearest the server sent, while the hop count is sized by the
 * proxies that append to `X-Forwarded-For`. A longer list is read by the
 * client address's rule ({@link forwardedEntryByHops}): the entry `hops` from
 * the right, nothing when the list is shorter. `X-Forwarded-For` itself never
 * goes through this selector.
 */
const forwardedHostOrSchemeEntry = (
  header: string | undefined,
  hops: number
): string | undefined => {
  const chain = parseForwardedForChain(header)
  return chain.length === 1 ? chain[0] : forwardedEntryByHops(header, hops)
}

/**
 * The forwarded host and scheme, when a declared proxy wrote them; nothing
 * otherwise.
 *
 * `X-Forwarded-Host` and `X-Forwarded-Proto` are each one list, read by
 * {@link forwardedHostOrSchemeEntry}: a single entry at any hop count, else the
 * entry the declared hops point at, counted from the right. An entry that is
 * not a host or a scheme, or a list of two or more shorter than the hops,
 * believes nothing, and the request's `Host` over `http` is used instead.
 */
export const trustedForwarding = (
  header: (name: string) => string | undefined,
  trustedProxyHops: number
): { readonly host?: string; readonly proto?: 'http' | 'https' } => {
  if (!isBehindDeclaredProxy(trustedProxyHops)) return {}
  const host = confineHost(forwardedHostOrSchemeEntry(header('X-Forwarded-Host'), trustedProxyHops))
  const proto = confineForwardedScheme(
    forwardedHostOrSchemeEntry(header('X-Forwarded-Proto'), trustedProxyHops)
  )
  return { ...(host ? { host } : {}), ...(proto ? { proto } : {}) }
}

/**
 * The host (`name[:port]`, lower-cased) a request was addressed to: the host a
 * declared proxy forwarded, else `Host`.
 */
export const addressedHostOf = (
  header: (name: string) => string | undefined,
  trustedProxyHops: number
): string | undefined =>
  (trustedForwarding(header, trustedProxyHops).host ?? confineHost(header('host')))?.toLowerCase()

/** The scheme `BASE_URL` declares, when it declares an `http(s)` one. */
const declaredScheme = (baseUrl: string | undefined): 'http' | 'https' | undefined => {
  const protocol = baseUrl ? URL.parse(baseUrl)?.protocol : undefined
  return protocol === 'https:' ? 'https' : protocol === 'http:' ? 'http' : undefined
}

/**
 * The request's own origin on a secure posture: a scheme and the host the
 * request was addressed to ({@link addressedHostOf}). The scheme is
 * `BASE_URL`'s when one is declared, else the scheme a declared proxy
 * forwarded, else `https`: the session cookie is `Secure`, so a browser sends
 * it over `https` alone. `undefined` when the request names no host.
 */
export const addressedOriginOf = (
  header: (name: string) => string | undefined,
  settings: RequestOriginSettings
): string | undefined => {
  const host = addressedHostOf(header, settings.trustedProxyHops)
  if (host === undefined) return undefined
  const scheme =
    declaredScheme(settings.baseUrl) ??
    trustedForwarding(header, settings.trustedProxyHops).proto ??
    'https'
  return URL.parse(`${scheme}://${host}`)?.origin
}

/**
 * Whether `origin` is the request's own origin. On a secure posture it is
 * {@link addressedOriginOf}, scheme and host alike: a page on another site
 * cannot make its `Origin` name the host it is sent to, and a page on the
 * `http` form of an `https` host is another origin. On a relaxed posture
 * (`relaxedTransport`: a loopback development server, or the insecure
 * opt-out) the operator has given up transport security, so the scheme is not
 * compared: an `http` or `https` `Origin` whose host and port are the
 * addressed host's is the own origin. Both judges of a cross-site request (the
 * engine's guard and the sign-in library's origin check) trust the request's
 * own origin by this one test.
 */
export const isAddressedOrigin = (
  origin: string,
  header: (name: string) => string | undefined,
  settings: RequestOriginSettings,
  relaxedTransport: boolean
): boolean => {
  const parsed = URL.parse(origin)
  if (parsed === null || (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')) return false
  if (relaxedTransport) {
    const host = addressedHostOf(header, settings.trustedProxyHops)
    return host !== undefined && URL.parse(`${parsed.protocol}//${host}`)?.origin === parsed.origin
  }
  const own = addressedOriginOf(header, settings)
  return own !== undefined && parsed.origin === own
}

/**
 * Resolve the public origin this instance should advertise, from the operator's
 * declaration or from the request that just arrived.
 *
 * Precedence:
 *  1. `BASE_URL` env var — the canonical production origin, declared by the
 *     operator. Wins over any request-derived value so what we advertise stays
 *     correct behind a reverse proxy, where the request the server sees is the
 *     INTERNAL one.
 *  2. Behind a declared proxy (`TRUSTED_PROXY_HOPS` >= 1), `X-Forwarded-Host`
 *     and `X-Forwarded-Proto` — the externally visible origin the proxy
 *     vouched for. Otherwise the `Host` the request was addressed to, over
 *     `http`. A forwarded scheme other than `http`/`https` is never used.
 *  3. The request URL origin — final fallback when no usable `Host` header is
 *     present. A `Host` or forwarded host that is not a host (a path, markup,
 *     userinfo) is ignored, never printed ({@link confineHost}).
 *
 * The trailing slash (if any) is trimmed so callers can append `${path}` safely.
 */
const resolveBaseUrlFromParts = (
  requestUrl: string,
  baseUrl: string | undefined,
  host?: string,
  forwardedProto?: string
): string => {
  if (baseUrl) return baseUrl.replace(/\/$/, '')

  if (host) {
    const proto = forwardedProto || 'http'
    return `${proto}://${host}`.replace(/\/$/, '')
  }

  // Bun hands a handler a RELATIVE `req.url` when the `Host` it received is not
  // a host, so there may be no origin to read here either.
  return URL.canParse(requestUrl) ? new URL(requestUrl).origin : 'http://localhost'
}

/**
 * The shared origin resolver for every surface that must PRINT or ADVERTISE this
 * instance's address: the live SEO routes (`<loc>` entries, robots policy), the
 * served OpenAPI document's `servers[0].url`, and the Developers docs pages
 * (`/_admin/api`, `/_admin/mcp`), whose every copy-pasteable block names it.
 *
 * A single resolver is deliberate. The proxy-header branch is the whole point:
 * a resolver that reads only `BASE_URL` and the request URL documents the
 * INTERNAL address whenever an operator runs behind a reverse proxy without
 * declaring `BASE_URL` — an address no outside caller can reach.
 *
 * @param c - the live Hono request context
 * @param settings - the operator's `BASE_URL` and decoded hop count
 * @returns the origin WITHOUT a trailing slash (e.g. `https://app.example.com`)
 */
export const resolveRequestBaseUrl = (
  c: OriginRequestContext,
  settings: RequestOriginSettings
): string => {
  const forwarded = trustedForwarding((name) => c.req.header(name), settings.trustedProxyHops)
  return resolveBaseUrlFromParts(
    c.req.url,
    settings.baseUrl,
    forwarded.host ?? confineHost(c.req.header('Host')),
    forwarded.proto
  )
}
