/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The outbound egress an operator declares, read from the environment:
 * `SOVRIUM_EGRESS_ALLOW_HOSTS` (the only hosts an app-steered request or
 * socket may reach) and `SOVRIUM_EGRESS_PROXY` (the proxy every such request
 * leaves through; a socket does not). The readings are the domain's (`process-env/egress-*.ts`); this
 * module reads the variables, refuses a malformed value at boot, and answers
 * the two questions the guarded egress asks of each hop.
 *
 * Both ADD to the private-address guard and never relax it: a host the list
 * allows is still judged by `validateOutboundUrl` and the resolver, and a
 * proxied request is still resolved first, a name answering a private address
 * refused before anything is handed to the proxy (`host-resolution.ts`).
 */

import {
  allowsEgressHost,
  parseEgressAllowHosts,
  EGRESS_ALLOW_HOSTS_VAR,
  type EgressAllowedHost,
} from '@/domain/models/process-env/egress-allow-hosts'
import { EGRESS_PROXY_VAR, parseEgressProxy } from '@/domain/models/process-env/egress-proxy'

/** An environment as the readers take it. */
type EnvSource = Readonly<Record<string, string | undefined>>

/**
 * The refusal of a malformed `SOVRIUM_EGRESS_ALLOW_HOSTS` or
 * `SOVRIUM_EGRESS_PROXY`, naming the variable and the entry (a proxy password
 * replaced by `***`), or `undefined` when both are usable. Checked at boot.
 */
export const validateEgressEnv = (source: EnvSource = process.env): string | undefined => {
  const hosts = parseEgressAllowHosts(source[EGRESS_ALLOW_HOSTS_VAR])
  if (!hosts.ok) return hosts.refusal
  const proxy = parseEgressProxy(source[EGRESS_PROXY_VAR])
  return proxy.ok ? undefined : proxy.refusal
}

/** The list as last read, keyed by the value it was read from. */
let readHosts: {
  readonly raw: string | undefined
  readonly hosts: readonly EgressAllowedHost[] | undefined
} = { raw: undefined, hosts: undefined }

/**
 * The hosts `SOVRIUM_EGRESS_ALLOW_HOSTS` lists, or `undefined` when it is unset
 * (nothing restricted). Read once per value. A value the boot would refuse
 * reads as a list of NO host here, so a malformed list that somehow reached a
 * request allows nothing rather than everything.
 */
const egressAllowHosts = (source: EnvSource): readonly EgressAllowedHost[] | undefined => {
  const raw = source[EGRESS_ALLOW_HOSTS_VAR]
  if (raw === readHosts.raw) return readHosts.hosts
  const reading = parseEgressAllowHosts(raw)
  readHosts = { raw, hosts: reading.ok ? reading.hosts : [] }
  return readHosts.hosts
}

/** Whether `url`'s host may be reached under `SOVRIUM_EGRESS_ALLOW_HOSTS` (always, when unset). */
export const isEgressHostAllowed = (
  url: Readonly<URL>,
  source: EnvSource = process.env
): boolean => {
  const hosts = egressAllowHosts(source)
  return hosts === undefined || allowsEgressHost(hosts, url)
}

/**
 * The proxy `SOVRIUM_EGRESS_PROXY` declares, or `undefined` when none is. A
 * value the boot would refuse throws here rather than reading as "no proxy":
 * a request must never leave directly because its proxy was misspelt.
 */
export const declaredEgressProxy = (source: EnvSource = process.env): URL | undefined => {
  const reading = parseEgressProxy(source[EGRESS_PROXY_VAR])
  if (!reading.ok) throw new Error(reading.refusal)
  return reading.proxy
}
