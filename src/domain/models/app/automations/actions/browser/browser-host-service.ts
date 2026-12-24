/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `allowedHosts` of a `browser/run` step, read the one way every reader
 * reads them: the boot check of a written-out `goto`, the driver's guard on
 * every request, and the page's `connect-src`.
 *
 * An entry names a host and, optionally, a port:
 *
 * - `app.example.com` matches that host on its scheme's default port only;
 * - `app.example.com:8443` matches that host on that port only;
 * - `*.example.com` matches any sub-domain of `example.com` — never
 *   `example.com` itself — on the default port.
 *
 * Names are compared lower-case. Pure.
 */

import { parseUrl } from '@/domain/kernel/url/parse-url'

interface HostEntry {
  readonly wildcard: boolean
  /** The host name, lower-case, without the `*.` of a wildcard. */
  readonly hostname: string
  /** The port as written, `''` when the entry names none. */
  readonly port: string
}

/** Read one `allowedHosts` entry. */
const parseHostEntry = (entry: string): HostEntry => {
  const lower = entry.trim().toLowerCase()
  const wildcard = lower.startsWith('*.')
  const rest = wildcard ? lower.slice(2) : lower
  const colon = rest.lastIndexOf(':')
  return colon === -1
    ? { wildcard, hostname: rest, port: '' }
    : { wildcard, hostname: rest.slice(0, colon), port: rest.slice(colon + 1) }
}

const entryMatches = (entry: HostEntry, hostname: string, port: string): boolean => {
  if (entry.port !== port) return false
  return entry.wildcard ? hostname.endsWith(`.${entry.hostname}`) : hostname === entry.hostname
}

/**
 * Whether `url` is on one of `allowedHosts`. A URL that does not parse, or
 * whose scheme carries no host (`data:`, `about:`), is on none of them.
 */
export const isAllowedHost = (url: string, allowedHosts: readonly string[]): boolean => {
  const parsed = parseUrl(url)
  if (parsed === undefined || parsed.hostname === '') return false
  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '')
  return allowedHosts
    .map(parseHostEntry)
    .some((entry) => entryMatches(entry, hostname, parsed.port))
}

/**
 * Whether a page standing at `address` is one a run may act on: an `http(s)`
 * page of `allowedHosts`, a `blob:` page such a page made, or the blank page
 * a session opens on. A page of any other scheme is on no list.
 */
export const isAllowedPage = (address: string, allowedHosts: readonly string[]): boolean => {
  if (/^about:blank(?:[?#]|$)/i.test(address)) return true
  const page = address.replace(/^blob:/i, '')
  return /^https?:/i.test(page) && isAllowedHost(page, allowedHosts)
}

/** Whether every host `inner` matches is also matched by `outer`. */
const entryCovers = (outer: HostEntry, inner: HostEntry): boolean => {
  if (outer.port !== inner.port) return false
  if (!outer.wildcard) return !inner.wildcard && inner.hostname === outer.hostname
  return (
    inner.hostname.endsWith(`.${outer.hostname}`) ||
    (inner.wildcard && inner.hostname === outer.hostname)
  )
}

/**
 * Whether a host entry (in the `allowedHosts` syntax, wildcard included) is
 * matched by an entry of `allowedHosts`: every host it names is then one the
 * browser may reach. `login.example.com` and `*.login.example.com` are within
 * `*.example.com`; `*.example.com` is within itself only, never within
 * `login.example.com`.
 */
export const isHostEntryAllowed = (entry: string, allowedHosts: readonly string[]): boolean => {
  const inner = parseHostEntry(entry)
  return allowedHosts.map(parseHostEntry).some((outer) => entryCovers(outer, inner))
}

/** The host (and port) of a URL as a person reads it, or the URL itself when it does not parse. */
export const hostOf = (url: string): string => parseUrl(url)?.host ?? url

/**
 * The CSP source list that lets a page talk to `allowedHosts` and nothing else:
 * each entry over `http`, `https`, `ws` and `wss`.
 */
export const allowedConnectSources = (allowedHosts: readonly string[]): string =>
  allowedHosts
    .map(parseHostEntry)
    .flatMap((entry) => {
      const host = `${entry.wildcard ? '*.' : ''}${entry.hostname}${entry.port === '' ? '' : `:${entry.port}`}`
      return ['http', 'https', 'ws', 'wss'].map((scheme) => `${scheme}://${host}`)
    })
    .join(' ')

/**
 * The URL a `goto` names when it is written out — no `{{…}}` in it — or
 * `undefined` for a templated one, which can only be checked when the step
 * runs.
 */
export const writtenOutUrl = (url: unknown): string | undefined =>
  typeof url === 'string' && !url.includes('{{') && !url.includes('$env.') ? url : undefined
