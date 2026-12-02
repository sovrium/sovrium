/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { AuthDomainClaim } from './domains'

/**
 * Domain capture (`auth.domains`): which claim, if any, an address falls under.
 *
 * Matching is exact: the part of the address after its LAST `@`, compared in
 * lower case with any trailing dot dropped, equal to a claimed domain. A
 * subdomain is a different domain, and a look-alike that merely contains or
 * ends with the claimed letters never matches. Pure: the claims are a
 * parameter.
 */

/** The claims an auth block declares, typed loosely: callers hold narrow shapes. */
const claimsOf = (auth: { readonly domains?: unknown } | undefined): readonly AuthDomainClaim[] =>
  Array.isArray(auth?.domains) ? (auth.domains as readonly AuthDomainClaim[]) : []

/** The domain of an address, as it is compared: after the last `@`, lower case, no trailing dot. */
export const addressDomain = (address: string): string | undefined => {
  const at = address.lastIndexOf('@')
  if (at === -1) return undefined
  const domain = address
    .slice(at + 1)
    .trim()
    .toLowerCase()
    .replace(/\.$/, '')
  return domain === '' ? undefined : domain
}

/** The claim an address falls under, or `undefined`. */
export const claimFor = (
  auth: { readonly domains?: unknown } | undefined,
  address: unknown
): AuthDomainClaim | undefined => {
  if (typeof address !== 'string') return undefined
  const domain = addressDomain(address)
  if (domain === undefined) return undefined
  return claimsOf(auth).find((claim) => claim.domain.toLowerCase() === domain)
}

/** Whether the app claims any domain. */
export const claimsDomains = (auth: { readonly domains?: unknown } | undefined): boolean =>
  claimsOf(auth).length > 0
