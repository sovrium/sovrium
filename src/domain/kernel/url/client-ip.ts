/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { blankToUndefined } from '@/domain/kernel/config-parsing/blank-text'
import { isIpv4Mapped, mappedIpv4Of, parseIpv6Groups } from '@/domain/kernel/url/rate-limit-key'

/**
 * The client's address: the one rule every per-address limit, address rule and
 * stored address reads, through `presentation/api/middleware/client-ip.ts`.
 *
 * Bound straight to a port, the client is whoever opened the connection (the
 * direct peer) and no forwarding header is read. Behind a reverse proxy every
 * connection comes from the proxy, and the client's address travels in a
 * header the proxy writes. The operator declares how many proxies stand in
 * front (`TRUSTED_PROXY_HOPS`) and, optionally, the one header the proxy writes
 * the client's address into (`TRUSTED_CLIENT_IP_HEADER`):
 *
 * | hops    | header named | the client's address                                                 |
 * | ------- | ------------ | -------------------------------------------------------------------- |
 * | 0       | no           | the direct peer; every forwarding header is ignored                   |
 * | n >= 1  | no           | the `X-Forwarded-For` entry n from the right, when it is an address;  |
 * |         |              | the direct peer when it is not, or when the chain is shorter than n   |
 * | n >= 1  | `H`          | `H`'s single address; the direct peer when `H` holds none             |
 *
 * Proxies append to `X-Forwarded-For`, so the entry n from the right is the one
 * the operator's own proxy wrote. A single-value header is believed only when
 * the operator names it, and naming it replaces the chain. `Forwarded`
 * (RFC 7239) is never read for the address.
 *
 * Two readings come out of one request: the CLIENT ADDRESS (the vouched
 * address, else the direct peer, else {@link CLIENT_IP_FALLBACK}), which every
 * limit and stored address uses; and the VOUCHED ADDRESS (the address a
 * declared proxy supplied, else none), which a comparison against a stored
 * address and the form country gate use.
 *
 * Kept pure: it is reachable from every layer, and the header names live here
 * so the few modules that strip or forward forwarding headers take them from
 * one place.
 */

/**
 * Last-resort key when neither a vouched address nor a transport peer is
 * available. A constant is correct here: an unkeyable request must land in
 * SOME bucket, and sharing one is safer than skipping the limiter.
 */
export const CLIENT_IP_FALLBACK = '127.0.0.1'

/** The chain proxies append the address they saw to. */
const FORWARDED_FOR = 'x-forwarded-for'
/** RFC 7239's structured header: never read for the address, still a sign of a proxy. */
const FORWARDED = 'forwarded'
/** The single-value header nginx and Scalingo write. */
const REAL_IP = 'x-real-ip'
/** The single-value header Cloudflare writes. */
const CF_CONNECTING_IP = 'cf-connecting-ip'

/** The longest value an address may be, written with brackets and a port. */
const MAX_ADDRESS_LENGTH = 64
/** The longest named-header value judged at all. */
const MAX_NAMED_HEADER_LENGTH = 256

/** Reads one request header by name, case-insensitively; `undefined` when absent. */
export type HeaderReader = (name: string) => string | undefined

/** The operator's declarations, decoded once per process. */
export interface ClientAddressSettings {
  /** `TRUSTED_PROXY_HOPS`: how many proxies stand in front of the server. */
  readonly trustedProxyHops: number
  /** `TRUSTED_CLIENT_IP_HEADER`, as the operator wrote it, or `undefined` when unset. */
  readonly clientIpHeader: string | undefined
}

/** The two readings of one request. */
export interface ClientAddressReading {
  /** The vouched address, else the direct peer, else {@link CLIENT_IP_FALLBACK}. */
  readonly clientAddress: string
  /** The address a declared proxy supplied, or `undefined` when none did. */
  readonly vouchedAddress: string | undefined
}

const IPV4_PART = '(?:25[0-5]|2[0-4]\\d|1\\d\\d|[1-9]?\\d)'
const IPV4_TEXT = `${IPV4_PART}(?:\\.${IPV4_PART}){3}`
const IPV4 = new RegExp(`^${IPV4_TEXT}$`)
const IPV4_WITH_PORT = new RegExp(`^(${IPV4_TEXT}):(\\d{1,5})$`)
const BRACKETED = /^\[([^\]]*)\](?::(\d{1,5}))?$/
/** The highest TCP port. */
const MAX_PORT = 65_535
const SURROUNDING_BLANKS = /^[ \t]+|[ \t]+$/g

/** Whether a port written after an address is one (absent counts: no port was written). */
const isPort = (digits: string | undefined): boolean =>
  digits === undefined || Number(digits) <= MAX_PORT

/**
 * An IPv6 address written back lower-cased, an IPv4-mapped one as the IPv4
 * address it carries, or `undefined` when the text is not one. A zone id is
 * not an address; an embedded IPv4 tail must be strict dotted decimal.
 */
const ipv6Address = (text: string): string | undefined => {
  if (!text.includes(':') || text.includes('%')) return undefined
  const lower = text.toLowerCase()
  if (lower.includes('.') && !IPV4.test(lower.slice(lower.lastIndexOf(':') + 1))) return undefined
  const groups = parseIpv6Groups(lower)
  if (groups === undefined) return undefined
  return isIpv4Mapped(groups) ? mappedIpv4Of(groups) : lower
}

/**
 * The address a forwarded value carries, or `undefined` when it is not one.
 *
 * After trimming spaces and tabs: an IPv4 address in strict dotted decimal (no
 * leading zero), or an IPv6 address (lower-cased; an IPv4-mapped one is the
 * IPv4 address it carries). A port (0 to 65535) is dropped (`198.51.100.7:51234`,
 * `[2001:db8::7]:443`); a larger number makes the value no address and brackets are removed. A zone id, a host name,
 * `unknown`, `_hidden`, an empty value and anything over 64 characters are not
 * addresses.
 */
export const toClientAddress = (value: string | undefined): string | undefined => {
  if (value === undefined) return undefined
  const trimmed = value.replace(SURROUNDING_BLANKS, '')
  if (trimmed === '' || trimmed.length > MAX_ADDRESS_LENGTH) return undefined
  if (IPV4.test(trimmed)) return trimmed
  const withPort = IPV4_WITH_PORT.exec(trimmed)
  if (withPort !== null) return isPort(withPort[2]) ? withPort[1] : undefined
  const bracketed = BRACKETED.exec(trimmed)
  if (bracketed === null) return ipv6Address(trimmed)
  return isPort(bracketed[2]) ? ipv6Address(bracketed[1] ?? '') : undefined
}

/**
 * Split an `X-Forwarded-For` value into its entries, left (furthest) to right
 * (nearest, written by the operator's own proxy). Blank entries are dropped so
 * `"a, , b"` cannot shift the index.
 */
export const parseForwardedForChain = (header: string | undefined): readonly string[] =>
  header === undefined
    ? []
    : header
        .split(',')
        .map((entry) => entry.trim())
        .filter((entry) => entry !== '')

/**
 * The entry a declared proxy wrote in a forwarding list: the one `hops` from
 * the right, or `undefined` when no proxy is declared (`hops` below 1) or the
 * list is shorter than `hops`. Proxies append, so the entry `hops` from the
 * right is the one the outermost declared proxy wrote; anything further left
 * came from before it. Every line of the header reaches here as one value,
 * joined by commas, so repeated lines read as one list. The one rule for
 * `X-Forwarded-For`, `X-Forwarded-Host` and `X-Forwarded-Proto`.
 */
export const forwardedEntryByHops = (
  header: string | undefined,
  hops: number
): string | undefined => {
  if (!Number.isInteger(hops) || hops < 1) return undefined
  const chain = parseForwardedForChain(header)
  return chain.length < hops ? undefined : chain[chain.length - hops]
}

/** The address the named header holds, when it holds exactly one. */
const namedHeaderAddress = (value: string | undefined): string | undefined =>
  value === undefined || value.length > MAX_NAMED_HEADER_LENGTH ? undefined : toClientAddress(value)

/**
 * The address a declared proxy supplied, or `undefined` when none did: no proxy
 * declared, a chain shorter than the hops, the selected entry or the named
 * header not an address.
 */
export const resolveVouchedAddress = (
  header: HeaderReader,
  settings: ClientAddressSettings
): string | undefined => {
  if (settings.trustedProxyHops <= 0) return undefined
  if (settings.clientIpHeader !== undefined) {
    return namedHeaderAddress(header(settings.clientIpHeader))
  }
  return toClientAddress(forwardedEntryByHops(header(FORWARDED_FOR), settings.trustedProxyHops))
}

/** The direct peer as an address, kept as given when it does not parse as one. */
const peerAddress = (socketPeer: string | undefined): string | undefined =>
  toClientAddress(socketPeer) ?? blankToUndefined(socketPeer)

/** Both readings of one request: the client address and the vouched address. */
export const resolveClientAddress = (
  header: HeaderReader,
  socketPeer: string | undefined,
  settings: ClientAddressSettings
): ClientAddressReading => {
  const vouchedAddress = resolveVouchedAddress(header, settings)
  return {
    clientAddress: vouchedAddress ?? peerAddress(socketPeer) ?? CLIENT_IP_FALLBACK,
    vouchedAddress,
  }
}

/** Whether the request carries `name` with a non-blank value. */
const carries = (header: HeaderReader, name: string): boolean =>
  blankToUndefined(header(name)) !== undefined

/**
 * Whether the request came through a proxy the operator did not declare: no
 * hops declared, and a forwarding header present (`X-Forwarded-For`,
 * `Forwarded`, `X-Real-IP`, `CF-Connecting-IP`, or the named header).
 */
export const carriesUndeclaredForwarding = (
  header: HeaderReader,
  settings: ClientAddressSettings
): boolean =>
  settings.trustedProxyHops <= 0 &&
  [FORWARDED_FOR, FORWARDED, REAL_IP, CF_CONNECTING_IP, settings.clientIpHeader].some(
    (name) => name !== undefined && carries(header, name)
  )

/**
 * The address a form's country rule may read, or `undefined` when none may.
 * With no proxy declared: the direct peer, unless a forwarding header says a
 * proxy stands in front undeclared. Behind a declared proxy: only the vouched
 * address, since the direct peer is then the proxy.
 */
export const resolveCountryGateAddress = (
  header: HeaderReader,
  socketPeer: string | undefined,
  settings: ClientAddressSettings
): string | undefined => {
  if (settings.trustedProxyHops >= 1) return resolveVouchedAddress(header, settings)
  if (carriesUndeclaredForwarding(header, settings)) return undefined
  return resolveClientAddress(header, socketPeer, settings).clientAddress
}

/** Something the operator should hear about, once, from the request that showed it. */
export type ClientAddressNotice =
  | { readonly kind: 'undeclared-proxy' }
  | {
      readonly kind: 'short-chain'
      readonly header: 'CF-Connecting-IP' | 'X-Real-IP'
      readonly hops: number
    }
  | { readonly kind: 'no-named-address'; readonly header: string }

/**
 * The notice this request calls for, if any:
 * - `undeclared-proxy`: no hops declared, and the request carries
 *   `X-Forwarded-For`, `Forwarded`, `X-Real-IP` or `CF-Connecting-IP`;
 * - `short-chain`: hops declared, no header named, a chain shorter than the
 *   hops, and the request carries `CF-Connecting-IP` or `X-Real-IP` (the first
 *   present, in that order);
 * - `no-named-address`: a header named, and the request carries no single
 *   address in it.
 */
export const clientAddressNoticeOf = (
  header: HeaderReader,
  settings: ClientAddressSettings
): ClientAddressNotice | undefined => {
  const { trustedProxyHops: hops, clientIpHeader } = settings
  if (hops <= 0) {
    return carriesUndeclaredForwarding(header, { trustedProxyHops: 0, clientIpHeader: undefined })
      ? { kind: 'undeclared-proxy' }
      : undefined
  }
  if (clientIpHeader !== undefined) {
    return namedHeaderAddress(header(clientIpHeader)) === undefined
      ? { kind: 'no-named-address', header: clientIpHeader }
      : undefined
  }
  if (parseForwardedForChain(header(FORWARDED_FOR)).length >= hops) return undefined
  if (carries(header, CF_CONNECTING_IP)) {
    return { kind: 'short-chain', header: 'CF-Connecting-IP', hops }
  }
  if (carries(header, REAL_IP)) return { kind: 'short-chain', header: 'X-Real-IP', hops }
  return undefined
}

/**
 * Whether `name` is a header that carries a client's address or a forwarded
 * host or scheme: the four forwarding headers, every `X-Forwarded-*`, and the
 * named header. A request the server makes to itself carries none of them.
 */
export const isForwardingHeaderName = (
  name: string,
  clientIpHeader: string | undefined
): boolean => {
  const lower = name.toLowerCase()
  return (
    lower === FORWARDED ||
    lower === REAL_IP ||
    lower === CF_CONNECTING_IP ||
    lower.startsWith('x-forwarded-') ||
    (clientIpHeader !== undefined && lower === clientIpHeader.toLowerCase())
  )
}

/**
 * The headers a request relayed on a visitor's behalf borrows so the session
 * binding sees what the visitor's request carried: the chain, the two
 * single-value headers, and the named header.
 */
export const addressHeaderNames = (clientIpHeader: string | undefined): readonly string[] => [
  FORWARDED_FOR,
  REAL_IP,
  CF_CONNECTING_IP,
  ...(clientIpHeader === undefined ? [] : [clientIpHeader.toLowerCase()]),
]

/**
 * The headers whose presence says a request was relayed by a proxy: the four
 * forwarding headers and the named header.
 */
export const relayedRequestHeaderNames = (
  clientIpHeader: string | undefined
): readonly string[] => [FORWARDED, ...addressHeaderNames(clientIpHeader)]
