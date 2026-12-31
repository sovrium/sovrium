/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `SOVRIUM_EGRESS_PROXY`: the HTTP proxy every app-steered outbound request
 * leaves through, which gives an instance one fixed outbound address.
 *
 * The value is an `http://` or `https://` URL naming a host and, optionally, a
 * port and credentials (`http://egress:secret@proxy.internal:3128`). Nothing
 * else: a path, a query, a fragment or another scheme (`socks5://`) refuses to
 * start, so a typo never sends traffic somewhere unintended, nor directly. The
 * refusal quotes the value with its password replaced by `***`, so a password
 * never reaches the log. Unset or empty, no proxy is declared. Pure: the value
 * is a parameter.
 */

/** The variable that names the proxy. */
export const EGRESS_PROXY_VAR = 'SOVRIUM_EGRESS_PROXY'

/** The proxy read: absent when unset, or why the value refuses to start. */
type EgressProxyReading =
  | { readonly ok: true; readonly proxy: URL | undefined }
  | { readonly ok: false; readonly refusal: string }

const HINT = 'write http://host:port or https://host:port, optionally with user:password@.'

/** The value as it may be printed: any password after `user:` replaced by `***`. */
export const redactProxyValue = (raw: string): string =>
  raw.replace(/^([a-z][a-z0-9+.-]*:\/\/[^:/@\s]*:)[^@/\s]*@/i, '$1***@')

/** What the parsed URL holds that a proxy address may not: the reason, or `undefined`. */
const forbiddenPart = (url: Readonly<URL>): string | undefined => {
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return 'only http and https proxies'
  if (url.hostname === '') return 'no host'
  if (url.pathname !== '/' && url.pathname !== '') return 'a path'
  if (url.search !== '' || url.hash !== '') return 'a query or a fragment'
  return undefined
}

/** Read the proxy address. */
export const parseEgressProxy = (raw: string | undefined): EgressProxyReading => {
  const value = (raw ?? '').trim()
  if (value === '') return { ok: true, proxy: undefined }
  const refuse = (why: string): EgressProxyReading => ({
    ok: false,
    refusal: `${EGRESS_PROXY_VAR}: "${redactProxyValue(value)}" is not accepted (${why}); ${HINT}`,
  })
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return refuse('no scheme')
  const url = URL.parse(value)
  if (url === null) return refuse('not a URL')
  const forbidden = forbiddenPart(url)
  return forbidden === undefined ? { ok: true, proxy: url } : refuse(forbidden)
}
