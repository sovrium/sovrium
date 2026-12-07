/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one way an outbound request whose target a user or an operator chose
 * leaves the process.
 *
 * ## Why this exists
 *
 * Every such caller validated the FIRST URL with `validateOutboundUrl` and then
 * handed it to `fetch`, which followed up to twenty redirects with no guard in
 * front of any of them, and read the answer whole before any size cap applied.
 * So a host the guard accepted could answer `302 Location: http://127.0.0.1/…`
 * and the request — its headers, its body, a connection's token — went there;
 * and an answer that never ended held the run open for as long as it kept
 * sending. Eight callers had drifted into that shape one by one, so the fix is
 * one primitive rather than eight patches.
 *
 * ## What it does, in order
 *
 * 1. Validates the URL (`validateOutboundUrl`).
 * 2. Sends it with `redirect: 'manual'` under `withFetchTimeout`.
 * 3. On a 3xx carrying a `Location`, resolves it against the URL that answered,
 *    validates THAT, and sends again — at most {@link MAX_REDIRECT_HOPS} times.
 *    The method and body change the way `fetch` would change them (303, and a
 *    301/302 to a POST, become a body-less GET), and a hop to another origin
 *    drops the credentials headers, as `fetch` does. A request whose body
 *    carries a secret (`bodyCarriesSecret`) is never re-sent to another origin:
 *    the redirect is refused instead.
 * 4. Reads the final body up to `maxBodyBytes`, then cancels the stream and
 *    reports `truncated: true` — the rest is never downloaded.
 *
 * ## What it does NOT do
 *
 * The https-only rule `follow-redirects.ts` applies to hops is not carried over.
 * It belongs to fetching a configuration, where the document becomes the app; an
 * http action the operator pointed at `http://` may be redirected over `http://`.
 *
 * Every hop's host name is resolved before it is sent, by the machine's
 * resolver unless the caller passes another: a name that resolves to a private
 * address, or that cannot be resolved outside a proxy, is refused on every hop,
 * and the hop is SENT to the address that was checked (`host-resolution.ts`),
 * so the name cannot answer differently between the check and the connection.
 * A caller that passes `resolveHost: null` opts out and has a name judged by
 * its spelling alone; it says why at the call site.
 *
 * ## Errors
 *
 * A refused URL or hop is a RESULT (`ok: false`), whose `message` starts with
 * `invalid_outbound_url_<reason>` like every caller's first-URL refusal. A
 * rejected promise is a transport failure — DNS, TLS, the deadline — and stays
 * the caller's to map, exactly as it was for `withFetchTimeout`.
 */

import { readCapped } from '@/infrastructure/egress/capped-body-read'
import {
  discardBody,
  MAX_REDIRECT_HOPS,
  REDIRECT_STATUSES,
} from '@/infrastructure/egress/follow-redirects'
import {
  egressProxyOption,
  judgeHost,
  pinnedRequest,
  systemResolveHost,
  verdictWithin,
  type HostVerdict,
  type ResolveHost,
} from '@/infrastructure/egress/host-resolution'
import { inProcessAnswer, type InProcessOrigin } from '@/infrastructure/egress/in-process-hop'
import {
  validateOutboundUrl,
  type OutboundUrlReason,
} from '@/infrastructure/egress/validate-outbound-url'
import { withFetchTimeout } from '@/infrastructure/egress/with-fetch-timeout'
import { isEgressHostAllowed } from '@/infrastructure/process/egress-posture'

/** The deadline and the body cap of one guarded request. @public */
export interface GuardedFetchOptions {
  /** Bounds each hop's wait for headers, then the read of the final body. */
  readonly timeoutMs: number
  /** Bytes of the final body kept; `0` reads none and only cancels the stream. */
  readonly maxBodyBytes: number
  /**
   * More headers that carry a credential — an API key under a name only the
   * caller knows — dropped, like `Authorization`, on a hop to another origin.
   */
  readonly credentialHeaders?: readonly string[]
  /**
   * The body itself carries a secret (a client secret, a refresh token, a
   * stored credential sent to a token endpoint). A redirect that would re-send
   * that body to another origin (307 or 308) is refused rather than followed,
   * since no header can be stripped from a body.
   */
  readonly bodyCarriesSecret?: boolean
  /** `false` hands a redirect back as the answer, unfollowed: a send must reach the address named. */
  readonly followRedirects?: boolean
  /**
   * `true`: `timeoutMs` is ONE deadline for the whole request, every name
   * resolution, redirect hop and the body's read included, rather than each
   * hop's own. A name still resolving at the deadline rejects as unresolved.
   */
  readonly wholeDeadline?: boolean
  /**
   * `true`: the global private-outbound lift (`SOVRIUM_ALLOW_PRIVATE_OUTBOUND`,
   * `SOVRIUM_ALLOW_INSECURE`) does not apply; only a host and port
   * `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` lists may be private or loopback.
   * For an address that usually comes from run data.
   */
  readonly listedPrivateHostsOnly?: boolean
  /**
   * How each hop's host name is resolved before it is judged. Absent, the
   * machine's resolver (`systemResolveHost`): the name is refused when it
   * points at an address the guard refuses as a literal, or cannot be resolved
   * outside a proxy, and the hop is sent to the address checked
   * (`host-resolution.ts`). A resolver passed here replaces the machine's.
   * `null` opts out — the name is judged by its spelling alone — and every
   * such call site says why on a `// resolve-host: off -- <reason>` comment.
   */
  readonly resolveHost?: ResolveHost | null
  /**
   * The app's own origin, answered in this process. A hop whose URL `isOwn`
   * says is the app's own origin is handed to `send` — no name lookup, no
   * socket, no address judgement, since it never leaves — and every other
   * hop is judged and sent exactly as without it. Redirects, the hop cap,
   * the deadline and the body cap apply to both alike.
   */
  readonly inProcess?: InProcessOrigin
  /** Aborts the request in flight, on every hop, beside the deadline (a cancelled run). */
  readonly abortSignal?: AbortSignal
}

/** The final answer, its body already read up to the cap. @public */
export interface GuardedResponse {
  readonly status: number
  readonly statusText: string
  readonly ok: boolean
  readonly headers: Headers
  /** The URL that answered, after any redirects. */
  readonly url: string
  readonly body: Uint8Array
  /** True when the body went past `maxBodyBytes` and the rest was not read. */
  readonly truncated: boolean
}

/** Why a request was not sent. @public */
export type GuardedFetchRefusalReason =
  OutboundUrlReason | 'too-many-redirects' | 'cross-origin-redirect' | 'not-allowed-host'

/** @public */
export type GuardedFetchResult =
  | { readonly ok: true; readonly response: GuardedResponse }
  | {
      readonly ok: false
      readonly reason: GuardedFetchRefusalReason
      /** `invalid_outbound_url_<reason>`, plus where a redirect pointed. */
      readonly message: string
      /** The host of the address refused (the hop's, for a redirect), when it parses. */
      readonly host?: string
    }

/**
 * The cap on a token endpoint's answer, in bytes: an access token, a refresh
 * token and a few fields fit in a few KiB, so one MiB is generous and still
 * bounded. @public
 */
export const TOKEN_RESPONSE_MAX_BYTES = 1_048_576

/** Headers that describe a body, dropped when a redirect drops the body. */
const BODY_HEADERS: readonly string[] = [
  'content-type',
  'content-length',
  'content-encoding',
  'content-language',
  'content-location',
]

/** Headers that carry credentials, dropped on a hop to another origin. */
const CREDENTIAL_HEADERS: readonly string[] = ['authorization', 'proxy-authorization', 'cookie']

type RequestShape = Readonly<Omit<RequestInit, 'signal' | 'redirect'>>

/** The options as one request applies them: a whole deadline turned into an instant. */
type HopOptions = GuardedFetchOptions & { readonly deadlineAt?: number }

/** The time a hop (or the body's read) may still take: its own bound, or what the deadline leaves. */
const hopTimeoutMs = (options: HopOptions): number =>
  options.deadlineAt === undefined
    ? options.timeoutMs
    : Math.max(1, options.deadlineAt - Date.now())

/** The URL judged by the guard, under the private rule this request asks for. */
const validated = (raw: string, options: HopOptions): ReturnType<typeof validateOutboundUrl> =>
  validateOutboundUrl(raw, { listedPrivateHostsOnly: options.listedPrivateHostsOnly === true })

/** Why a hop was not sent: its host is not on the egress list, or the guard refused it. */
type HopRefusal =
  { readonly notAllowed: true } | { readonly refused: HostVerdict & { readonly kind: 'refused' } }

/** Drop the credential headers, the caller's own included, before a hop to another origin. */
const dropCredentials = (headers: Headers, callerNamed: readonly string[] = []): void =>
  [...CREDENTIAL_HEADERS, ...callerNamed].forEach((name) => headers.delete(name))

/** The request a redirect leads to, per the fetch standard's method rewrite. */
const nextRequest = (
  status: number,
  hop: { readonly from: URL; readonly to: URL },
  init: RequestShape,
  credentialHeaders: readonly string[] | undefined
): RequestShape => {
  const method = (init.method ?? 'GET').toUpperCase()
  const dropsBody =
    (status === 303 && method !== 'GET' && method !== 'HEAD') ||
    ((status === 301 || status === 302) && method === 'POST')
  const headers = new Headers(init.headers)
  if (dropsBody) BODY_HEADERS.forEach((name) => headers.delete(name))
  if (hop.from.origin !== hop.to.origin) dropCredentials(headers, credentialHeaders)
  if (!dropsBody) return { ...init, headers }
  const { body: _dropped, ...rest } = init
  return { ...rest, method: 'GET', headers }
}

const refusal = (
  reason: GuardedFetchRefusalReason,
  detail?: string,
  host?: string
): GuardedFetchResult => ({
  ok: false,
  reason,
  message: `invalid_outbound_url_${reason}${detail === undefined ? '' : ` (${detail})`}`,
  ...(host === undefined || host === '' ? {} : { host }),
})

/** The host of `raw`, when it parses as a URL. */
const hostOf = (raw: string): string | undefined => URL.parse(raw)?.hostname

/** How one hop is answered: in this process for the app's own origin, else over the network. */
const answerHop = async (
  url: URL,
  init: RequestShape,
  options: HopOptions
): Promise<Response | HopRefusal> => {
  const { inProcess } = options
  if (inProcess?.isOwn(url) === true) {
    return inProcessAnswer(inProcess, url, { ...init, redirect: 'manual' }, hopTimeoutMs(options))
  }
  // `SOVRIUM_EGRESS_ALLOW_HOSTS`, on every hop, before anything is resolved or sent.
  if (!isEgressHostAllowed(url)) return { notAllowed: true }
  const verdict = await hopVerdict(url, options)
  if (verdict.kind === 'refused') return { refused: verdict }
  // The request goes to the address that was checked; `url` stays the address
  // every redirect, origin and credential decision below is made against.
  const routed = { ...init, redirect: 'manual' as const, ...egressProxyOption(url) }
  const sent = pinnedRequest(url, routed, verdict)
  return withFetchTimeout(sent.target, sent.init, hopTimeoutMs(options), {
    abortSignal: options.abortSignal,
  })
}

/** The next hop's URL, judged by the guard unless it is the app's own origin. */
const judgedNextHop = (
  next: URL | null,
  location: string,
  options: HopOptions
): ReturnType<typeof validateOutboundUrl> =>
  next !== null && options.inProcess?.isOwn(next) === true
    ? { ok: true, url: next }
    : validated(next?.href ?? location, options)

/** How one hop's host is sent: resolved by the machine unless the caller says otherwise. */
const hopVerdict = (url: URL, options: HopOptions): Promise<HostVerdict> => {
  const { resolveHost } = options
  if (resolveHost === null) return Promise.resolve({ kind: 'as-is' })
  const judged = judgeHost(url, resolveHost ?? systemResolveHost, process.env, {
    listedPrivateHostsOnly: options.listedPrivateHostsOnly === true,
  })
  // A whole deadline covers resolving the name too; a hop's own bound starts at the send.
  return options.deadlineAt === undefined
    ? judged
    : verdictWithin(judged, url.hostname, hopTimeoutMs(options))
}

/** Whether following the hop would carry a secret-bearing body to another origin. */
const resendsSecretElsewhere = (
  options: GuardedFetchOptions,
  hop: { readonly from: URL; readonly to: URL },
  following: RequestShape
): boolean =>
  options.bodyCarriesSecret === true &&
  hop.from.origin !== hop.to.origin &&
  following.body !== undefined &&
  following.body !== null

/** Where a redirect points, or `null` when the answer is final (not one, or not to be followed). */
const redirectLocation = (response: Response, options: GuardedFetchOptions): string | null =>
  options.followRedirects !== false && REDIRECT_STATUSES.has(response.status)
    ? response.headers.get('location')
    : null

/** The final answer, its body read up to the cap within what the deadline leaves. */
const finalAnswer = async (
  url: URL,
  response: Response,
  options: HopOptions
): Promise<GuardedFetchResult> => {
  const { body, truncated } = await readCapped(
    response,
    options.maxBodyBytes,
    hopTimeoutMs(options)
  )
  return {
    ok: true,
    response: {
      status: response.status,
      statusText: response.statusText,
      ok: response.ok,
      headers: response.headers,
      url: url.href,
      body,
      truncated,
    },
  }
}

/** One request, then either the answer or the next decision. */
const requestHop = async (
  url: URL,
  init: RequestShape,
  options: HopOptions,
  hopsLeft: number
): Promise<GuardedFetchResult> => {
  const response = await answerHop(url, init, options)
  if ('notAllowed' in response) {
    const detail = `${url.hostname} is not allowed by SOVRIUM_EGRESS_ALLOW_HOSTS`
    return refusal('not-allowed-host', detail, url.hostname)
  }
  if ('refused' in response) {
    return refusal('private-host', response.refused.detail, url.hostname)
  }
  const location = redirectLocation(response, options)
  // A 3xx without a Location has nowhere to go: like `fetch`, hand it back as the answer.
  if (location === null || location === '') return finalAnswer(url, response, options)
  await discardBody(response)
  if (hopsLeft === 0) {
    return refusal('too-many-redirects', `more than ${MAX_REDIRECT_HOPS}`, url.hostname)
  }
  const next = URL.parse(location, url.href)
  // A hop back to the app's own origin is answered in process again; every
  // other hop is judged by the guard, as the first address was.
  const validation = judgedNextHop(next, location, options)
  if (!validation.ok)
    return refusal(validation.issue.reason, 'redirect', hostOf(validation.issue.url))
  const following = nextRequest(
    response.status,
    { from: url, to: validation.url },
    init,
    options.credentialHeaders
  )
  if (resendsSecretElsewhere(options, { from: url, to: validation.url }, following)) {
    return refusal('cross-origin-redirect', validation.url.origin, validation.url.hostname)
  }
  return requestHop(validation.url, following, options, hopsLeft - 1)
}

/**
 * Send `init` to `url` with the outbound-address guard on the URL and on every
 * redirect hop, and read the answer up to `maxBodyBytes`.
 *
 * @public
 */
export const guardedFetch = async (
  url: string | URL,
  init: RequestShape,
  options: GuardedFetchOptions
): Promise<GuardedFetchResult> => {
  const raw = typeof url === 'string' ? url : url.href
  const hop: HopOptions =
    options.wholeDeadline === true
      ? { ...options, deadlineAt: Date.now() + options.timeoutMs }
      : options
  // The app's own origin never leaves the process, so no address rule applies to it.
  const own = URL.parse(raw)
  if (own !== null && options.inProcess?.isOwn(own) === true) {
    return requestHop(own, init, hop, MAX_REDIRECT_HOPS)
  }
  const validation = validated(raw, hop)
  if (!validation.ok) return refusal(validation.issue.reason, undefined, hostOf(raw))
  return requestHop(validation.url, init, hop, MAX_REDIRECT_HOPS)
}

/** The body as UTF-8 text; a multi-byte character cut by the cap becomes U+FFFD. @public */
export const guardedText = (response: GuardedResponse): string =>
  new TextDecoder().decode(response.body)
