/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { OAuthProvider } from './providers'

/**
 * What each social provider says about the address it returns, and the name
 * it writes itself by. Read by the load check beside `allowedEmailDomains`,
 * by the proof gate, and by every sign-in button.
 *
 *  - `verified-claim`: the provider says whether the address is verified, by
 *    a flag its own documentation defines as the address being confirmed, and
 *    an address it says is verified counts as proved.
 *  - `never-proves`: the provider never says so, or carries a flag whose
 *    meaning it does not document (Zoom's `verified`), or carries none the
 *    library can read (Facebook: no flag on `/me`, no `email_verified` in its
 *    ID token); its accounts hold an
 *    unproved address, are never linked to an existing account by address,
 *    and cannot sit beside `allowedEmailDomains`.
 *
 * `mayGiveNoAddress` marks a provider that can answer without any address
 * (X without the email permission): the auth library then invents an
 * `…@….placeholder.invalid` one, which never makes an account
 * ({@link isUnreachableAddress}).
 *
 * The record is keyed by the closed provider list, so a provider added to the
 * schema without a classification fails to compile, and the unit contract
 * fails too.
 */
export interface ProviderAddressRule {
  readonly name: string
  readonly proof: 'verified-claim' | 'never-proves'
  readonly mayGiveNoAddress: boolean
}

export const PROVIDER_ADDRESS_RULES: Readonly<Record<OAuthProvider, ProviderAddressRule>> = {
  google: { name: 'Google', proof: 'verified-claim', mayGiveNoAddress: false },
  github: { name: 'GitHub', proof: 'verified-claim', mayGiveNoAddress: false },
  microsoft: { name: 'Microsoft', proof: 'verified-claim', mayGiveNoAddress: false },
  slack: { name: 'Slack', proof: 'verified-claim', mayGiveNoAddress: false },
  gitlab: { name: 'GitLab', proof: 'verified-claim', mayGiveNoAddress: false },
  apple: { name: 'Apple', proof: 'verified-claim', mayGiveNoAddress: false },
  atlassian: { name: 'Atlassian', proof: 'never-proves', mayGiveNoAddress: false },
  discord: { name: 'Discord', proof: 'verified-claim', mayGiveNoAddress: false },
  dropbox: { name: 'Dropbox', proof: 'verified-claim', mayGiveNoAddress: false },
  facebook: { name: 'Facebook', proof: 'never-proves', mayGiveNoAddress: false },
  figma: { name: 'Figma', proof: 'never-proves', mayGiveNoAddress: false },
  kakao: { name: 'Kakao', proof: 'verified-claim', mayGiveNoAddress: false },
  linkedin: { name: 'LinkedIn', proof: 'verified-claim', mayGiveNoAddress: false },
  notion: { name: 'Notion', proof: 'never-proves', mayGiveNoAddress: false },
  salesforce: { name: 'Salesforce', proof: 'verified-claim', mayGiveNoAddress: false },
  spotify: { name: 'Spotify', proof: 'never-proves', mayGiveNoAddress: false },
  twitch: { name: 'Twitch', proof: 'verified-claim', mayGiveNoAddress: false },
  twitter: { name: 'X', proof: 'verified-claim', mayGiveNoAddress: true },
  zoom: { name: 'Zoom', proof: 'never-proves', mayGiveNoAddress: false },
}

/** The provider's rule, or `undefined` for a name outside the closed list. */
const ruleOf = (provider: string): ProviderAddressRule | undefined =>
  Object.hasOwn(PROVIDER_ADDRESS_RULES, provider)
    ? PROVIDER_ADDRESS_RULES[provider as OAuthProvider]
    : undefined

/** The name a provider writes itself by ("GitHub", "X"); an unknown name is left as given. */
export const providerBrandName = (provider: string): string => ruleOf(provider)?.name ?? provider

/** Whether the provider never says an address is verified. */
export const providerNeverProves = (provider: string): boolean =>
  ruleOf(provider)?.proof === 'never-proves'

/**
 * Whether `address` is one nobody can reach: missing, blank, or on the
 * reserved `.invalid` top-level domain (RFC 2606), where the auth library
 * writes the placeholder it invents for a provider that returned no address.
 * Such an address makes no account and opens no session, on any road.
 */
export const isUnreachableAddress = (address: unknown): boolean => {
  if (typeof address !== 'string') return true
  const trimmed = address.trim()
  const at = trimmed.lastIndexOf('@')
  if (at <= 0 || at === trimmed.length - 1) return true
  const domain = trimmed
    .slice(at + 1)
    .toLowerCase()
    .replace(/\.$/, '')
  return domain === 'invalid' || domain.endsWith('.invalid')
}

/**
 * What a person or an operator creating an account is told when its address
 * is one nobody can reach ({@link isUnreachableAddress}): an administrator's
 * account creation, a SCIM client, an invitation, a configured account.
 */
export const UNREACHABLE_ADDRESS_MESSAGE =
  'This address cannot be reached: an account needs an address its owner receives mail at.'

/** The refusal of an account at `address`, or `undefined` when its owner can be reached there. */
export const unreachableAddressRefusal = (address: unknown): string | undefined =>
  isUnreachableAddress(address) ? UNREACHABLE_ADDRESS_MESSAGE : undefined

/**
 * Beside `allowedEmailDomains`, the first social provider that could prove no
 * address, as a refusal naming it; `undefined` when every named provider can.
 */
export const validateSocialProvidersProve = (
  auth:
    | {
        readonly allowedEmailDomains?: unknown
        readonly strategies?: ReadonlyArray<{
          readonly type: string
          readonly providers?: readonly string[] | undefined
        }>
      }
    | undefined
): string | undefined => {
  if (!Array.isArray(auth?.allowedEmailDomains)) return undefined
  const oauth = (auth?.strategies ?? []).find((entry) => entry.type === 'oauth')
  const unproving = (oauth?.providers ?? []).find(providerNeverProves)
  return unproving === undefined
    ? undefined
    : `auth.strategies oauth provider "${unproving}" never says an address is verified, so with auth.allowedEmailDomains it could prove no address and would sign nobody in. Remove "${unproving}" from the oauth providers, or remove allowedEmailDomains.`
}
