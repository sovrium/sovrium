/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `SOVRIUM_EGRESS_ALLOW_HOSTS`: the only hosts an app-steered outbound request
 * or connection may reach (an http or webhook step, a table webhook, an SFTP,
 * FTP or SSH server, an outside database).
 *
 * The value is a comma-separated list. An entry is an exact host name or IP
 * address (`api.stripe.com`, `203.0.113.7`, `[2001:db8::7]`), or `*.` followed
 * by a suffix of at least two labels (`*.partner.example`), which matches every
 * subdomain of the suffix and never the suffix itself. A name matches in any
 * case and with or without a trailing dot, compared as the URL parser writes it
 * (internationalised names in punycode). A listed host is reached on any port.
 *
 * Unset, nothing is restricted. Set, it restricts: an entry wider than one host
 * or one suffix (a bare `*`, `*.com`, a range, a scheme, a path, a port, a user
 * name) refuses to start, naming the entry, and a value that lists no host at
 * all (only commas and spaces) refuses to start too, since it would read as
 * a restriction and allow nothing anyone meant. Pure: the value is a parameter.
 */

/** The variable that carries the list. */
export const EGRESS_ALLOW_HOSTS_VAR = 'SOVRIUM_EGRESS_ALLOW_HOSTS'

/** One listed entry: an exact host, or a suffix whose subdomains are allowed. */
export type EgressAllowedHost =
  | { readonly kind: 'exact'; readonly host: string }
  | { readonly kind: 'subdomains'; readonly suffix: string }

/** The list read: absent when unset, or why one entry refuses to start. */
type EgressAllowHostsReading =
  | { readonly ok: true; readonly hosts: readonly EgressAllowedHost[] | undefined }
  | { readonly ok: false; readonly refusal: string }

type EntryReading =
  | { readonly ok: true; readonly host: EgressAllowedHost }
  | { readonly ok: false; readonly why: string }

const refuse = (why: string): EntryReading => ({ ok: false, why })

const HINT =
  'list exact host names or IP addresses, or *. followed by a domain to allow its subdomains.'

/** The host as the URL parser writes it, lower-case and without a trailing dot, or `''`. */
const normalisedHost = (host: string): string => {
  const parsed = URL.parse(`http://${host}/`)
  if (parsed === null || parsed.port !== '' || parsed.username !== '') return ''
  return parsed.hostname.toLowerCase().replace(/\.$/, '')
}

/** What an entry holds that no host or suffix may: the reason it is refused, or `undefined`. */
const forbiddenShape = (entry: string): string | undefined => {
  if (entry.includes('://')) return 'a scheme'
  if (entry.includes('/')) return 'a network range or a path'
  if (entry.includes('@')) return 'a user name'
  if (/[\s?#\\%]/.test(entry)) return 'not a host name'
  return undefined
}

const PORT_REASON = 'a port (a listed host is reached on any port)'

/** Whether an entry writes a port: `host:port`, or `[v6]:port`. A bare IPv6 address writes none. */
const writesPort = (entry: string): boolean =>
  entry.startsWith('[') ? /\]:/.test(entry) : entry.split(':').length === 2

/** The entry as a URL host: a bare IPv6 address is bracketed, everything else is kept. */
const asHost = (entry: string): string =>
  !entry.startsWith('[') && entry.split(':').length > 2 ? `[${entry}]` : entry

const readSuffix = (entry: string): EntryReading => {
  const written = entry.slice(2)
  if (written.includes('*')) return refuse('a wildcard inside a name')
  const suffix = normalisedHost(written)
  if (suffix === '') return refuse('not a host name')
  if (!suffix.includes('.')) return refuse('a whole top-level domain')
  return { ok: true, host: { kind: 'subdomains', suffix } }
}

const readEntry = (entry: string): EntryReading => {
  const forbidden = forbiddenShape(entry)
  if (forbidden !== undefined) return refuse(forbidden)
  if (entry === '*') return refuse('every host (unset the variable to allow every public host)')
  if (entry.startsWith('*.')) return readSuffix(entry)
  if (entry.includes('*')) return refuse('a wildcard inside a name')
  // Checked on the text: the URL parser drops a scheme's default port (`:80`) silently.
  if (writesPort(entry)) return refuse(PORT_REASON)
  const host = normalisedHost(asHost(entry))
  if (host === '') return refuse('not a host name')
  return { ok: true, host: { kind: 'exact', host } }
}

/**
 * Read the list. Blank entries between commas are skipped; an unset or empty
 * variable restricts nothing, while one holding only commas and spaces is
 * refused.
 */
export const parseEgressAllowHosts = (raw: string | undefined): EgressAllowHostsReading => {
  if (raw === undefined || raw === '') return { ok: true, hosts: undefined }
  const entries = raw
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
  if (entries.length === 0) {
    return {
      ok: false,
      refusal: `${EGRESS_ALLOW_HOSTS_VAR} lists no host, so it would allow nothing; ${HINT} Unset it to allow every public host.`,
    }
  }
  const read = entries.map((entry) => ({ entry, reading: readEntry(entry) }))
  const refused = read.find(({ reading }) => !reading.ok)
  if (refused !== undefined && !refused.reading.ok) {
    return {
      ok: false,
      refusal: `${EGRESS_ALLOW_HOSTS_VAR}: "${refused.entry}" is not accepted (${refused.reading.why}); ${HINT}`,
    }
  }
  return { ok: true, hosts: read.flatMap(({ reading }) => (reading.ok ? [reading.host] : [])) }
}

/** Whether `url`'s host is allowed by the list (any port). */
export const allowsEgressHost = (
  hosts: readonly EgressAllowedHost[],
  url: Readonly<URL>
): boolean => {
  const hostname = url.hostname.toLowerCase().replace(/\.$/, '')
  return hosts.some((listed) =>
    listed.kind === 'exact'
      ? listed.host === hostname
      : hostname.endsWith(`.${listed.suffix}`) && hostname !== listed.suffix
  )
}
