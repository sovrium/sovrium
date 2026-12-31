/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Schema } from 'effect'
import { OAuthProviderSchema } from './oauth/providers'

/**
 * The one description every branch's `type` carries. The option tree merges
 * the branches into a single `auth.strategies[].type` row and keeps a
 * description only when every branch agrees, so the three must share it.
 */
const STRATEGY_TYPE_DESCRIPTION =
  'Which sign-in strategy this entry configures: emailAndPassword (an email and a password), magicLink (a one-time link sent by email), oauth (a social provider such as Google or GitHub), anonymous (a guest account with no address, upgraded later), phone (a one-time code texted to a phone number) or wallet (a message signed with an Ethereum or Solana wallet).'

/**
 * The fewest characters `minPasswordLength` may ask for: the NIST SP 800-63B
 * floor for a memorised secret. An app may ask for more, never for less.
 */
export const MIN_PASSWORD_FLOOR = 8

/**
 * The most characters a password may have, on every app. It caps the hashing
 * work one sign-in attempt can cost the server; no option moves it.
 */
export const MAX_PASSWORD_LENGTH = 128

/**
 * The one description every `allowSignUp` key carries (magic link, phone and wallet):
 * the option tree merges them into a single `auth.strategies[].allowSignUp`
 * row and keeps a description only when every branch agrees.
 */
const STRATEGY_SIGN_UP_DESCRIPTION =
  'Whether this way in may create an account for someone who has none: a magic link asked for an address with no account, a texted code confirmed for a number with no account, or a wallet signature from an address with no account. false lets only existing accounts in this way, while the other sign-in ways keep auth.allowSignUp; true opens account creation this way alone.'

/**
 * Email and Password Strategy Schema
 *
 * Traditional credential-based authentication.
 *
 * @example
 * ```typescript
 * { type: 'emailAndPassword' }
 * { type: 'emailAndPassword', minPasswordLength: 12, requireEmailVerification: true }
 * ```
 */
export const EmailAndPasswordStrategySchema = Schema.Struct({
  type: Schema.Literal('emailAndPassword').pipe(
    Schema.annotate({ description: STRATEGY_TYPE_DESCRIPTION })
  ),
  minPasswordLength: Schema.optional(
    Schema.Finite.pipe(
      Schema.annotate({
        defaultNote: '8',
        description:
          'The fewest characters a password may have, from 8 to 128. A password is never longer than 128 characters, whatever this says.',
      }),
      Schema.check(
        Schema.makeFilter((value: number) => {
          if (value < MIN_PASSWORD_FLOOR) {
            return `minPasswordLength: ${String(value)} is below ${String(MIN_PASSWORD_FLOOR)}. A password needs at least ${String(MIN_PASSWORD_FLOOR)} characters on every app, so a shorter minimum is no longer accepted: write ${String(MIN_PASSWORD_FLOOR)} or more.`
          }
          return value <= MAX_PASSWORD_LENGTH
            ? true
            : `minPasswordLength: ${String(value)} is above ${String(MAX_PASSWORD_LENGTH)}, the most characters a password may have.`
        })
      )
    )
  ),
  requireEmailVerification: Schema.optional(
    Schema.Boolean.pipe(
      Schema.annotate({
        defaultNote:
          'true when the app also declares an oauth strategy or an auth.sso provider, false otherwise',
        description:
          'Require a confirmed email address before a password account signs in. On by default beside a federated way in (an oauth strategy or an SSO provider), which links accounts by their address; off otherwise.',
      })
    )
  ),
  autoSignIn: Schema.optional(
    Schema.Boolean.pipe(
      Schema.annotate({
        defaultNote: 'true',
        description: 'Auto sign in after signup (default: true)',
      })
    )
  ),
  rejectBreachedPasswords: Schema.optional(
    Schema.Boolean.pipe(
      Schema.annotate({
        defaultNote: 'false',
        description:
          'Refuse a new password that appears in a list of passwords exposed in data breaches. The list is the operator’s: a file named by SOVRIUM_BREACHED_PASSWORDS_FILE, or a range service named by SOVRIUM_BREACHED_PASSWORDS_RANGE_URL. A password already set keeps signing in.',
      })
    )
  ),
}).pipe(
  Schema.annotate({
    title: 'Email and Password Strategy',
    description: 'Traditional credential-based authentication strategy',
    examples: [
      { type: 'emailAndPassword' as const },
      { type: 'emailAndPassword' as const, minPasswordLength: 12 },
    ],
  })
)

/** @public */
export type EmailAndPasswordStrategy = Schema.Schema.Type<typeof EmailAndPasswordStrategySchema>

/**
 * Magic Link Strategy Schema
 *
 * Passwordless authentication via email link. A link lives 15 minutes
 * (a fixed lifetime, not an option) and is used once.
 *
 * @example
 * ```typescript
 * { type: 'magicLink' }
 * { type: 'magicLink', allowSignUp: false }
 * ```
 */
export const MagicLinkStrategySchema = Schema.Struct({
  type: Schema.Literal('magicLink').pipe(
    Schema.annotate({ description: STRATEGY_TYPE_DESCRIPTION })
  ),
  allowSignUp: Schema.optional(
    Schema.Boolean.pipe(
      Schema.annotate({
        description: STRATEGY_SIGN_UP_DESCRIPTION,
        defaultNote: 'auth.allowSignUp, itself false by default',
      })
    )
  ),
}).pipe(
  Schema.annotate({
    title: 'Magic Link Strategy',
    description: 'Passwordless authentication via email link',
    examples: [{ type: 'magicLink' as const }, { type: 'magicLink' as const, allowSignUp: false }],
  })
)

/** @public */
export type MagicLinkStrategy = Schema.Schema.Type<typeof MagicLinkStrategySchema>

/**
 * OAuth Strategy Schema
 *
 * Social login with OAuth providers.
 * Credentials are loaded from environment variables.
 *
 * @example
 * ```typescript
 * { type: 'oauth', providers: ['google', 'github'] }
 * ```
 */
export const OAuthStrategySchema = Schema.Struct({
  type: Schema.Literal('oauth').pipe(Schema.annotate({ description: STRATEGY_TYPE_DESCRIPTION })),
  providers: Schema.NonEmptyArray(OAuthProviderSchema).pipe(
    Schema.annotate({
      description: 'OAuth providers to enable. Credentials loaded from environment variables.',
    })
  ),
}).pipe(
  Schema.annotate({
    title: 'OAuth Strategy',
    description:
      'Social sign-in through built-in providers (Google, GitHub, Microsoft, Apple, Discord and others); credentials come from the environment.',
    examples: [{ type: 'oauth' as const, providers: ['google', 'github'] }],
  })
)

/** @public */
export type OAuthStrategy = Schema.Schema.Type<typeof OAuthStrategySchema>

/**
 * A number of whole days, written `<n>d`, between `min` and `max` days.
 */
const DAYS_PATTERN = /^[1-9]\d*d$/

const days = (
  key: string,
  bounds: { readonly min: number; readonly max: number; readonly defaultNote: string },
  description: string,
  example: string
) =>
  Schema.String.pipe(
    Schema.annotate({ description, defaultNote: bounds.defaultNote, examples: [example] }),
    Schema.check(
      Schema.makeFilter((value: string) => {
        if (!DAYS_PATTERN.test(value)) {
          return `auth.strategies[].${key}: ${JSON.stringify(value)} is not a number of days. Write a whole number followed by d, such as "${example}".`
        }
        const count = Number(value.slice(0, -1))
        return count >= bounds.min && count <= bounds.max
          ? true
          : `auth.strategies[].${key}: ${JSON.stringify(value)} is outside ${String(bounds.min)}d to ${String(bounds.max)}d.`
      })
    )
  )

/**
 * Anonymous Strategy Schema
 *
 * A visitor signs in as a guest: an account with no address and no password,
 * holding `role`, which she can later upgrade to a full account by signing
 * up from the guest session (the same account, so what she made stays hers).
 * Which roles `role` may name (a declared role, never an administrator role,
 * never the default role) is checked against the rest of the app.
 *
 * @example
 * ```typescript
 * { type: 'anonymous', role: 'guest' }
 * { type: 'anonymous', role: 'guest', deleteAfter: '7d' }
 * ```
 */
export const AnonymousStrategySchema = Schema.Struct({
  type: Schema.Literal('anonymous').pipe(
    Schema.annotate({ description: STRATEGY_TYPE_DESCRIPTION })
  ),
  role: Schema.String.pipe(
    Schema.annotate({
      description:
        'The role a guest account holds until it is upgraded. A role the app declares, held by guest accounts only: no other way of joining or of changing a role may give it, and it may not be an administrator role or the default role.',
      examples: ['guest'],
    }),
    Schema.check(Schema.isMinLength(1))
  ),
  deleteAfter: Schema.optional(
    days(
      'deleteAfter',
      { min: 1, max: 365, defaultNote: '30d' },
      'Delete a guest account, with everything erasing an account deletes, once nobody has used it for this many days. From 1d to 365d.',
      '30d'
    )
  ),
}).pipe(
  Schema.annotate({
    title: 'Anonymous Strategy',
    description:
      'Guest sign-in: a visitor gets an account with no address, holding a role of its own, and can turn it into a full account later by signing up from it.',
    examples: [
      { type: 'anonymous' as const, role: 'guest' },
      { type: 'anonymous' as const, role: 'guest', deleteAfter: '7d' },
    ],
  })
)

/** @public */
export type AnonymousStrategy = Schema.Schema.Type<typeof AnonymousStrategySchema>

/**
 * Phone Strategy Schema
 *
 * Sign-in by a one-time code texted to a phone number, through the
 * operator's SMS gateway (`SMS_GATEWAY_URL`, `SMS_ALLOWED_COUNTRY_CODES`). An
 * account made this way holds a confirmed number and no address. A code lives
 * 5 minutes (a fixed lifetime, not an option) and three tries.
 *
 * @example
 * ```typescript
 * { type: 'phone' }
 * { type: 'phone', allowSignUp: true }
 * ```
 */
export const PhoneStrategySchema = Schema.Struct({
  type: Schema.Literal('phone').pipe(Schema.annotate({ description: STRATEGY_TYPE_DESCRIPTION })),
  allowSignUp: Schema.optional(
    Schema.Boolean.pipe(
      Schema.annotate({
        description: STRATEGY_SIGN_UP_DESCRIPTION,
        defaultNote: 'auth.allowSignUp, itself false by default',
      })
    )
  ),
}).pipe(
  Schema.annotate({
    title: 'Phone Strategy',
    description:
      'Sign-in by a one-time code texted to a phone number, through the SMS gateway the operator configures.',
    examples: [{ type: 'phone' as const }, { type: 'phone' as const, allowSignUp: true }],
  })
)

/** @public */
export type PhoneStrategy = Schema.Schema.Type<typeof PhoneStrategySchema>

/**
 * Wallet Strategy Schema
 *
 * Sign-in by a message signed with a crypto wallet: an EIP-4361 message for
 * Ethereum, a Sign-In With Solana message for Solana. The engine issues the
 * message's nonce, checks the signature and the message itself, and never
 * calls a chain node. An account made this way holds the wallet's address and
 * no email address.
 *
 * Checked here: the chains are listed once each, and Ethereum chain ids are
 * positive integers given only when Ethereum is listed.
 *
 * @example
 * ```typescript
 * { type: 'wallet', chains: ['ethereum'] }
 * { type: 'wallet', chains: ['ethereum', 'solana'], ethereumChainIds: [1, 8453], allowSignUp: true }
 * ```
 */
export const WalletStrategySchema = Schema.Struct({
  type: Schema.Literal('wallet').pipe(Schema.annotate({ description: STRATEGY_TYPE_DESCRIPTION })),
  chains: Schema.Array(
    Schema.Literals(['ethereum', 'solana']).pipe(
      Schema.annotate({ description: 'A chain whose wallets may sign in: ethereum or solana.' })
    )
  ).pipe(
    Schema.annotate({
      description:
        'The chains whose wallets may sign in: ethereum (a message signed as EIP-4361 describes) and solana (a Sign-In With Solana message). Each listed once.',
      examples: [['ethereum', 'solana']],
    }),
    Schema.check(
      Schema.makeFilter((chains: readonly string[]) => {
        if (chains.length === 0) {
          return 'auth.strategies[].chains: no chain is listed. List ethereum, solana or both.'
        }
        const repeated = chains.find((chain, index) => chains.indexOf(chain) !== index)
        return repeated === undefined
          ? true
          : `auth.strategies[].chains lists ${JSON.stringify(repeated)} twice. List each chain once.`
      })
    )
  ),
  ethereumChainIds: Schema.optional(
    Schema.Array(
      Schema.Finite.pipe(
        Schema.annotate({ description: 'One Ethereum chain id, such as 1 for mainnet.' }),
        Schema.check(Schema.isInt(), Schema.isGreaterThan(0))
      )
    ).pipe(
      Schema.annotate({
        defaultNote: '[1]',
        description:
          'The chain ids an Ethereum message may name: 1 is mainnet, 10 Optimism, 8453 Base. A message naming any other chain id is refused. Only with ethereum in chains.',
        examples: [[1, 10, 8453]],
      })
    )
  ),
  allowSignUp: Schema.optional(
    Schema.Boolean.pipe(
      Schema.annotate({
        description: STRATEGY_SIGN_UP_DESCRIPTION,
        defaultNote: 'auth.allowSignUp, itself false by default',
      })
    )
  ),
}).pipe(
  Schema.annotate({
    title: 'Wallet Strategy',
    description:
      'Sign-in with an Ethereum or Solana wallet: the person signs a message the app prepares, and the signature is checked on the server, with no call to a chain.',
    examples: [
      { type: 'wallet' as const, chains: ['ethereum' as const] },
      {
        type: 'wallet' as const,
        chains: ['ethereum' as const, 'solana' as const],
        ethereumChainIds: [1, 8453],
      },
    ],
  }),
  Schema.check(
    Schema.makeFilter((strategy) =>
      strategy.ethereumChainIds === undefined || strategy.chains.includes('ethereum')
        ? true
        : 'auth.strategies[].ethereumChainIds is set, but ethereum is not in chains. Add ethereum to chains, or remove ethereumChainIds.'
    )
  )
)

/** @public */
export type WalletStrategy = Schema.Schema.Type<typeof WalletStrategySchema>

/**
 * Auth Strategy Schema
 *
 * Discriminated union of all supported authentication strategy types.
 * The `type` field determines which strategy configuration applies.
 *
 * @example
 * ```typescript
 * { type: 'emailAndPassword', minPasswordLength: 12 }
 * { type: 'magicLink' }
 * { type: 'oauth', providers: ['google', 'github'] }
 * ```
 */
export const AuthStrategySchema = Schema.Union([
  EmailAndPasswordStrategySchema,
  MagicLinkStrategySchema,
  OAuthStrategySchema,
  AnonymousStrategySchema,
  PhoneStrategySchema,
  WalletStrategySchema,
]).pipe(
  Schema.annotate({
    title: 'Auth Strategy',
    description:
      'Authentication strategy configuration. Discriminated by `type` field: emailAndPassword, magicLink, oauth, anonymous, phone or wallet.',
    examples: [
      { type: 'emailAndPassword' as const },
      { type: 'magicLink' as const },
      { type: 'oauth' as const, providers: ['google', 'github'] },
    ],
  })
)

export type AuthStrategy = Schema.Schema.Type<typeof AuthStrategySchema>

/**
 * Auth Strategies Array Schema
 *
 * Non-empty array of authentication strategies.
 * At least one strategy must be defined.
 *
 * Validates:
 * - At least one strategy is present
 * - No duplicate strategy types
 *
 * @example
 * ```typescript
 * [{ type: 'emailAndPassword' }]
 * [{ type: 'emailAndPassword', minPasswordLength: 12 }, { type: 'oauth', providers: ['google'] }]
 * ```
 */
export const AuthStrategiesSchema = Schema.Array(AuthStrategySchema)
  .annotate({
    description:
      'Ways a person can sign in: email and password, a magic link, a one-time code, or an external provider. Each way may appear only once. May be empty or omitted when auth.sso declares at least one identity provider (an SSO-only app); otherwise at least one is required.',
  })
  .pipe(
    Schema.check(
      Schema.makeFilter((strategies) => {
        const types = strategies.map((s) => s.type)
        const uniqueTypes = new Set(types)
        if (uniqueTypes.size !== types.length) {
          return 'Duplicate strategy types are not allowed. Each strategy type can only appear once.'
        }
        return undefined
      })
    ),
    Schema.annotate({
      title: 'Auth Strategies',
      description:
        'Array of authentication strategies, no duplicates. At least one is required unless auth.sso declares an identity provider.',
      examples: [
        [{ type: 'emailAndPassword' as const }],
        [
          { type: 'emailAndPassword' as const, minPasswordLength: 12 },
          { type: 'oauth' as const, providers: ['google'] },
        ],
      ],
    })
  )

/** @public */
export type AuthStrategies = Schema.Schema.Type<typeof AuthStrategiesSchema>
