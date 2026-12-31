/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { envReferencesIn } from '../../env-reference-service'
import { resolveSignUpAllowed } from '../sign-up-service'
import type { SsoProvider, SsoRoleMapping } from './sso'

/**
 * The pure decisions behind single sign-on, shared by the server (which
 * provisions roles and refuses sign-ups) and the sign-in control (which routes
 * an email to its provider).
 */

/** The lowercase domain of an email address, or `undefined` when it has none. */
export const emailDomainOf = (email: string): string | undefined => {
  const at = email.lastIndexOf('@')
  if (at < 0 || at === email.length - 1) return undefined
  return email
    .slice(at + 1)
    .trim()
    .toLowerCase()
}

/** Whether `domain` is one of `owned`, or a subdomain of one. */
const domainIsOwned = (domain: string, owned: readonly string[]): boolean =>
  owned.some((candidate) => domain === candidate || domain.endsWith(`.${candidate}`))

/**
 * The provider that owns an email address's domain. A domain belongs to one
 * provider (validation refuses duplicates), so the first match is the only one.
 */
export const ssoProviderForEmail = <P extends { readonly domains?: readonly string[] }>(
  providers: readonly P[],
  email: string
): P | undefined => {
  const domain = emailDomainOf(email)
  if (domain === undefined) return undefined
  return providers.find((provider) => domainIsOwned(domain, provider.domains ?? []))
}

/**
 * The values a claim or attribute carries: a list stays a list, a single string
 * is one value, anything else carries none.
 */
export const claimValues = (value: unknown): readonly string[] => {
  if (typeof value === 'string') return value === '' ? [] : [value]
  if (Array.isArray(value))
    return value.filter((entry): entry is string => typeof entry === 'string')
  return []
}

/**
 * The role a mapping grants for the values a user carries.
 *
 * Entries are tried in the order written, and the first value the user carries
 * decides. Nothing matching falls back to the mapping's `default`, else to
 * `fallbackRole` (the app's `defaultRole`). A fallback is never allowed to be an
 * admin-tier role — validation already refuses such a `default`, and this guard
 * keeps the runtime from granting one even if the two drift: admin is reachable
 * only through an entry the author wrote.
 */
export const resolveSsoRole = (
  mapping: SsoRoleMapping,
  claim: unknown,
  fallbackRole: string,
  isAdminTierRole: (role: string) => boolean
): string => {
  const carried = new Set(claimValues(claim))
  const matched = Object.entries(mapping.map).find(([value]) => carried.has(value))
  if (matched !== undefined) return matched[1]
  const fallback = mapping.default ?? fallbackRole
  return isAdminTierRole(fallback) ? fallbackRole : fallback
}

/**
 * Whether a first sign-in through `provider` may create an account: the
 * provider's own `allowSignUp`, then `auth.allowSignUp`, then closed.
 */
export const ssoSignUpAllowed = (
  provider: Pick<SsoProvider, 'allowSignUp'>,
  appAllowSignUp: boolean | undefined
): boolean => resolveSignUpAllowed(provider.allowSignUp, appAllowSignUp)

/**
 * Whether a sign-in identity from `providerId` may NOT be added to an account
 * holding `email`: the address is on a domain a provider owns (subdomains and
 * letter case included, as {@link ssoProviderForEmail} reads it), and the
 * identity is neither the password (`credential`) nor one of the identity
 * providers. People on an owned domain add sign-ins through their provider.
 */
export const refusesIdentityOnOwnedDomain = (
  providers: readonly { readonly id: string; readonly domains?: readonly string[] }[],
  identity: { readonly providerId: string; readonly email: string }
): boolean =>
  identity.providerId !== 'credential' &&
  !providers.some((provider) => provider.id === identity.providerId) &&
  ssoProviderForEmail(providers, identity.email) !== undefined

/** A provider as the on-or-off judgement reads it: the settings that may name `$env.` values. */
export interface SsoProviderSettings {
  readonly id: string
  readonly oidc?: { readonly clientId?: string; readonly clientSecret?: string } | undefined
  readonly saml?:
    | {
        readonly metadata?: string | undefined
        readonly entityId?: string | undefined
        readonly entryPoint?: string | undefined
        readonly cert?: string | undefined
        readonly spEntityId?: string | undefined
      }
    | undefined
}

/** Every `$env.` variable a provider's credentials and addresses read, each once. */
export const ssoProviderVariables = (provider: SsoProviderSettings): readonly string[] => {
  const { oidc, saml } = provider
  const settings = [
    oidc?.clientId,
    oidc?.clientSecret,
    saml?.metadata,
    saml?.entityId,
    saml?.entryPoint,
    saml?.cert,
    saml?.spEntityId,
  ].filter((value): value is string => typeof value === 'string')
  return [...new Set(settings.flatMap(envReferencesIn))]
}

/**
 * The variables of `provider` that resolve to no value in `envLookup`, in the
 * order it names them: unset, empty, or nothing but spaces.
 */
export const unsetSsoProviderVariables = (
  provider: SsoProviderSettings,
  envLookup: Readonly<Record<string, string>>
): readonly string[] =>
  ssoProviderVariables(provider).filter((name) => (envLookup[name] ?? '').trim() === '')

/**
 * Whether a provider is ON: every `$env.` value it names resolves to a value
 * that is not empty (a value of spaces only counts as unset). A provider that is not on is OFF, and every road reads it
 * as never declared (its button, its sign-in, its callbacks, its metadata, the
 * email routing of its domains); its domains still belong to it, so no other
 * way in opens an account on them while it is off. The ONE judgement.
 */
export const isSsoProviderOn = (
  provider: SsoProviderSettings,
  envLookup: Readonly<Record<string, string>>
): boolean => unsetSsoProviderVariables(provider, envLookup).length === 0

/** The providers that are on, in their declared order. */
export const ssoProvidersOn = <P extends SsoProviderSettings>(
  providers: readonly P[],
  envLookup: Readonly<Record<string, string>>
): readonly P[] => providers.filter((provider) => isSsoProviderOn(provider, envLookup))

/** `A`, `A and B`, `A, B and C`. */
const listed = (names: readonly string[]): string =>
  names.length <= 1
    ? (names[0] ?? '')
    : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1] ?? ''}`

/**
 * The start-time line naming each provider that is off and the variables to
 * set, never a value: one line per provider.
 */
export const offSsoProviderWarnings = (
  providers: readonly SsoProviderSettings[],
  envLookup: Readonly<Record<string, string>>
): readonly string[] =>
  providers
    .map((provider) => ({ id: provider.id, unset: unsetSsoProviderVariables(provider, envLookup) }))
    .filter(({ unset }) => unset.length > 0)
    .map(
      ({ id, unset }) =>
        `Single sign-on provider "${id}" is off: set ${listed(unset)} to turn it on.`
    )
