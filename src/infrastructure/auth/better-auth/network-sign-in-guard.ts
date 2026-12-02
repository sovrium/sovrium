/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { APIError } from 'better-auth/api'
import { claimFor } from '@/domain/models/app/auth/domains-service'
import {
  CLIENT_ADDRESS_HEADER,
  networkRulesOf,
  reachesNoSurface,
} from '@/domain/models/app/auth/network-access-service'
import { logWarning } from '@/infrastructure/logging/logger'
import type { AuthMiddlewareCtx } from './hook-context'
import type { Auth } from '@/domain/models/app/auth'

const SIGN_IN_PATH = '/sign-in/email'
const SIGN_UP_PATH = '/sign-up/email'

/** The answer a sign-up whose session could not be opened gets, word for word. */
const sessionNotOpened = (): APIError =>
  APIError.from('BAD_REQUEST', {
    message: 'Failed to create session',
    code: 'FAILED_TO_CREATE_SESSION',
  })

/** The refusal a wrong password gets, word for word. */
const wrongPassword = (): APIError =>
  APIError.from('UNAUTHORIZED', {
    message: 'Invalid email or password',
    code: 'INVALID_EMAIL_OR_PASSWORD',
  })

/** The stored account and its password hash, as the sign-in endpoint reads them. */
interface StoredAccount {
  readonly user: { readonly id: string; readonly role?: string | null }
  readonly accounts?: readonly {
    readonly providerId: string
    readonly accountId: string
    readonly password?: string | null
  }[]
}

/**
 * Spend the time the endpoint's own password check would: verify the password
 * against the stored hash, or hash it when there is none, as the endpoint does
 * for an unknown address. The outcome is ignored.
 */
const spendPasswordCheck = async (
  ctx: AuthMiddlewareCtx,
  found: StoredAccount,
  password: string
): Promise<void> => {
  const hash = found.accounts?.find(
    (account) => account.providerId === 'credential' && account.accountId === found.user.id
  )?.password
  await (typeof hash === 'string' && hash !== ''
    ? ctx.context.password.verify({ hash, password })
    : ctx.context.password.hash(password))
}

/**
 * Whether the body gets past what the endpoint checks BEFORE it looks the
 * account up: a string email and a string password no longer than the
 * instance accepts. This guard runs ahead of those checks (a before hook sees
 * the body unvalidated), so a body that fails them is left to the endpoint,
 * which refuses it the same way for every account. Refusing it here as a wrong
 * password would answer a too-long password with 401 for a network-refused
 * account and 400 for every other address, which is an oracle, and would hash
 * an unbounded password first.
 */
const passesEndpointChecks = (
  ctx: AuthMiddlewareCtx,
  body: { readonly email?: unknown; readonly password?: unknown } | undefined
): body is { readonly email: string; readonly password: string } =>
  typeof body?.email === 'string' &&
  typeof body.password === 'string' &&
  body.password.length <= ctx.context.password.config.maxPasswordLength

/**
 * Whether this password sign-up would open a session: sign-up is open to it,
 * and neither confirmation nor the app turns the automatic sign-in off. A
 * claimed domain's sign-up never does (`domain-capture-hooks.ts`).
 */
const signUpSignsIn = (ctx: AuthMiddlewareCtx, authConfig: Auth | undefined): boolean => {
  const options = ctx.context.options.emailAndPassword
  return (
    options?.disableSignUp !== true &&
    options?.requireEmailVerification !== true &&
    options?.autoSignIn !== false &&
    claimFor(authConfig, (ctx.body as { readonly email?: unknown } | undefined)?.email) ===
      undefined
  )
}

/**
 * Refuse, BEFORE anything is created, a password sign-up that would sign in
 * from an address where the role a new account receives (`defaultRole`) has no
 * surface. Left to the session hook, the account, its credential, its welcome
 * email and its sign-up automations were all made before the session was
 * refused, and stayed. The answer is the one that refusal gave.
 */
const refuseSignUpOutsideNetwork = (ctx: AuthMiddlewareCtx, authConfig: Auth | undefined): void => {
  const rules = networkRulesOf(authConfig)
  if (rules.length === 0 || ctx.request === undefined || !signUpSignsIn(ctx, authConfig)) return
  const address = ctx.headers?.get(CLIENT_ADDRESS_HEADER) ?? ''
  if (!reachesNoSurface(rules, authConfig?.defaultRole ?? 'member', address)) return
  logWarning('[auth] sign-up refused: no surface is reachable from this address', { address })
  throw sessionNotOpened()
}

/**
 * Refuse a password sign-in from an address where the account's network rules
 * (`auth.networkAccess`) leave it no surface at all: the app, the API and the
 * console are all closed to it from there.
 *
 * The refusal is the one a wrong password gets, with the same status and body,
 * after the same password check, so the answer tells the person trying nothing
 * about whether the password was right. It is logged at warning level, with the
 * account and the address, so an administrator can see it. The client address
 * is the one the server wrote into {@link CLIENT_ADDRESS_HEADER} (a client's
 * own copy is deleted first); an HTTP request where it is missing is judged as
 * coming from nowhere, which no rule allows.
 *
 * A sign-in from an address that leaves the account SOME surface goes ahead:
 * the request gate then ignores its session wherever it may not be used.
 */
export async function applyNetworkSignInGuard(
  ctx: AuthMiddlewareCtx,
  authConfig: Auth | undefined
): Promise<void> {
  if (ctx.path === SIGN_UP_PATH) {
    refuseSignUpOutsideNetwork(ctx, authConfig)
    return
  }
  if (ctx.path !== SIGN_IN_PATH || ctx.request === undefined) return
  const rules = networkRulesOf(authConfig)
  if (rules.length === 0) return
  const body = ctx.body as { readonly email?: unknown; readonly password?: unknown } | undefined
  if (!passesEndpointChecks(ctx, body)) return
  const found = (await ctx.context.internalAdapter.findUserByEmail(body.email.toLowerCase(), {
    includeAccounts: true,
  })) as StoredAccount | null
  if (found === null) return
  const address = ctx.headers?.get(CLIENT_ADDRESS_HEADER) ?? ''
  if (!reachesNoSurface(rules, found.user.role, address)) return
  await spendPasswordCheck(ctx, found, body.password)
  logWarning('[auth] sign-in refused: no surface is reachable from this address', {
    userId: found.user.id,
    address,
  })
  throw wrongPassword()
}
