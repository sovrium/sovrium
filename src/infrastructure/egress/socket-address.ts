/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The address an outbound socket is opened to, judged by the outbound guard by
 * the network it reaches: the one judge every socket dial of the engine asks
 * (an SFTP or FTP transfer, an SSH command, a database a table reads from), as
 * the guarded fetch is for HTTP.
 *
 * The declared host is held to `SOVRIUM_EGRESS_ALLOW_HOSTS` first, matched as
 * for an HTTP request (`isEgressHostAllowed`): a host the list does not name is
 * refused before its name is resolved, whatever the lifts below. A listed host
 * is reached on any port and is still judged by its addresses.
 *
 * The host is resolved once (an address literal is its own answer) and every
 * address it resolves to is judged: a private, loopback or link-local address,
 * or a cloud metadata one, refuses the connection, unless the operator lifted
 * the guard (`SOVRIUM_ALLOW_PRIVATE_OUTBOUND`) or listed the host and port in
 * `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS` (a listed host still never reaches a
 * link-local or metadata address). The socket then goes to the first address
 * judged, so a name that answers otherwise a moment later reaches nothing new;
 * a client that verifies TLS is handed the declared name as the server name,
 * never the name to resolve again.
 *
 * The host comes from the operator's configuration or environment, never from
 * request or run data, so the same lifts apply as for any operator-named
 * service.
 */

import { isIP } from 'node:net'
import {
  isPrivateOutboundHost,
  isReachableByListedHost,
} from '@/domain/kernel/url/outbound-host-class'
import { systemResolveHost, type ResolveHost } from '@/infrastructure/egress/host-resolution'
import { isEgressHostAllowed } from '@/infrastructure/process/egress-posture'
import {
  isListedPrivateOutboundHost,
  isSsrfRelaxed,
} from '@/infrastructure/process/security-posture'

/**
 * The address to dial, or why there is none: the name resolves to nothing
 * (`unresolved`), or the guard refuses the host or an address it resolves to
 * (`refused`).
 */
export type JudgedSocketAddress =
  | { readonly kind: 'address'; readonly address: string }
  | { readonly kind: 'unresolved' }
  | { readonly kind: 'refused' }

/** The host as a URL writes it: an IPv6 literal in brackets. */
const urlHost = (host: string): string => (isIP(host) === 6 ? `[${host}]` : host)

/** `host:port` as a URL the private-host list reads. */
const allowListUrl = (host: string, port: number): URL =>
  new URL(`tcp://${urlHost(host)}:${String(port)}`)

/** Stands for a host no URL can write: no list can name it. */
const UNWRITABLE_HOST = new URL('http://unwritable.invalid/')

/**
 * Whether `SOVRIUM_EGRESS_ALLOW_HOSTS` lets `host` be reached (always, when
 * unset). Read as an `http:` URL, the form the entries are normalised in: lower
 * case, punycode, one spelling per address.
 */
const isAllowedSocketHost = (host: string): boolean =>
  isEgressHostAllowed(URL.parse(`http://${urlHost(host)}/`) ?? UNWRITABLE_HOST)

const bareHost = (host: string): string => (host.endsWith('.') ? host.slice(0, -1) : host)

/** Whether the operator listed `host:port` in `SOVRIUM_ALLOW_PRIVATE_OUTBOUND_HOSTS`. */
export const isListedSocketHost = (host: string, port: number): boolean =>
  isListedPrivateOutboundHost(allowListUrl(bareHost(host), port))

/**
 * Judge `host` for a connection on `port`. `resolve` is the machine's resolver
 * (with the test hints it honours on a loopback deployment).
 */
export const judgeSocketAddress = async (
  host: string,
  port: number,
  resolve: ResolveHost = systemResolveHost
): Promise<JudgedSocketAddress> => {
  const bare = bareHost(host)
  if (!isAllowedSocketHost(bare)) return { kind: 'refused' }
  const addresses =
    isIP(bare) === 0
      ? await resolve(bare).catch((): readonly string[] => [])
      : ([bare] as readonly string[])
  const [first] = addresses
  if (first === undefined) return { kind: 'unresolved' }
  if (isSsrfRelaxed()) return { kind: 'address', address: first }
  const refuses = isListedSocketHost(bare, port)
    ? (address: string) => !isReachableByListedHost(address)
    : isPrivateOutboundHost
  return addresses.some((address) => refuses(address))
    ? { kind: 'refused' }
    : { kind: 'address', address: first }
}
