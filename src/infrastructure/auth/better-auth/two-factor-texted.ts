/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A texted code as a second factor (`auth.twoFactor.phone`), on the auth
 * library's two-factor plugin and its one-time-code factor.
 *
 *  - TURNING IT ON is `POST /two-factor/enable` with `{ password, method:
 *    "phone" }`, for an account holding a number confirmed by a code; it is the
 *    library's `otp` method, which nobody may ask for by that name. It is on
 *    from that call (the library's own rules follow: the password, a new
 *    session), and its answer carries the account's backup codes
 *    (`two-factor-texted-backup-codes.ts`). `send-otp` and `verify-otp` are the
 *    second step of later sign-ins, not a confirmation of the enabling.
 *  - THE CODE goes to the account's confirmed number through the operator's
 *    gateway (`phone-text-sender.ts`), is stored as a keyed hash, lives five
 *    minutes, and the library's tries and account lockout apply.
 *  - THE LIMITS are per account (one a minute, five an hour), reserved before
 *    the code is made; they never count against the instance's hourly ceiling.
 *    The texts of a sign-in's second step and those of a signed-in session
 *    (turning it on) are counted apart.
 *  - A texted code never stands as the second step of a sign-in that was ITSELF
 *    a texted code: such an attempt is marked, and `send-otp` and `verify-otp`
 *    answer it `404`; another factor (an authenticator, a backup code) finishes it.
 */

import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api'
import {
  PHONE_CODES,
  PHONE_MESSAGES,
  PHONE_VERIFY_PATH,
} from '@/domain/models/app/auth/phone-sign-in-service'
import { phoneKeyedHash } from '@/infrastructure/auth/phone-keyed-hash'
import { logError, logWarning } from '@/infrastructure/logging/logger'
import { notFoundError } from './auth-not-found'
import { reserveSecondStepText } from './phone-code-store'
import { phoneTextSenderOf } from './phone-text-sender'
import { signInCodeTextFor } from './phone-text-wording'
import { TWO_FACTOR_COOKIE } from './two-factor-attempt-keys'
import { attemptIdFromSetCookie } from './two-factor-destination'
import { owesSecondStep } from './two-factor-passwordless'
import { answerTextedFactorBackupCodes } from './two-factor-texted-backup-codes'
import type { AuthHookContext } from './auth-database-hooks'
import type { AuthMiddlewareCtx } from './hook-context'
import type { BetterAuthPlugin } from 'better-auth'

/** How long a texted second-step code lives, in minutes. */
const SECOND_STEP_MINUTES = 5

/** The `verification` identifier marking attempt `attemptId` as started by a texted code. */
const textedSignInMark = (attemptId: string): string => `2fa-by-text-${attemptId}`

/** The account a second-step text is for, as the library carries it. */
interface TextedAccount {
  readonly id: string
  readonly phoneNumber?: string | null
  readonly phoneNumberVerified?: boolean | null
}

/**
 * The library's one-time-code options for a texted second factor: the text,
 * its lifetime and its keyed hash.
 */
export const textedSecondFactorOptions = (
  hookContext: AuthHookContext | undefined,
  env: Readonly<Record<string, string | undefined>> = process.env
) => {
  const send = phoneTextSenderOf(env)
  return {
    period: SECOND_STEP_MINUTES,
    storeOTP: { hash: async (otp: string) => phoneKeyedHash('code', otp) },
    sendOTP: async ({ user, otp }: { readonly user: unknown; readonly otp: string }) => {
      const account = user as TextedAccount
      if (account.phoneNumberVerified !== true || typeof account.phoneNumber !== 'string') return
      const body = signInCodeTextFor(hookContext?.appMeta, otp, SECOND_STEP_MINUTES)
      if (!(await send(account.phoneNumber, body))) {
        logWarning('A second-step code could not be texted')
      }
    },
  }
}

/** The attempt the request's signed `two_factor` cookie carries, if any. */
const attemptOf = async (ctx: AuthMiddlewareCtx): Promise<string | undefined> => {
  const { name } = ctx.context.createAuthCookie(TWO_FACTOR_COOKIE)
  const attemptId = await ctx.getSignedCookie(name, ctx.context.secret)
  return typeof attemptId === 'string' && attemptId !== '' ? attemptId : undefined
}

const sessionOf = (ctx: AuthMiddlewareCtx) =>
  getSessionFromCtx<{ phoneNumberVerified?: boolean | null }>(ctx, {
    disableRefresh: true,
  }).catch(() => null)

/** Refuse a texted code for an attempt a texted sign-in started. */
const refuseTextForTextedSignIn = createAuthMiddleware(async (ctx: AuthMiddlewareCtx) => {
  const attemptId = await attemptOf(ctx)
  if (attemptId === undefined) return
  const mark = await ctx.context.internalAdapter.findVerificationValue(textedSignInMark(attemptId))
  if (mark !== null && mark !== undefined) throw notFoundError()
})

/**
 * Who a second-step text is counted against: the signed-in account turning
 * the factor on, or the account a sign-in's attempt is for, counted apart.
 */
const secondStepSubjectOf = async (ctx: AuthMiddlewareCtx): Promise<string | undefined> => {
  const session = await sessionOf(ctx)
  if (session !== null) return `session:${session.user.id}`
  const attemptId = await attemptOf(ctx)
  if (attemptId === undefined) return undefined
  const attempt = await ctx.context.internalAdapter.findVerificationValue(attemptId)
  return typeof attempt?.value === 'string' ? `sign-in:${attempt.value}` : undefined
}

/** Reserve a second-step text for the account the request is for, before the code is made. */
const reserveText = (hookContext: AuthHookContext | undefined) =>
  createAuthMiddleware(async (ctx: AuthMiddlewareCtx) => {
    const database = hookContext?.database
    if (database === undefined) return
    const subject = await secondStepSubjectOf(ctx)
    // No account: the library answers as it does for any unknown attempt.
    if (subject === undefined) return
    const reserved = await reserveSecondStepText(
      database,
      phoneKeyedHash('account', subject),
      Date.now()
    )
    if (reserved.ok) return
    ctx.setHeader('Retry-After', String(reserved.retryAfter))
    throw APIError.from('TOO_MANY_REQUESTS', {
      code: PHONE_CODES.tooMany,
      message: PHONE_MESSAGES.tooMany,
    })
  })

/** `method: "phone"` read as the library's `otp`, for an account holding a confirmed number. */
const enableByText = createAuthMiddleware(async (ctx: AuthMiddlewareCtx) => {
  const body = (ctx.body ?? {}) as Readonly<Record<string, unknown>>
  if (body['method'] === 'otp') {
    throw APIError.from('BAD_REQUEST', {
      code: 'VALIDATION_ERROR',
      message: 'method must be "totp" or "phone".',
    })
  }
  if (body['method'] !== 'phone') return
  const session = await sessionOf(ctx)
  // The library answers a request with no session as it does for every other.
  if (session !== null && session.user.phoneNumberVerified !== true) {
    throw APIError.from('BAD_REQUEST', {
      code: PHONE_CODES.invalidNumber,
      message: 'Confirm a phone number on your account before turning on texted codes.',
    })
  }
  return { context: { body: { ...body, method: 'otp' } } }
})

/** Mark the attempt a texted sign-in started, so no texted code finishes it. */
const markTextedSignIn = createAuthMiddleware(async (ctx: AuthMiddlewareCtx) => {
  if (!owesSecondStep(ctx.context.returned)) return
  const headers = (ctx.context as { readonly responseHeaders?: Headers }).responseHeaders
  const { name } = ctx.context.createAuthCookie(TWO_FACTOR_COOKIE)
  const attemptId = attemptIdFromSetCookie(headers?.getSetCookie() ?? [], name)
  if (attemptId === undefined) return
  try {
    await ctx.context.internalAdapter.createVerificationValue({
      identifier: textedSignInMark(attemptId),
      value: '1',
      expiresAt: new Date(Date.now() + 60 * 60 * 1000),
    })
  } catch (error) {
    // Unmarked, the attempt could not be finished by text either: the send
    // below reads the mark, and a missing mark is logged here for the operator.
    logError('Marking a sign-in started by a texted code failed', error)
    throw new APIError('INTERNAL_SERVER_ERROR')
  }
})

/**
 * The plugin around the library's texted factor. Register it after the
 * two-factor plugins, so its `after` hook sees the attempt they started.
 */
export const buildTextedSecondFactorPlugin = (
  hookContext: AuthHookContext | undefined
): BetterAuthPlugin => ({
  id: 'sovrium-texted-second-factor',
  hooks: {
    before: [
      { matcher: (ctx) => ctx.path === '/two-factor/enable', handler: enableByText },
      {
        matcher: (ctx) =>
          ctx.path === '/two-factor/send-otp' || ctx.path === '/two-factor/verify-otp',
        handler: refuseTextForTextedSignIn,
      },
      { matcher: (ctx) => ctx.path === '/two-factor/send-otp', handler: reserveText(hookContext) },
    ],
    after: [
      { matcher: (ctx) => ctx.path === PHONE_VERIFY_PATH, handler: markTextedSignIn },
      {
        matcher: (ctx) => ctx.path === '/two-factor/enable',
        handler: answerTextedFactorBackupCodes,
      },
    ],
  },
})
