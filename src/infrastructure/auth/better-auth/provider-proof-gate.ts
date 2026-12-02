/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { restrictsEmailDomains } from '@/domain/models/app/auth/allowed-email-domains-service'
import {
  anonymousStrategyOf,
  isGuestPlaceholderAddress,
} from '@/domain/models/app/auth/anonymous-sign-in-service'
import { phoneStrategyOf } from '@/domain/models/app/auth/phone-sign-in-service'
import { ssoProviderForEmail } from '@/domain/models/app/auth/sso/sso-service'
import {
  isUnreachableAddress,
  providerNeverProves,
} from '@/domain/models/app/auth/strategies/oauth/provider-address-service'
import {
  isWalletPlaceholderAddress,
  walletStrategyOf,
} from '@/domain/models/app/auth/wallet-sign-in-service'
import { REFUSED_SIGN_ON } from './plugins/sso-refused-answer'
import {
  refuseSocialIdentityOnSsoOwnedDomain,
  type ValidatedIdentity,
} from './sso-owned-domain-guard'
import type { Auth } from '@/domain/models/app/auth'
import type { SsoProvider } from '@/domain/models/app/auth/sso'

/**
 * What a provider's word may do to an account, judged in Better Auth's
 * `user.validateUserInfo` gate. Better Auth asks that gate before every
 * account it creates, every identity it attaches and every returning provider
 * sign-in, on every road (an identity provider's callback or assertion
 * consumer, a social callback, a social sign-in carrying an ID token, the
 * one-tap callback, and any road added later), and hands it the METHOD that
 * produced the address. The rule is therefore decided by where the address
 * came from, never by a list of request paths a new road could miss.
 *
 *  - A single sign-on provider attaches only to accounts on its own `domains`
 *    (the domain and its subdomains, as routing reads them), with or without
 *    `allowedEmailDomains`.
 *  - Under `allowedEmailDomains` a provider proves an address, or the account
 *    is neither made nor signed in: an OpenID Connect provider by asserting it
 *    verified (read from its validated claims here, never through an option
 *    that links on the provider's flag), a SAML provider by its signed
 *    assertion, each only for an address on its own `domains`, and a social
 *    provider by asserting it verified. A road that is no provider and not one
 *    of the engine's own (`ADDRESS_ROADS`) may make only an unproved account.
 *
 * An address a single sign-on provider proves is marked proved when its
 * account is made ({@link markedProvedBySso}), and at every returning sign-on
 * through it, before the session is opened ({@link markReturningProof}), since
 * Better Auth no longer copies the provider's flag onto it. So an account a
 * provider made before the list was set, stored unproved, signs in again.
 *
 * `email_verified` attests the standard `email` claim only: a provider whose
 * `claimMapping.email` names another claim proves nothing (and is refused at
 * load under the list).
 */

/** The methods Better Auth names for a provider's word about an address. */
export const PROVIDER_METHODS: ReadonlySet<string> = new Set(['oauth', 'sso-oidc', 'sso-saml'])

/**
 * The roads that are no provider: the address is typed and proved by the
 * engine itself (a mailed link or code, or later by its verification link),
 * or written by the operator (an administrator, the directory over SCIM).
 */
export const ADDRESS_ROADS: ReadonlySet<string> = new Set([
  'email-password',
  'magic-link',
  'email-otp',
  'admin',
  'scim',
])

/** What Better Auth's `user.validateUserInfo` gate is handed, as far as this rule reads it. */
export interface ProviderIdentity {
  readonly user: {
    readonly id?: unknown
    readonly email?: unknown
    readonly emailVerified?: unknown
  }
  readonly source: {
    readonly action: string
    readonly method: string
    readonly sso?: { readonly providerId: string; readonly profile?: unknown } | undefined
    readonly oauth?: { readonly providerId: string } | undefined
  }
}

/**
 * The answer that refuses the identity: the browser lands on the provider's
 * error page with Better Auth's own words for an existing account it will not
 * link, so an address with an account and an address without one read alike.
 */
export interface ProviderRefusal {
  readonly error: string
  readonly errorDescription: string
}

const refusal: ProviderRefusal = REFUSED_SIGN_ON

/** Whether a provider's claim reads as verified (a boolean, or the string some providers send). */
const assertsVerified = (claim: unknown): boolean => claim === true || claim === 'true'

/** Whether `email` is on one of `provider`'s own domains (a provider with none owns nothing). */
const onOwnDomains = (provider: SsoProvider, email: unknown): boolean =>
  typeof email === 'string' && ssoProviderForEmail([provider], email) !== undefined

/** Whether a single sign-on provider proves the address of `identity`. */
const ssoProves = (provider: SsoProvider, identity: ProviderIdentity): boolean => {
  if (!onOwnDomains(provider, identity.user.email)) return false
  if (identity.source.method === 'sso-saml') return true
  if ((provider.oidc?.claimMapping?.email ?? 'email') !== 'email') return false
  const profile = identity.source.sso?.profile as { readonly email_verified?: unknown } | undefined
  return assertsVerified(profile?.email_verified)
}

/** The decision for an identity from a single sign-on provider. */
const judgeSsoIdentity = (
  authConfig: Auth | undefined,
  identity: ProviderIdentity
): ProviderRefusal | undefined => {
  const providerId = identity.source.sso?.providerId
  const provider = (authConfig?.sso ?? []).find((candidate) => candidate.id === providerId)
  // A provider the configuration does not declare signs in nobody.
  if (provider === undefined) return refusal
  if (identity.source.action === 'link-account' && !onOwnDomains(provider, identity.user.email)) {
    return refusal
  }
  if (restrictsEmailDomains(authConfig) && !ssoProves(provider, identity)) return refusal
  return undefined
}

/**
 * Whether a social provider proved the address: it asserted it verified, and
 * it is not one of the providers that never say so (whatever the identity
 * carries, their word proves nothing).
 */
const socialProves = (identity: ProviderIdentity): boolean =>
  assertsVerified(identity.user.emailVerified) &&
  !providerNeverProves(identity.source.oauth?.providerId ?? '')

/**
 * Whether the identity is the one a guest, a phone or a wallet sign-in writes,
 * its strategy declared: the three roads that write an engine placeholder.
 */
const isGuestSignIn = (authConfig: Auth | undefined, identity: ProviderIdentity): boolean => {
  const method = identity.source.method as string
  if (method === 'wallet') {
    return (
      walletStrategyOf({ auth: authConfig }) !== undefined &&
      isWalletPlaceholderAddress(identity.user.email)
    )
  }
  const declared =
    method === 'anonymous'
      ? anonymousStrategyOf({ auth: authConfig }) !== undefined
      : method === 'phone-number' && phoneStrategyOf({ auth: authConfig }) !== undefined
  return declared && isGuestPlaceholderAddress(identity.user.email)
}

/**
 * The `user.validateUserInfo` decision: `undefined` lets the identity through,
 * a {@link ProviderRefusal} refuses it, as the provider fails for any other reason.
 *
 * First, on every road and with or without the list: an identity whose
 * address nobody can reach (none, or the `….placeholder.invalid` one the auth
 * library invents for a provider that returned no address, such as X without
 * the email permission) makes no account, joins none and opens no session.
 */
export const judgeProviderIdentity = (
  authConfig: Auth | undefined,
  identity: ProviderIdentity
): ProviderRefusal | undefined => {
  // A guest, phone or wallet sign-in's account holds a placeholder and no provider's word.
  if (isGuestSignIn(authConfig, identity)) return undefined
  if (isUnreachableAddress(identity.user.email)) return refusal
  const { method } = identity.source
  if (method === 'sso-oidc' || method === 'sso-saml') return judgeSsoIdentity(authConfig, identity)
  if (!restrictsEmailDomains(authConfig) || ADDRESS_ROADS.has(method)) return undefined
  // A social provider proves by asserting it verified; any other road cannot vouch at all.
  if (method === 'oauth') return socialProves(identity) ? undefined : refusal
  return identity.user.emailVerified === true ? refusal : undefined
}

/**
 * The addresses a single sign-on provider proved in the request under way,
 * keyed by Better Auth's endpoint context: the gate runs inside the very
 * account creation the `user.create.before` hook then sees, within that same
 * context.
 */
const provedBySso = new WeakMap<object, ReadonlySet<string>>()

/** Record that the identity's address was proved by its single sign-on provider. */
export const rememberSsoProof = (context: unknown, identity: ProviderIdentity): void => {
  const { email } = identity.user
  if (typeof context !== 'object' || context === null || typeof email !== 'string') return
  if (identity.source.method !== 'sso-oidc' && identity.source.method !== 'sso-saml') return
  const proved = provedBySso.get(context) ?? new Set<string>()
  provedBySso.set(context, new Set([...proved, email.toLowerCase()]))
}

/**
 * The account data a creation carries, marked proved when a single sign-on
 * provider proved its address in this request; unchanged otherwise.
 */
export const markedProvedBySso = (
  user: Readonly<Record<string, unknown>>,
  context: unknown
): Readonly<Record<string, unknown>> => {
  const { email } = user
  if (typeof context !== 'object' || context === null || typeof email !== 'string') return user
  return provedBySso.get(context)?.has(email.toLowerCase()) === true
    ? { ...user, emailVerified: true }
    : user
}

/**
 * The `user.validateUserInfo` gate this module adds: judge the identity, and
 * remember a single sign-on proof for the account creation that follows.
 */
export const providerProofGate =
  (authConfig: Auth | undefined) =>
  (identity: ProviderIdentity, context?: unknown): ProviderRefusal | undefined => {
    const refused = judgeProviderIdentity(authConfig, identity)
    if (refused === undefined && restrictsEmailDomains(authConfig)) {
      const { method } = identity.source
      if (method === 'sso-oidc' || method === 'sso-saml') rememberSsoProof(context, identity)
    }
    return refused
  }

/** The account a returning sign-on through a single sign-on provider proved, if any. */
const provedReturningAccount = (identity: ProviderIdentity): string | undefined => {
  const { action, method } = identity.source
  if (method !== 'sso-oidc' && method !== 'sso-saml') return undefined
  if (action !== 'sign-in' && action !== 'link-account') return undefined
  return typeof identity.user.id === 'string' ? identity.user.id : undefined
}

/** What marking an account proved reads of Better Auth's endpoint context. */
interface ProofWriteContext {
  readonly context?: {
    readonly internalAdapter?: {
      readonly findUserById: (
        id: string
      ) => Promise<{ readonly email?: unknown; readonly emailVerified?: unknown } | null>
      readonly updateUser: (id: string, data: { readonly emailVerified: true }) => Promise<unknown>
    }
  }
}

/** Whether the stored address is the one the provider asserted, compared case-folded. */
const sameAddress = (stored: unknown, asserted: unknown): boolean =>
  typeof stored === 'string' &&
  typeof asserted === 'string' &&
  stored.toLowerCase() === asserted.toLowerCase()

/**
 * Under the list, mark proved the existing account a single sign-on provider
 * just proved, before the session the sign-on opens is judged. Only called for
 * an identity the gate let through, so the provider proved the address it
 * asserted; Better Auth finds a returning account by the provider's account
 * key, so the account's stored address may be another one (an administrator
 * changed it, the provider renamed the person), and then nothing is proved.
 */
export const markReturningProof = async (
  authConfig: Auth | undefined,
  identity: ProviderIdentity,
  context: unknown
): Promise<void> => {
  if (!restrictsEmailDomains(authConfig)) return
  const userId = provedReturningAccount(identity)
  const adapter = (context as ProofWriteContext | undefined)?.context?.internalAdapter
  if (userId === undefined || adapter === undefined) return
  const stored = await adapter.findUserById(userId)
  if (stored === null || stored.emailVerified === true) return
  if (!sameAddress(stored.email, identity.user.email)) return
  await adapter.updateUser(userId, { emailVerified: true })
}

/**
 * Better Auth's `user.validateUserInfo` gate: a social identity never joins an
 * account on a domain an identity provider owns, then the provider's proof; a
 * returning sign-on that proves the address marks it proved.
 */
export const validateProviderIdentity = (authConfig: Auth | undefined) => {
  const ownedDomain = refuseSocialIdentityOnSsoOwnedDomain(authConfig)
  const proof = providerProofGate(authConfig)
  return async (
    identity: ProviderIdentity & ValidatedIdentity,
    context?: unknown
  ): Promise<ProviderRefusal | undefined> => {
    const refused = ownedDomain(identity) ?? proof(identity, context)
    if (refused === undefined) await markReturningProof(authConfig, identity, context)
    return refused
  }
}
