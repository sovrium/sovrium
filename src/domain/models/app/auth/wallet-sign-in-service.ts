/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Wallet sign-in (`auth.strategies[].type: wallet`), read and judged. Pure;
 * the app, the clock and every fact read from the store are parameters.
 *
 *  - A SIGN-IN is judged in one order: the signature, then the message (its
 *    domain, its URI, its chain id, its times), then its nonce, then the
 *    address. Every refusal is the same answer ({@link WALLET_REFUSED}), so an
 *    answer never tells whether an address holds an account; only the server
 *    log names the check that refused ({@link firstFailedWalletCheck}).
 *  - An ACCOUNT made by a wallet holds no address: the engine's placeholder,
 *    on the reserved `.invalid` domain, sits in the address column
 *    ({@link walletPlaceholderAddress}), and every reader reads it as none.
 */

import type {
  WalletChain,
  WalletSignInMessage,
} from '@/domain/kernel/identity/wallet-sign-in-message'

/** The route a nonce is asked through, under the auth mount. */
export const WALLET_NONCE_PATH = '/wallet/nonce'

/** The route a signed message is sent through, under the auth mount. */
export const WALLET_SIGN_IN_PATH = '/sign-in/wallet'

/** Requests each of the two routes takes per client address in the rate-limit window. */
export const WALLET_REQUESTS_PER_WINDOW = 20

/** How long an issued nonce can be used. */
export const WALLET_NONCE_LIFETIME_MS = 5 * 60 * 1000

/** How old a message's `Issued At` may be. */
export const WALLET_MESSAGE_MAX_AGE_MS = 5 * 60 * 1000

/** How far ahead of the server's clock a message's `Issued At` may be. */
export const WALLET_MESSAGE_CLOCK_SKEW_MS = 60 * 1000

/** The Ethereum chain ids accepted when the strategy lists none: mainnet. */
export const DEFAULT_ETHEREUM_CHAIN_IDS: readonly number[] = [1]

/** The domain of the placeholder in a wallet account's address column. */
export const WALLET_ADDRESS_DOMAIN = 'wallet.sovrium.invalid'

/** The start line of an app offering wallet sign-in without `BASE_URL`. */
export const WALLET_WITHOUT_BASE_URL_WARNING =
  'Wallet sign-in answers only on this machine until BASE_URL is set to the address people reach the app at.'

/** The start line of an app offering wallet sign-in without `BASE_URL` where it does not answer. */
export const WALLET_OFF_WITHOUT_BASE_URL_WARNING =
  'Wallet sign-in is off until BASE_URL is set to the address people reach the app at.'

/** The start line wallet sign-in owes without `BASE_URL`: whether it is served here, or off. */
export const walletStartWarning = (served: boolean): string =>
  served ? WALLET_WITHOUT_BASE_URL_WARNING : WALLET_OFF_WITHOUT_BASE_URL_WARNING

/** The one answer of every wallet sign-in that signs nobody in. */
export const WALLET_REFUSED = {
  code: 'UNAUTHORIZED',
  message: 'The wallet sign-in was refused.',
} as const

/** The wallet strategy, as this module reads it. */
export interface WalletStrategyConfig {
  readonly chains: readonly WalletChain[]
  readonly ethereumChainIds: readonly number[]
  readonly allowSignUp: boolean
}

/** The app as this module reads it. */
export interface WalletApp {
  readonly auth?:
    | {
        readonly strategies?: readonly {
          readonly type: string
          readonly chains?: unknown
          readonly ethereumChainIds?: unknown
          readonly allowSignUp?: unknown
        }[]
        readonly allowSignUp?: boolean | undefined
      }
    | undefined
}

const isChain = (value: unknown): value is WalletChain => value === 'ethereum' || value === 'solana'

/** The app's wallet strategy, or `undefined` when it declares none. */
export const walletStrategyOf = (app: WalletApp): WalletStrategyConfig | undefined => {
  const declared = (app.auth?.strategies ?? []).find((strategy) => strategy.type === 'wallet')
  if (declared === undefined) return undefined
  const chains = Array.isArray(declared.chains) ? declared.chains.filter(isChain) : []
  const ids = Array.isArray(declared.ethereumChainIds)
    ? declared.ethereumChainIds.filter((id): id is number => Number.isInteger(id) && id > 0)
    : []
  return {
    chains,
    ethereumChainIds: ids.length > 0 ? ids : DEFAULT_ETHEREUM_CHAIN_IDS,
    allowSignUp:
      typeof declared.allowSignUp === 'boolean'
        ? declared.allowSignUp
        : app.auth?.allowSignUp === true,
  }
}

/**
 * The placeholder stored in the address column of a wallet account: the
 * lower-case hex of the address bytes (20 for Ethereum, the 32 of a Solana
 * public key) on the reserved `.invalid` domain, so two addresses never share
 * one and no mail server accepts it.
 */
export const walletPlaceholderAddress = (addressBytes: Readonly<Uint8Array>): string =>
  `${Buffer.from(addressBytes).toString('hex')}@${WALLET_ADDRESS_DOMAIN}`

/** Whether `address` is the placeholder of a wallet account. */
export const isWalletPlaceholderAddress = (address: unknown): boolean =>
  typeof address === 'string' && address.trim().toLowerCase().endsWith(`@${WALLET_ADDRESS_DOMAIN}`)

/**
 * The name a wallet account is given: the first six and the last four
 * characters of the checksummed Ethereum address, the first four and the last
 * four of a Solana one.
 */
export const walletAccountName = (chain: WalletChain, address: string): string =>
  `${address.slice(0, chain === 'ethereum' ? 6 : 4)}…${address.slice(-4)}`

/** The address a wallet account is stored under: Ethereum in lower case, Solana as written. */
export const storedWalletAddress = (chain: WalletChain, address: string): string =>
  chain === 'ethereum' ? address.toLowerCase() : address

/** What a message must name to be this app's. */
export interface WalletExpectation {
  /** The authority (host and port) of the app's origin. */
  readonly authority: string
  /** The app's origin, such as `https://atelier-lumen.example`. */
  readonly origin: string
  readonly ethereumChainIds: readonly number[]
  readonly now: number
}

/** The origin of a URL, or `undefined` when it does not parse. */
const originOf = (url: string): string | undefined =>
  URL.canParse(url) ? new URL(url).origin : undefined

/** Why the message's times refuse it at `now`, or `undefined` when they hold. */
const walletTimesRefusal = (message: WalletSignInMessage, now: number): string | undefined => {
  const { issuedAt, expirationTime, notBefore } = message
  if (issuedAt === undefined) return 'issued at'
  if (now - issuedAt > WALLET_MESSAGE_MAX_AGE_MS) return 'issued at'
  if (issuedAt - now > WALLET_MESSAGE_CLOCK_SKEW_MS) return 'issued at'
  if (expirationTime !== undefined && expirationTime <= now) return 'expiration time'
  return notBefore !== undefined && notBefore > now ? 'not before' : undefined
}

/**
 * Why `message` is not one this app prepared for itself, or `undefined` when
 * it is: the domain, the URI, the chain id, then the times. The nonce is the
 * store's question and is asked after this.
 */
export const walletMessageRefusal = (
  message: WalletSignInMessage,
  expected: WalletExpectation
): string | undefined => {
  if (message.domain.toLowerCase() !== expected.authority.toLowerCase()) return 'domain'
  // A scheme written before the domain must be the one the app answers on.
  if (
    message.scheme !== undefined &&
    `${message.scheme.toLowerCase()}:` !== originScheme(expected)
  ) {
    return 'scheme'
  }
  if (originOf(message.uri) !== expected.origin) return 'uri'
  if (
    message.chain === 'ethereum' &&
    (message.chainId === undefined || !expected.ethereumChainIds.includes(message.chainId))
  ) {
    return 'chain id'
  }
  return walletTimesRefusal(message, expected.now)
}

/** The scheme of the app's origin, `https:` or `http:`; `''` when it does not parse. */
const originScheme = (expected: WalletExpectation): string =>
  URL.canParse(expected.origin) ? new URL(expected.origin).protocol : ''

/** What a sign-in is judged on, each read in its turn. */
export interface WalletSignInFacts {
  /** Whether the signature is the message's address's. */
  readonly signatureMatches: boolean
  /** Why the message is not this app's ({@link walletMessageRefusal}), when it is not. */
  readonly messageRefusal: string | undefined
  /** Whether the message's nonce was one the app issued, still unused and alive, and is now spent. */
  readonly nonceSpent: boolean
  /** Whether an account holds the address. */
  readonly accountExists: boolean
  /** Whether the strategy may make an account. */
  readonly allowSignUp: boolean
}

/** The check that refused a sign-in, for the server log; `undefined` when none did. */
export const firstFailedWalletCheck = (facts: WalletSignInFacts): string | undefined => {
  if (!facts.signatureMatches) return 'signature'
  if (facts.messageRefusal !== undefined) return facts.messageRefusal
  if (!facts.nonceSpent) return 'nonce'
  if (!facts.accountExists && !facts.allowSignUp) return 'sign-up closed'
  return undefined
}

/** What a sign-in does: refuse, sign an account in, or make one. */
export type WalletSignInOutcome =
  typeof WALLET_REFUSED | { readonly kind: 'sign-in' } | { readonly kind: 'sign-up' }

/**
 * The one judgement of a wallet sign-in. Every refusal, a bad signature and an
 * unknown address under closed sign-up alike, is the same value.
 */
export const judgeWalletSignIn = (facts: WalletSignInFacts): WalletSignInOutcome => {
  if (firstFailedWalletCheck(facts) !== undefined) return WALLET_REFUSED
  return facts.accountExists ? { kind: 'sign-in' } : { kind: 'sign-up' }
}
