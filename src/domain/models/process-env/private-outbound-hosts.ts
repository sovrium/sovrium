/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` — the hosts that may reach a private
 * or loopback address while every other outbound request keeps the refusal.
 *
 * The value is a comma-separated list of exact host names or IP literals, each
 * optionally followed by `:port`: `ledger.internal,10.0.4.12:8443,[fd00::5]`.
 * A name matches in any case, compared as the URL parser writes it
 * (internationalised names in punycode); an IP literal matches by value, since
 * both sides are read by the same parser, so every spelling of one address is
 * one entry. An entry without a port matches every port; one with a port only
 * that effective port (443 or 80 when the URL writes none).
 *
 * Nothing wider can be written: a wildcard, a network range, a path, a user
 * name, an empty port or one outside 1 to 65535 is REFUSED, naming the entry,
 * so a typo never silently opens nothing, nor silently opens more.
 *
 * The outbound guard lifts only the private and loopback classes for a listed
 * host, never a link-local or cloud metadata address, a scheme rule or a
 * redirect rule. So an IP literal the guard would still refuse when listed can
 * never take effect, and it refuses to start too, naming the entry: it asks
 * the guard's own judgement (`isReachableByListedHost`, the pure host
 * classification the guard applies). A NAME is not judged here (nothing is
 * resolved at boot): a listed name that resolves to such an address is
 * refused when the request is made. Pure: the value is a parameter.
 */

import { isReachableByListedHost } from '@/domain/kernel/url/outbound-host-class'

/** The variable that carries the list. */
export const PRIVATE_OUTBOUND_HOSTS_VAR = 'SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS'

/** One listed host: as the URL parser writes it, and the port it is limited to, if any. */
export interface PrivateOutboundHost {
  /** Lower-case, punycode for a name; the parser's own spelling for an IP (`[…]` for IPv6). */
  readonly host: string
  readonly port?: number
}

/** The list read, or why one of its entries refuses to start. */
type PrivateOutboundHostsReading =
  | { readonly ok: true; readonly hosts: readonly PrivateOutboundHost[] }
  | { readonly ok: false; readonly refusal: string }

type EntryReading =
  | { readonly ok: true; readonly host: PrivateOutboundHost }
  | { readonly ok: false; readonly why: string }
  | { readonly ok: false; readonly neverReachable: true }

const refuse = (why: string): EntryReading => ({ ok: false, why })

/** Whether a parsed hostname is an IP literal: `[…]` for IPv6, four dotted numbers for IPv4. */
const isIpLiteral = (hostname: string): boolean =>
  hostname.startsWith('[') || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(hostname)

/** What an entry holds that no exact host may: the reason it is refused, or `undefined`. */
const forbiddenShape = (entry: string): string | undefined => {
  if (entry.includes('*')) return 'a wildcard'
  if (entry.includes('/')) return 'a network range or a path'
  if (entry.includes('@')) return 'a user name'
  // `.corp.example` is how a suffix is written elsewhere (`NO_PROXY`): no URL
  // host ever equals it, so accepting it would silently open nothing.
  if (entry.startsWith('.') || entry.includes('..')) return 'a suffix or an empty label'
  return /[\s?#\\%]/.test(entry) ? 'not a host name' : undefined
}

/** The host and the written port of an entry: `[v6]:port`, a bare IPv6, or `host:port`. */
const splitPort = (
  entry: string
): { readonly host: string; readonly port?: string } | { readonly why: string } => {
  if (entry.startsWith('[')) {
    const close = entry.indexOf(']')
    if (close === -1) return { why: 'not a host name' }
    const rest = entry.slice(close + 1)
    if (rest === '') return { host: entry.slice(0, close + 1) }
    return rest.startsWith(':')
      ? { host: entry.slice(0, close + 1), port: rest.slice(1) }
      : { why: 'not a host name' }
  }
  const colons = entry.split(':').length - 1
  if (colons > 1) return { host: `[${entry}]` }
  if (colons === 0) return { host: entry }
  const [host = '', port = ''] = entry.split(':')
  return { host, port }
}

const portOf = (written: string | undefined): number | undefined | 'invalid' => {
  if (written === undefined) return undefined
  if (!/^\d{1,5}$/.test(written)) return 'invalid'
  const port = Number(written)
  return port >= 1 && port <= 65_535 ? port : 'invalid'
}

/** The host as the URL parser writes it, or `''` when it reads no host. */
const parsedHostname = (host: string): string =>
  host === '' ? '' : (URL.parse(`http://${host}/`)?.hostname ?? '')

const readEntry = (entry: string): EntryReading => {
  const forbidden = forbiddenShape(entry)
  if (forbidden !== undefined) return refuse(forbidden)
  const split = splitPort(entry)
  if ('why' in split) return refuse(split.why)
  const port = portOf(split.port)
  if (port === 'invalid') return refuse('a port outside 1 to 65535')
  const hostname = parsedHostname(split.host)
  if (hostname === '') return refuse('not a host name')
  if (isIpLiteral(hostname) && !isReachableByListedHost(hostname)) {
    return { ok: false, neverReachable: true }
  }
  return {
    ok: true,
    host: { host: hostname.toLowerCase(), ...(port === undefined ? {} : { port }) },
  }
}

const LIST_HINT = 'list exact host names or IP addresses, each optionally followed by :port.'

/** The one-line refusal of `entry`, as written. */
const refusalOf = (entry: string, reading: Exclude<EntryReading, { ok: true }>): string =>
  'why' in reading
    ? `${PRIVATE_OUTBOUND_HOSTS_VAR}: "${entry}" is not accepted (${reading.why}); ${LIST_HINT}`
    : `${PRIVATE_OUTBOUND_HOSTS_VAR}: "${entry}" is never reachable (a link-local or cloud metadata address stays refused even when listed); ${LIST_HINT}`

/**
 * Read the list. Blank entries (a trailing comma, a space between commas) are
 * skipped; unset or empty lists nothing. Only an IP literal entry is judged
 * reachable or not; a name is not resolved here.
 */
export const parsePrivateOutboundHosts = (raw: string | undefined): PrivateOutboundHostsReading => {
  const entries = (raw ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
  const read = entries.map((entry) => ({ entry, reading: readEntry(entry) }))
  const refused = read.find(({ reading }) => !reading.ok)
  if (refused !== undefined && !refused.reading.ok) {
    return { ok: false, refusal: refusalOf(refused.entry, refused.reading) }
  }
  return {
    ok: true,
    hosts: read.flatMap(({ reading }) => (reading.ok ? [reading.host] : [])),
  }
}

/** The port a URL is sent to: the one it writes, else its scheme's default. */
const effectivePort = (url: Readonly<URL>): number => {
  if (url.port !== '') return Number(url.port)
  return url.protocol === 'https:' ? 443 : 80
}

/** Whether `url`'s host and effective port are listed. */
export const listsPrivateOutboundHost = (
  hosts: readonly PrivateOutboundHost[],
  url: Readonly<URL>
): boolean => {
  const hostname = url.hostname.toLowerCase()
  return hosts.some(
    (listed) =>
      listed.host === hostname && (listed.port === undefined || listed.port === effectivePort(url))
  )
}
