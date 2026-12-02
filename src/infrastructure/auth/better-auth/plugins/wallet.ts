/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Sign-in with an Ethereum or a Solana wallet (`auth.strategies[].type:
 * wallet`), mounted only when the strategy is declared: an app without it
 * answers `404` on both routes, as on a route that does not exist.
 *
 *  - `POST /wallet/nonce` `{ chain }`: a nonce of letters and digits, kept as
 *    a verification value for five minutes and spent by its first use. A chain
 *    the strategy does not list answers `404`.
 *  - `POST /sign-in/wallet` `{ chain, message, signature }`: the signature is
 *    checked first (`wallet/ethereum-signature.ts`, `wallet/solana-signature.ts`,
 *    no chain node called), then the message (`wallet-sign-in-service.ts`): its
 *    domain is this app's authority (and a scheme it writes, the origin's), its
 *    URI on this app's origin, its chain id
 *    listed, its `Issued At` at most five minutes old; then its nonce is spent;
 *    then the address is looked up. Every refusal answers the same `401`; a
 *    body or a message that does not read answers `400 VALIDATION_ERROR`. A
 *    sign-in that stands opens a session through the library's own
 *    `createSession`, so the session limits, the network rules and a ban apply.
 *
 * The app's origin is `BASE_URL`; without it, the routes answer only in a dev
 * session on the developer's own server, to a request made on that machine
 * with no forwarding header (`own-machine-origin.ts`); anything else answers
 * 404 on both routes before anything is read or written.
 *
 * The address and the signature are never logged, only the check that refused.
 */

import { randomInt } from 'node:crypto'
import { APIError, createAuthEndpoint, formCsrfMiddleware } from 'better-auth/api'
import { setSessionCookie } from 'better-auth/cookies'
import { Option, Schema } from 'effect'
import { decodeBase58 } from '@/domain/kernel/format/base58'
import {
  parseEthereumSignInMessage,
  parseSolanaSignInMessage,
  type WalletChain,
  type WalletSignInMessage,
} from '@/domain/kernel/identity/wallet-sign-in-message'
import { walletNonceRequestSchema, walletSignInRequestSchema } from '@/domain/models/api/auth/auth'
import {
  firstFailedWalletCheck,
  judgeWalletSignIn,
  storedWalletAddress,
  WALLET_NONCE_LIFETIME_MS,
  WALLET_NONCE_PATH,
  WALLET_REFUSED,
  WALLET_SIGN_IN_PATH,
  walletAccountName,
  walletMessageRefusal,
  walletPlaceholderAddress,
  walletStrategyOf,
  type WalletStrategyConfig,
} from '@/domain/models/app/auth/wallet-sign-in-service'
import { declaredBaseUrl } from '@/domain/models/process-env/server'
import {
  checksumEthereumAddress,
  isEthereumSignatureOf,
} from '@/infrastructure/auth/wallet/ethereum-signature'
import { isSolanaSignatureOf } from '@/infrastructure/auth/wallet/solana-signature'
import { logDebug, logInfo } from '@/infrastructure/logging/logger'
import { notFoundError } from '../auth-not-found'
import {
  deleteAccountUnlessHeld,
  openWalletAccount,
  type WalletAccountStore,
} from '../wallet-accounts'
import { ownMachineOrigin } from './own-machine-origin'
import type { AuthHookContext } from '../auth-database-hooks'
import type { Auth } from '@/domain/models/app/auth'
import type { ServerListener } from '@/infrastructure/process/developer-server'
import type { GenericEndpointContext } from '@better-auth/core'
import type { BetterAuthPlugin } from 'better-auth'

type WalletCtx = GenericEndpointContext

/** An account row, as these routes read it. */
interface WalletUser {
  readonly id: string
  readonly name?: string | null
  readonly email?: string | null
}

/** A wallet address row, as these routes read it. */
interface WalletAddressRow {
  readonly userId: string
}

const decodeNonceBody = Schema.decodeUnknownOption(walletNonceRequestSchema)
const decodeSignInBody = Schema.decodeUnknownOption(walletSignInRequestSchema)

/** A body or a message that does not read. */
const unreadable = (): APIError =>
  APIError.from('BAD_REQUEST', {
    code: 'VALIDATION_ERROR',
    message: 'The wallet sign-in request could not be read.',
  })

/** The one refusal of a sign-in that signs nobody in, whatever refused it. */
const refused = (): APIError => APIError.from('UNAUTHORIZED', WALLET_REFUSED)

const NONCE_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789'

/** A fresh nonce of 24 letters and digits from the engine's secure random source. */
const freshNonce = (): string =>
  Array.from({ length: 24 }, () => NONCE_ALPHABET[randomInt(0, NONCE_ALPHABET.length)]).join('')

/** The verification identifier a nonce is kept under: per chain, so it is spent for one only. */
const nonceIdentifier = (chain: WalletChain, nonce: string): string =>
  `wallet-nonce:${chain}:${nonce}`

/** The strategy, mounted with the plugin; a chain it does not list answers 404. */
const listedChain = (strategy: WalletStrategyConfig, chain: WalletChain): WalletChain => {
  if (!strategy.chains.includes(chain)) throw notFoundError()
  return chain
}

/**
 * The two routes' options: a POST behind the auth library's origin check, the
 * very middleware its own sign-in routes run (`/sign-in/email`), so a request
 * from another site is refused as there.
 */
const WALLET_ENDPOINT_OPTIONS = { method: 'POST' as const, use: [formCsrfMiddleware] }

/** `POST /wallet/nonce`. */
const nonceEndpoint = (strategy: WalletStrategyConfig, listener: ServerListener | undefined) =>
  createAuthEndpoint(WALLET_NONCE_PATH, WALLET_ENDPOINT_OPTIONS, async (ctx) => {
    servedOrigin(ctx, listener)
    const body = Option.getOrUndefined(decodeNonceBody(ctx.body))
    if (body === undefined) throw unreadable()
    const chain = listedChain(strategy, body.chain)
    const nonce = freshNonce()
    await ctx.context.internalAdapter.createVerificationValue({
      identifier: nonceIdentifier(chain, nonce),
      value: chain,
      expiresAt: new Date(Date.now() + WALLET_NONCE_LIFETIME_MS),
    })
    return ctx.json({ nonce })
  })

/**
 * The origin a message must name: `BASE_URL`, whatever the bind; without it,
 * only in a dev session on the developer's own server and machine, the origin
 * the request reached there (`own-machine-origin.ts`, judged for `listener`,
 * the server this instance serves). Otherwise `undefined`, and both routes
 * answer 404 before anything is read or written.
 */
const appOriginOf = (ctx: WalletCtx, listener: ServerListener | undefined): string | undefined => {
  const declared = declaredBaseUrl(process.env) ?? ownMachineOrigin(ctx.headers, listener)
  return declared !== undefined && URL.canParse(declared) ? new URL(declared).origin : undefined
}

/** The app's origin for this request, or the 404 of a route that does not exist. */
const servedOrigin = (ctx: WalletCtx, listener: ServerListener | undefined): string => {
  const origin = appOriginOf(ctx, listener)
  if (origin === undefined) throw notFoundError()
  return origin
}

/** The message, read for its chain; `undefined` when it does not read. */
const readMessage = (chain: WalletChain, text: string): WalletSignInMessage | undefined =>
  chain === 'ethereum'
    ? parseEthereumSignInMessage(text, checksumEthereumAddress)
    : parseSolanaSignInMessage(text)

/** Whether the signature is the message's address's. */
const signatureMatches = (message: WalletSignInMessage, text: string, signature: string) =>
  message.chain === 'ethereum'
    ? isEthereumSignatureOf(text, signature, message.address)
    : isSolanaSignatureOf(text, signature, message.address)

/** The bytes the address writes: 20 for Ethereum, the 32 of a Solana public key. */
const addressBytesOf = (message: WalletSignInMessage): Uint8Array =>
  message.chain === 'ethereum'
    ? Uint8Array.from(Buffer.from(message.address.slice(2), 'hex'))
    : (decodeBase58(message.address) ?? new Uint8Array())

/** The account holding `address` on `chain`, if any. */
const holderOf = async (
  ctx: WalletCtx,
  chain: WalletChain,
  address: string
): Promise<WalletUser | null> => {
  const row = await ctx.context.adapter.findOne<WalletAddressRow>({
    model: 'walletAddress',
    where: [
      { field: 'chain', value: chain },
      { field: 'address', value: address },
    ],
  })
  if (row === null) return null
  return (await ctx.context.internalAdapter.findUserById(row.userId)) as WalletUser | null
}

/** The library's writes and reads a first sign-in makes, for `openWalletAccount`. */
const accountStoreOf = (
  ctx: WalletCtx,
  hookContext: AuthHookContext | undefined
): WalletAccountStore => ({
  createUser: (data) =>
    ctx.context.internalAdapter.createUser<WalletUser>(data, { method: 'wallet' as never }),
  findUserByEmail: async (email) =>
    ((await ctx.context.internalAdapter.findUserByEmail(email))?.user as WalletUser | undefined) ??
    null,
  deleteUserUnlessHeld: async (id) => {
    const database = hookContext?.database
    if (database === undefined) return ctx.context.internalAdapter.deleteUser(id)
    return deleteAccountUnlessHeld(database, id)
  },
  completeSignUp: async (user) => (await hookContext?.heldSignUps?.settle(user.id)) === true,
  // At debug level: every concurrent loser of a first sign-in finds the hold settled.
  noHeldSignUp: () => {
    logDebug('[auth] A wallet sign-in signed in an account with no sign-up held to settle')
  },
  abandonSignUp: (user) => hookContext?.heldSignUps?.drop(user.id),
  createWalletRow: async (row) => {
    await ctx.context.adapter.create({ model: 'walletAddress', data: { ...row } })
  },
  hasWalletRow: async (chain, address) =>
    (await ctx.context.adapter.findOne<WalletAddressRow>({
      model: 'walletAddress',
      where: [
        { field: 'chain', value: chain },
        { field: 'address', value: address },
      ],
    })) !== null,
})

/** Make the account of a first sign-in: no address, named after the wallet, its address kept. */
const makeAccount = (
  ctx: WalletCtx,
  hookContext: AuthHookContext | undefined,
  message: WalletSignInMessage,
  address: string
): Promise<WalletUser> =>
  openWalletAccount(accountStoreOf(ctx, hookContext), {
    placeholder: walletPlaceholderAddress(addressBytesOf(message)),
    name: walletAccountName(message.chain, message.address),
    chain: message.chain,
    address,
    chainId: message.chain === 'ethereum' ? (message.chainId ?? null) : null,
  })

/**
 * Judge a read message in its one order (signature, message, nonce, account),
 * answering the account to sign in, `null` for a sign-up, or throwing the one
 * refusal, the check that refused written to the log.
 */
const judged = async (
  ctx: WalletCtx,
  strategy: WalletStrategyConfig,
  read: {
    readonly message: WalletSignInMessage
    readonly text: string
    readonly signature: string
    readonly origin: string
  }
): Promise<WalletUser | null> => {
  const { message, origin } = read
  const signed = signatureMatches(message, read.text, read.signature)
  const messageRefusal = signed
    ? walletMessageRefusal(message, {
        authority: new URL(origin).host,
        origin,
        ethereumChainIds: strategy.ethereumChainIds,
        now: Date.now(),
      })
    : undefined
  // Spent only by a message the app would accept: a refused one spends nobody's nonce.
  const nonceSpent =
    signed && messageRefusal === undefined
      ? (await ctx.context.internalAdapter.consumeVerificationValue(
          nonceIdentifier(message.chain, message.nonce)
        )) !== null
      : false
  const address = storedWalletAddress(message.chain, message.address)
  const holder = nonceSpent ? await holderOf(ctx, message.chain, address) : null
  const facts = {
    signatureMatches: signed,
    messageRefusal,
    nonceSpent,
    accountExists: holder !== null,
    allowSignUp: strategy.allowSignUp,
  }
  if (judgeWalletSignIn(facts) !== WALLET_REFUSED) return holder
  logInfo(`[auth] A wallet sign-in was refused: ${firstFailedWalletCheck(facts) ?? 'unknown'}`)
  throw refused()
}

/** `POST /sign-in/wallet`. */
const signInEndpoint = (
  strategy: WalletStrategyConfig,
  hookContext: AuthHookContext | undefined,
  listener: ServerListener | undefined
) =>
  createAuthEndpoint(WALLET_SIGN_IN_PATH, WALLET_ENDPOINT_OPTIONS, async (ctx) => {
    const origin = servedOrigin(ctx, listener)
    const body = Option.getOrUndefined(decodeSignInBody(ctx.body))
    if (body === undefined) throw unreadable()
    const message = readMessage(listedChain(strategy, body.chain), body.message)
    if (message === undefined) throw unreadable()
    const holder = await judged(ctx, strategy, {
      message,
      text: body.message,
      signature: body.signature,
      origin,
    })
    const user =
      holder ??
      (await makeAccount(
        ctx,
        hookContext,
        message,
        storedWalletAddress(message.chain, message.address)
      ))
    const opened = await ctx.context.internalAdapter.createSession(user.id)
    await setSessionCookie(ctx, { session: opened, user: user as never })
    return ctx.json({
      redirect: false,
      token: opened.token,
      user: { id: user.id, name: user.name ?? null, email: null },
    })
  })

/** The wallet address table, as the library's adapter reads and writes it. */
const WALLET_SCHEMA = {
  walletAddress: {
    fields: {
      userId: {
        type: 'string',
        required: true,
        references: { model: 'user', field: 'id', onDelete: 'cascade' },
      },
      chain: { type: 'string', required: true },
      address: { type: 'string', required: true },
      chainId: { type: 'number', required: false },
      createdAt: { type: 'date', required: true },
    },
  },
} as const

/** The wallet sign-in plugin for `authConfig`, or none when it declares no wallet strategy. */
export const buildWalletPlugin = (
  authConfig: Auth | undefined,
  hookContext?: AuthHookContext,
  listener?: ServerListener
): readonly BetterAuthPlugin[] => {
  const strategy = walletStrategyOf({ auth: authConfig })
  if (strategy === undefined) return []
  return [
    {
      id: 'sovrium-wallet',
      schema: WALLET_SCHEMA,
      endpoints: {
        walletNonce: nonceEndpoint(strategy, listener),
        signInWallet: signInEndpoint(strategy, hookContext, listener),
      },
    } satisfies BetterAuthPlugin,
  ]
}
