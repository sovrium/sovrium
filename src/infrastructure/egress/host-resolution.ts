/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The outbound guard, read through the resolver — and the request sent to the
 * address it checked.
 *
 * `validateOutboundUrl` judges a host by how it is SPELLED: a private or
 * loopback literal, `localhost`, a link-local address. A public-looking NAME
 * passes it whatever it points at, so `intranet.example.com → 10.0.0.5` would
 * be fetched. This module asks the resolver what a name points at, refuses the
 * name when ANY of its addresses is one the guard refuses as a literal, and
 * otherwise PINS the request to the first address it checked: the connection
 * goes to that address, with the name kept as the `Host` header and as the TLS
 * server name (which is also the name the certificate is verified against). A
 * name that answers a public address to the check and a private one a moment
 * later to the connection therefore reaches nothing: the second answer is
 * never asked for.
 *
 * A name the resolver cannot answer is refused — the guard sends nowhere it
 * did not vet — unless the request leaves through an outbound proxy (the
 * operator's declared `SOVRIUM_EGRESS_PROXY`, else `http_proxy` /
 * `https_proxy` / `all_proxy` not exempted by `no_proxy`), which resolves for
 * us and only ever reaches what its own resolver says. A proxied request is not
 * pinned either: the proxy chooses the address. It IS resolved first, though:
 * a name that answers a private address here is refused before anything is
 * handed to the proxy.
 *
 * The guard's opt-out (`SOVRIUM_ALLOW_PRIVATE_OUTBOUND`) switches this off with
 * the rest of the guard.
 */

import { lookup } from 'node:dns/promises'
import { isIP } from 'node:net'
import {
  isPrivateOutboundHost,
  isReachableByListedHost,
} from '@/domain/kernel/url/outbound-host-class'
import {
  hintedAddresses,
  parseTestResolveHints,
  SOVRIUM_TEST_RESOLVE_HOST_VAR,
  type TestResolveHints,
} from '@/domain/models/process-env/test-resolve-host'
import { declaredEgressProxy } from '@/infrastructure/process/egress-posture'
import {
  isListedPrivateOutboundHost,
  isLoopbackHost,
  isSsrfRelaxed,
  resolveBindHostname,
} from '@/infrastructure/process/security-posture'

/** The addresses a host name resolves to. @public */
export type ResolveHost = (hostname: string) => Promise<readonly string[]>

/**
 * The test hints (`SOVRIUM_TEST_RESOLVE_HOST`) in force, or `undefined` when
 * they are not honoured. They are honoured only while the deployment's address
 * — `BASE_URL`, else the bind host — is loopback, so a public deployment never
 * reads them whatever its environment holds. A hint cannot send a request
 * anywhere it was not checked: the request is pinned to the address judged.
 */
const activeTestHints = (): TestResolveHints | undefined =>
  isLoopbackHost(resolveBindHostname())
    ? parseTestResolveHints(process.env[SOVRIUM_TEST_RESOLVE_HOST_VAR])
    : undefined

/**
 * The machine's own resolver, every address of the name — except a name the
 * test hints list, answered with the listed addresses without asking the
 * machine (see {@link activeTestHints}).
 *
 * @public
 */
export const systemResolveHost: ResolveHost = async (hostname) => {
  const hints = activeTestHints()
  const hinted = hints === undefined ? undefined : hintedAddresses(hints, hostname)
  if (hinted !== undefined) return hinted
  return (await lookup(hostname, { all: true, verbatim: true })).map((entry) => entry.address)
}

/** The environment the proxy variables are read from. @public */
export type ProxyEnv = Readonly<Record<string, string | undefined>>

/**
 * What the guard does with one hop's host:
 *
 *   - `as-is`   — send to the URL as written (an address literal, the guard
 *                 relaxed, or a proxied request);
 *   - `pinned`  — send to `address`, the name kept as `Host` and TLS name;
 *   - `refused` — send nothing: the name resolves to a private address, or
 *                 cannot be resolved and nothing else will resolve it.
 *
 * @public
 */
export type HostVerdict =
  | { readonly kind: 'as-is' }
  | { readonly kind: 'pinned'; readonly address: string }
  | { readonly kind: 'refused'; readonly detail: 'resolved' | 'unresolvable' }

/** The host as the resolver reads it: no IPv6 brackets, no trailing dot. */
const bareHost = (hostname: string): string => {
  const unbracketed = hostname.startsWith('[') ? hostname.slice(1, -1) : hostname
  return unbracketed.endsWith('.') ? unbracketed.slice(0, -1) : unbracketed
}

/** A proxy variable's value, lower-case name first as curl and Bun read them; blank is unset. */
const proxyVar = (env: ProxyEnv, name: string): string | undefined => {
  const value = env[name] ?? env[name.toUpperCase()]
  return value === undefined || value.trim() === '' ? undefined : value
}

/**
 * Whether `no_proxy` exempts `host`. Read MORE broadly than the HTTP client
 * reads it — an entry's port is ignored and any domain suffix matches — so a
 * doubt counts as "sent directly", the case in which an unresolvable name is
 * refused.
 */
const isExempted = (env: ProxyEnv, host: string): boolean =>
  (proxyVar(env, 'no_proxy') ?? '')
    .split(/[\s,]+/)
    .map((entry) => entry.trim().toLowerCase())
    .filter((entry) => entry !== '')
    .some((entry) => {
      if (entry === '*') return true
      const domain = entry.replace(/^\*?\./, '').replace(/:\d+$/, '')
      return host === domain || host.endsWith(`.${domain}`)
    })

/**
 * How the operator's declared egress proxy (`SOVRIUM_EGRESS_PROXY`) routes a
 * request to `url`, or `undefined` when none is declared (the `*_proxy`
 * variables then decide, as before):
 *
 *   - `declared` — through that proxy, whatever `HTTP_PROXY`, `HTTPS_PROXY` or
 *                  `NO_PROXY` say, and never around it;
 *   - `direct`   — straight to the host: one `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`
 *                  lists, the operator's own network.
 *
 * @public
 */
export const declaredProxyRoute = (
  url: URL,
  env: ProxyEnv
): { readonly kind: 'declared'; readonly proxy: URL } | { readonly kind: 'direct' } | undefined => {
  const proxy = declaredEgressProxy(env)
  if (proxy === undefined) return undefined
  return isListedPrivateOutboundHost(url) ? { kind: 'direct' } : { kind: 'declared', proxy }
}

/**
 * The proxy option a hop is sent with: the operator's declared egress proxy,
 * which `NO_PROXY` cannot exempt anything from (`respectNoProxy: false`) and
 * which a failure never routes around; no proxy at all for a host
 * `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` lists; and, with no proxy declared,
 * nothing, so the `*_proxy` variables apply as before.
 *
 * @public
 */
export const egressProxyOption = (
  url: URL,
  env: ProxyEnv = process.env
): { readonly proxy?: Bun.FetchProxyOption } => {
  const route = declaredProxyRoute(url, env)
  if (route === undefined) return {}
  return route.kind === 'direct'
    ? { proxy: false }
    : { proxy: { url: route.proxy.href, respectNoProxy: false } }
}

/** The proxy the `*_proxy` variables send `url` through, as written, or `undefined`. */
const environmentProxy = (url: URL, env: ProxyEnv): string | undefined => {
  const scheme = url.protocol === 'http:' ? 'http_proxy' : 'https_proxy'
  const proxy = proxyVar(env, scheme) ?? proxyVar(env, 'all_proxy')
  return isExempted(env, bareHost(url.hostname).toLowerCase()) ? undefined : proxy
}

/** Whether a request to `url` leaves through an outbound proxy rather than directly. @public */
export const isProxied = (url: URL, env: ProxyEnv): boolean => {
  const declared = declaredProxyRoute(url, env)
  if (declared !== undefined) return declared.kind === 'declared'
  return environmentProxy(url, env) !== undefined
}

/** A `*_proxy` value as an address: a bare `host:port` is an `http` proxy, as curl reads it. */
const proxyAddress = (raw: string): URL | null =>
  URL.parse(raw.includes('://') ? raw.trim() : `http://${raw.trim()}`)

const isHttpProxy = (raw: string): boolean => /^https?:$/.test(proxyAddress(raw)?.protocol ?? '')

/**
 * The proxy a connection to `url` leaves through, for a caller that opens the
 * connection itself, or `undefined` when it goes straight there. The same
 * reading as {@link isProxied}.
 */
export const outboundProxy = (url: URL, env: ProxyEnv = process.env): URL | undefined => {
  const declared = declaredProxyRoute(url, env)
  if (declared !== undefined) return declared.kind === 'declared' ? declared.proxy : undefined
  const raw = environmentProxy(url, env)
  return raw === undefined ? undefined : (proxyAddress(raw) ?? undefined)
}

/**
 * Whether every proxy the environment names is an HTTP one, which a
 * caller of {@link outboundProxy} can go through (a SOCKS proxy is not).
 */
export const hasOnlyHttpProxies = (env: ProxyEnv = process.env): boolean =>
  declaredEgressProxy(env) !== undefined ||
  ['http_proxy', 'https_proxy', 'all_proxy']
    .map((name) => proxyVar(env, name))
    .every((raw) => raw === undefined || isHttpProxy(raw))

/** Whether the global private-outbound lift applies: never to a caller asking for listed hosts only. */
const isLifted = (rule: { readonly listedPrivateHostsOnly?: boolean }): boolean =>
  isSsrfRelaxed() && rule.listedPrivateHostsOnly !== true

/**
 * How the guard sends to `url`'s host: as written, pinned to a checked
 * address, or not at all. See {@link HostVerdict}.
 *
 * @public
 */
export const judgeHost = async (
  url: URL,
  resolve: ResolveHost,
  env: ProxyEnv = process.env,
  rule: { readonly listedPrivateHostsOnly?: boolean } = {}
): Promise<HostVerdict> => {
  const host = bareHost(url.hostname)
  if (isLifted(rule) || host === '' || isIP(host) !== 0) return { kind: 'as-is' }
  const proxied = isProxied(url, env)
  const addresses = await resolve(host).catch((): readonly string[] => [])
  // A host `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` lists may resolve to a
  // private or loopback address; to a link-local or metadata one it may not.
  const refuses = isListedPrivateOutboundHost(url)
    ? (address: string) => !isReachableByListedHost(address)
    : isPrivateOutboundHost
  if (addresses.some((address) => refuses(address))) {
    return { kind: 'refused', detail: 'resolved' }
  }
  if (proxied) return { kind: 'as-is' }
  const [first] = addresses
  return first === undefined
    ? { kind: 'refused', detail: 'unresolvable' }
    : { kind: 'pinned', address: first }
}

/**
 * The request that reaches the address a verdict pinned: the URL's host
 * replaced by the address, the name carried as `Host` and — over TLS — as the
 * server name the certificate is checked against. Any other verdict sends the
 * request unchanged.
 *
 * @public
 */
export const pinnedRequest = <Init extends RequestInit>(
  url: URL,
  init: Init,
  verdict: HostVerdict
): { readonly target: URL; readonly init: Init } => {
  if (verdict.kind !== 'pinned') return { target: url, init }
  const target = new URL(url.href)
  target.hostname = isIP(verdict.address) === 6 ? `[${verdict.address}]` : verdict.address
  const headers = new Headers(init.headers)
  headers.set('host', url.host)
  const tls = url.protocol === 'https:' ? { tls: { serverName: bareHost(url.hostname) } } : {}
  return { target, init: { ...init, headers, ...tls } }
}

/**
 * {@link judgeHost} for one request about to be sent, through the machine's
 * resolver. A name nothing resolves REJECTS, with the failure `fetch` itself
 * raises on the same lookup, so the caller reports it as a transport failure
 * rather than a refusal: the only `refused` verdict left is a name that
 * resolves to a private address.
 */
export const judgeRequestHost = async (url: URL): Promise<HostVerdict> => {
  const verdict = await judgeHost(url, systemResolveHost)
  if (verdict.kind === 'refused' && verdict.detail === 'unresolvable') {
    throw new Error(`${url.hostname} could not be resolved`)
  }
  return verdict
}

/**
 * `judged`, unless it takes longer than `ms`: then a rejection shaped as the
 * resolver's own temporary failure (`EAI_AGAIN`), so a caller reads it as a
 * name that could not be resolved. A request with one whole deadline uses it,
 * since the machine's resolver waits on a slow answer for as long as it likes.
 *
 * @public
 */
export const verdictWithin = async (
  judged: Promise<HostVerdict>,
  hostname: string,
  ms: number
): Promise<HostVerdict> => {
  const timer: { id?: ReturnType<typeof setTimeout> } = {}
  const late = new Promise<never>((_, reject) => {
    timer.id = setTimeout(() => {
      const error = new TypeError(`${hostname} did not resolve within the deadline`)
      reject(Object.assign(error, { code: 'EAI_AGAIN' }))
    }, ms)
  })
  try {
    return await Promise.race([judged, late])
  } finally {
    clearTimeout(timer.id)
  }
}
