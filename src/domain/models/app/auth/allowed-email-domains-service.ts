/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `auth.allowedEmailDomains`: whether an address may hold an account at all.
 *
 * Matched as a claim is (`domains-service.ts`): the part of the address after
 * its LAST `@`, in lower case with a trailing dot dropped, EQUAL to a listed
 * domain. A subdomain, a look-alike or an address with no domain is outside.
 * Without a list every address is inside. Pure: the auth block is a parameter.
 */

import { isGuestPlaceholderAddress } from './anonymous-sign-in-service'
import { addressDomain } from './domains-service'

/** The listed domains, lower case, or `undefined` when the app lists none. */
const listOf = (
  auth: { readonly allowedEmailDomains?: unknown } | undefined
): readonly string[] | undefined =>
  Array.isArray(auth?.allowedEmailDomains)
    ? (auth.allowedEmailDomains as readonly unknown[])
        .filter((entry): entry is string => typeof entry === 'string')
        .map((domain) => domain.toLowerCase())
    : undefined

/** Whether the app keeps its accounts to listed domains. */
export const restrictsEmailDomains = (
  auth: { readonly allowedEmailDomains?: unknown } | undefined
): boolean => listOf(auth) !== undefined

/**
 * Whether `address` may hold an account and a session. Anything that is not
 * an address of a listed domain is outside, a missing address included.
 */
export const emailDomainAllowed = (
  auth: { readonly allowedEmailDomains?: unknown } | undefined,
  address: unknown
): boolean => {
  const listed = listOf(auth)
  if (listed === undefined) return true
  // A guest account's placeholder is no address: no list ever names it.
  if (typeof address !== 'string' || isGuestPlaceholderAddress(address)) return false
  // Compared in their ASCII form: a domain holding any other character (a
  // letter that only lowercases into ASCII, such as the Kelvin sign) is
  // outside every list.
  if (/[^\x21-\x7e]/.test(address.slice(address.lastIndexOf('@') + 1).trim())) return false
  const domain = addressDomain(address)
  return domain !== undefined && listed.includes(domain)
}

/**
 * Whether an account may hold a credential: always without the list; with it,
 * only an account whose address is on a listed domain AND was proved (by its
 * verification link, a mailed link or code, or a provider that proves it). An
 * account made before the list, whose address was never proved, holds none.
 * A guest account (`isAnonymous`, holding the engine's placeholder) has no
 * address for the list to judge: it holds its guest session whatever the list,
 * and its placeholder never counts as a listed address.
 */
export const accountStandsInAllowedDomains = (
  auth: { readonly allowedEmailDomains?: unknown } | undefined,
  account:
    | { readonly email?: unknown; readonly emailVerified?: unknown; readonly isAnonymous?: unknown }
    | undefined
): boolean =>
  !restrictsEmailDomains(auth) ||
  // Read with the placeholder, or as a reader gives it (no address at all).
  (account?.isAnonymous === true &&
    (account.email === null ||
      account.email === undefined ||
      isGuestPlaceholderAddress(account.email))) ||
  (emailDomainAllowed(auth, account?.email) && account?.emailVerified === true)

/**
 * The first claimed domain the list does not name, as a refusal: a claim
 * opens sign-up to a domain, so a list that leaves it out would refuse the
 * very people the claim admits.
 */
export const validateClaimsAreAllowed = (
  auth:
    | {
        readonly allowedEmailDomains?: unknown
        readonly domains?: ReadonlyArray<{ readonly domain: string }> | undefined
      }
    | undefined
): string | undefined => {
  const listed = listOf(auth)
  if (listed === undefined) return undefined
  const unlisted = (auth?.domains ?? []).find(
    (claim) => !listed.includes(claim.domain.toLowerCase())
  )
  return unlisted === undefined
    ? undefined
    : `auth.domains claims "${unlisted.domain}", which auth.allowedEmailDomains does not list. Add it to allowedEmailDomains, or remove the claim.`
}

/**
 * The list turns verification on, so a password strategy may not turn it
 * off beside it: no password account could then ever count as inside the list.
 */
export const validateAllowedDomainsVerification = (
  auth:
    | {
        readonly allowedEmailDomains?: unknown
        readonly strategies?: ReadonlyArray<{
          readonly type: string
          readonly requireEmailVerification?: boolean | undefined
        }>
      }
    | undefined
): string | undefined => {
  if (listOf(auth) === undefined) return undefined
  const password = (auth?.strategies ?? []).find((entry) => entry.type === 'emailAndPassword')
  return password?.requireEmailVerification === false
    ? 'auth.allowedEmailDomains counts an address as inside the list only once its owner has proved it, so the emailAndPassword strategy may not set requireEmailVerification: false beside it. Remove requireEmailVerification: false, or remove allowedEmailDomains.'
    : undefined
}

/**
 * With the list, every single sign-on provider names the domains it signs in,
 * each one listed: a provider with none could prove no address, and one naming
 * a domain the list leaves out would prove addresses the list then refuses.
 * An OIDC provider reads the address from the standard `email` claim: its
 * `email_verified` speaks for that claim alone, so a provider mapping the
 * address from another could prove none.
 */
export const validateSsoProvidersAreAllowed = (
  auth:
    | {
        readonly allowedEmailDomains?: unknown
        readonly sso?: ReadonlyArray<{
          readonly id: string
          readonly domains?: readonly string[]
          readonly oidc?: { readonly claimMapping?: { readonly email?: string } } | undefined
        }>
      }
    | undefined
): string | undefined => {
  const listed = listOf(auth)
  if (listed === undefined) return undefined
  const refusals = (auth?.sso ?? []).map((provider) => {
    const claim = provider.oidc?.claimMapping?.email
    if (claim !== undefined && claim !== 'email') {
      return `auth.sso provider "${provider.id}" maps the address from the claim "${claim}" (oidc.claimMapping.email), and with auth.allowedEmailDomains a provider proves an address only through the standard email claim, the one its email_verified speaks for. Remove claimMapping.email, or remove allowedEmailDomains.`
    }
    const domains = provider.domains ?? []
    if (domains.length === 0) {
      return `auth.sso provider "${provider.id}" declares no domains, and with auth.allowedEmailDomains a provider signs in only addresses on its own domains. Add its domains, each one listed in allowedEmailDomains.`
    }
    const unlisted = domains.find((domain) => !listed.includes(domain.toLowerCase()))
    return unlisted === undefined
      ? undefined
      : `auth.sso provider "${provider.id}" declares the domain "${unlisted}", which auth.allowedEmailDomains does not list. Add it to allowedEmailDomains, or remove it from the provider.`
  })
  return refusals.find((refusal) => refusal !== undefined)
}
