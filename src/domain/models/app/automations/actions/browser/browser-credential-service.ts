/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A `browser/agent` credential, read the one way every reader reads it: the
 * schema's checks, the boot refusal of a host outside `allowedHosts`, and the
 * driver deciding where a credential may be typed.
 *
 * A credential is written in one of two forms:
 *
 * - the short form, a bare `$env.NAME` or `{{totp $env.NAME}}`: it belongs to
 *   the `allowedHosts` entries the host of a written-out `startUrl` matches;
 *   with a templated `startUrl`, to the only entry of `allowedHosts`;
 * - the long form `{ value, hosts }`: it belongs to the hosts it lists.
 *
 * Pure.
 */

import { isAllowedHost, isHostEntryAllowed, writtenOutUrl } from './browser-host-service'

/** A credential in its long form: the value and the hosts it belongs to. */
export interface BrowserCredentialDeclared {
  readonly value: string
  readonly hosts: readonly string[]
}

/** A credential as written: the short form, or `{ value, hosts }`. */
export type BrowserCredential = string | BrowserCredentialDeclared

/** The value a credential types, as written (`$env.NAME` or `{{totp $env.NAME}}`). */
export const credentialValueOf = (credential: BrowserCredential): string =>
  typeof credential === 'string' ? credential : credential.value

/**
 * The host patterns (in the `allowedHosts` syntax) a credential belongs to.
 *
 * `startUrl` is the start address AS WRITTEN in the config, before any
 * template is filled: a rendered address is chosen by the data the template
 * reads, and would let that data choose where a short-form credential is
 * typed. A short-form credential of an agent whose `startUrl` is templated and
 * whose `allowedHosts` holds several entries belongs to no host.
 */
export const credentialHostsOf = (
  credential: BrowserCredential,
  agent: { readonly startUrl: string; readonly allowedHosts: readonly string[] }
): readonly string[] => {
  if (typeof credential !== 'string') return credential.hosts
  const written = writtenOutUrl(agent.startUrl)
  if (written === undefined) return agent.allowedHosts.length === 1 ? agent.allowedHosts : []
  return agent.allowedHosts.filter((entry) => isAllowedHost(written, [entry]))
}

/** One host a credential is declared for that no entry of `allowedHosts` matches. */
export interface CredentialHostOutside {
  readonly credential: string
  readonly host: string
}

/** Every declared credential host outside `allowedHosts`, in the order written. */
export const credentialHostsOutside = (
  credentials: Readonly<Record<string, BrowserCredential>>,
  allowedHosts: readonly string[]
): readonly CredentialHostOutside[] =>
  Object.entries(credentials).flatMap(([credential, written]) =>
    typeof written === 'string'
      ? []
      : written.hosts
          .filter((host) => !isHostEntryAllowed(host, allowedHosts))
          .map((host) => ({ credential, host }))
  )
