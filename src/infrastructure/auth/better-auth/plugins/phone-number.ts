/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Sign-in by a code texted to a phone (`auth.strategies[].type: phone`), and
 * the confirmation of a number on a signed-in account, mounted only when the
 * strategy or the texted second factor (`auth.twoFactor.phone`) is declared:
 * an app without either answers `404` on `/phone-number/*`, as before.
 *
 * The auth library's phone-number plugin is NOT mounted: it stores a code and
 * the number in clear, and serves a password sign-in and a password reset by
 * number, which a phone account (it has no password) must never have; those
 * three routes do not exist here. Its two account columns are declared the
 * same (`phoneNumber`, `phoneNumberVerified`, neither writable through
 * `/update-user`), and the two routes are Sovrium's own:
 *
 *  - `POST /phone-number/send-otp` `{ phoneNumber }`: the number is judged
 *    first (international form, an allowed calling code), then the limits are
 *    reserved (`phone-code-store.ts`), then the code is kept as a keyed hash and
 *    texted through the operator's gateway (`phone-text-sender.ts`). The answer
 *    is `{ status: true }` whether or not the number has an account. With
 *    sign-up closed, a number that has none is texted nothing, and a known one
 *    is texted after the answer, so neither the answer nor its timing tells
 *    them apart; with sign-up open every number is texted before the answer,
 *    and a gateway that fails answers `503 SMS_UNAVAILABLE`.
 *  - `POST /phone-number/verify` `{ phoneNumber, code, updatePhoneNumber? }`:
 *    the code is consumed by compare-and-set BEFORE anything is made; every
 *    refused code answers the same `400 PHONE_CODE_INVALID`. A right code signs
 *    in the account holding that confirmed number, or makes one (no address,
 *    the name "Member", `defaultRole`) when sign-up is open; with
 *    `updatePhoneNumber` it confirms the number on the caller's own account,
 *    from a session opened within the fresh-session window only (`403
 *    SESSION_NOT_FRESH`, checked before the code is read), `409
 *    PHONE_NUMBER_UNAVAILABLE` when another account holds it confirmed, and the
 *    account is told (`phone-number-notices.ts`).
 *
 * Nothing about a code, a number or the gateway's credential is logged or
 * answered. The session opens through the library's own `createSession`, so
 * the session limits, the network rules, a ban and the second step apply.
 */

import { randomInt, randomUUID } from 'node:crypto'
import { APIError, createAuthEndpoint, getSessionFromCtx } from 'better-auth/api'
import { setSessionCookie } from 'better-auth/cookies'
import { CLIENT_ADDRESS_HEADER } from '@/domain/models/app/auth/network-access-service'
import {
  CODE_DIGITS,
  CODE_LIFETIME_MINUTES,
  declaresPhoneRoad,
  normalisePhoneNumber,
  PHONE_ACCOUNT_NAME,
  PHONE_CODES,
  PHONE_MESSAGES,
  PHONE_SEND_PATH,
  PHONE_VERIFY_PATH,
  phoneClientKeyOf,
  phonePlaceholderAddress,
  phoneStrategyOf,
  type PhoneStrategyConfig,
} from '@/domain/models/app/auth/phone-sign-in-service'
import { isAllowedSmsDestination } from '@/domain/models/process-env/sms-gateway'
import { phoneKeyedHash } from '@/infrastructure/auth/phone-keyed-hash'
import { sweepPhoneCodes } from '@/infrastructure/database/phone-code-sweep'
import { logError } from '@/infrastructure/logging/logger'
import { notFoundError } from '../auth-not-found'
import { refuseStaleSession } from '../change-email-fresh-session-guard'
import {
  consumePhoneCode,
  dropPendingCode,
  keepPendingCode,
  numberWindowRefusal,
  releaseReservation,
  reserveSignInText,
} from '../phone-code-store'
import { tellOfConfirmedNumber } from '../phone-number-notices'
import { phoneSmsLimitNotice } from '../phone-sms-limit'
import {
  allowedCallingCodesOf,
  phoneTextSenderOf,
  type PhoneTextSender,
} from '../phone-text-sender'
import { signInCodeTextFor } from '../phone-text-wording'
import { confirmedNumberChange, failedConfirmationAnswer } from './phone-number-confirmation'
import type { AuthHookContext } from '../auth-database-hooks'
import type { Auth } from '@/domain/models/app/auth'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'
import type { GenericEndpointContext } from '@better-auth/core'
import type { BetterAuthPlugin } from 'better-auth'

/** The library's endpoint context, as these routes use it. */
type PhoneCtx = GenericEndpointContext

/** An account row, as these routes read it. */
interface PhoneUser {
  readonly id: string
  readonly name?: string | null
  readonly phoneNumber?: string | null
  readonly phoneNumberVerified?: boolean | null
}

/** The phone refusals, each with its status. */
const refusal = (
  status: 'BAD_REQUEST' | 'CONFLICT' | 'SERVICE_UNAVAILABLE',
  key: Exclude<keyof typeof PHONE_CODES, 'tooMany'>
): APIError => APIError.from(status, { code: PHONE_CODES[key], message: PHONE_MESSAGES[key] })

/** The refusal of a request past a limit, with the seconds to wait. */
const tooManyCodes = (ctx: PhoneCtx, retryAfter: number): APIError => {
  ctx.setHeader('Retry-After', String(retryAfter))
  return APIError.from('TOO_MANY_REQUESTS', {
    code: PHONE_CODES.tooMany,
    message: PHONE_MESSAGES.tooMany,
  })
}

/** What every phone route reads besides the request. */
interface PhoneWiring {
  readonly authConfig: Auth | undefined
  readonly hookContext: AuthHookContext | undefined
  readonly send: PhoneTextSender
  readonly env: Readonly<Record<string, string | undefined>>
}

/** The database the store writes through; a server without one never mounts the routes. */
const databaseOf = (wiring: PhoneWiring): DatabaseService => {
  const database = wiring.hookContext?.database
  if (database === undefined) throw new APIError('INTERNAL_SERVER_ERROR')
  return database
}

const bodyOf = (ctx: PhoneCtx): Readonly<Record<string, unknown>> =>
  typeof ctx.body === 'object' && ctx.body !== null
    ? (ctx.body as Readonly<Record<string, unknown>>)
    : {}

/**
 * The number of the request, judged before anything is looked up: malformed,
 * or outside the calling codes the operator allows.
 */
const judgedNumber = (wiring: PhoneWiring, raw: unknown): string => {
  const read = normalisePhoneNumber(raw)
  if (!read.ok) throw refusal('BAD_REQUEST', 'invalidNumber')
  const allowed = allowedCallingCodesOf(wiring.env)
  if (allowed === undefined || !isAllowedSmsDestination(allowed, read.number)) {
    throw refusal('BAD_REQUEST', 'notAllowed')
  }
  return read.number
}

/** The account holding `number` confirmed, if any. */
const holderOf = (ctx: PhoneCtx, number: string): Promise<PhoneUser | null> =>
  ctx.context.adapter.findOne<PhoneUser>({
    model: 'user',
    where: [
      { field: 'phoneNumber', value: number },
      { field: 'phoneNumberVerified', value: true },
    ],
  })

/** A fresh six-digit code from the engine's secure random source. */
const freshCode = (): string => String(randomInt(0, 10 ** CODE_DIGITS)).padStart(CODE_DIGITS, '0')

/** The session of the request, or `null`. */
const sessionOf = (ctx: PhoneCtx) =>
  getSessionFromCtx(ctx, { disableRefresh: true }).catch(() => null)

/** Text `code` to `number`; with `wait`, answer 503 and keep nothing when the gateway fails. */
const textCode = async (
  ctx: PhoneCtx,
  wiring: PhoneWiring,
  input: {
    readonly number: string
    readonly code: string
    readonly pendingId: string
    readonly minutes: number
    readonly wait: boolean
  }
): Promise<void> => {
  const { minutes, wait } = input
  const body = signInCodeTextFor(wiring.hookContext?.appMeta, input.code, minutes)
  const sending = wiring.send(input.number, body).then(async (sent) => {
    if (!sent) await dropPendingCode(databaseOf(wiring), input.pendingId)
    return sent
  })
  if (!wait) {
    ctx.context.runInBackground(
      sending.catch((error: unknown) => {
        logError('Keeping a texted code after a failed send failed', error)
      })
    )
    return
  }
  if (!(await sending)) throw refusal('SERVICE_UNAVAILABLE', 'smsUnavailable')
}

/** Whether this request texts the number: always while signed in or with sign-up open. */
const textsNumber = async (
  ctx: PhoneCtx,
  strategy: PhoneStrategyConfig | undefined,
  signedIn: boolean,
  number: string
): Promise<{ readonly texts: boolean; readonly wait: boolean }> => {
  if (signedIn || strategy?.allowSignUp === true) return { texts: true, wait: true }
  // Sign-up closed: only a known number is texted, after the answer, so the
  // answer and its timing are the same whether or not it is known.
  return { texts: (await holderOf(ctx, number)) !== null, wait: false }
}

/**
 * Reserve a sign-in text to `numberHash` and keep a fresh code for it, or
 * refuse with `429`: past the limits or the instance cap (told once an hour),
 * or past three codes for the number in ten minutes, wherever they were asked.
 */
const reserveAndKeepCode = async (
  ctx: PhoneCtx,
  wiring: PhoneWiring,
  input: { readonly numberHash: string; readonly clientKey: string; readonly minutes: number }
): Promise<{ readonly code: string; readonly pendingId: string }> => {
  const database = databaseOf(wiring)
  const { numberHash, minutes } = input
  const clientHash = phoneKeyedHash('client', input.clientKey)
  const now = Date.now()
  // Lazily, the dead and day-old codes and the texts past the limits' hour.
  await sweepPhoneCodes(database, now)
  const cap = phoneSmsLimitNotice.capOf(wiring.env)
  const reserved = await reserveSignInText(database, { numberHash, clientHash, now, cap })
  if (!reserved.ok) {
    if (reserved.reason === 'capped') phoneSmsLimitNotice.reached(wiring.hookContext, now)
    throw tooManyCodes(ctx, reserved.retryAfter)
  }
  const code = freshCode()
  const pendingId = await keepPendingCode(database, {
    numberHash,
    codeHash: phoneKeyedHash('code', `${numberHash}:${code}`),
    clientHash,
    now,
    lifetimeMs: minutes * 60 * 1000,
  })
  // Read after the code is kept, so two requests at once count each other.
  const windowWait = await numberWindowRefusal(database, numberHash, now)
  if (windowWait === undefined) return { code, pendingId }
  await dropPendingCode(database, pendingId)
  await releaseReservation(database, reserved.id)
  throw tooManyCodes(ctx, windowWait)
}

/** `POST /phone-number/send-otp`. */
const sendCodeEndpoint = (wiring: PhoneWiring) =>
  createAuthEndpoint(PHONE_SEND_PATH, { method: 'POST' }, async (ctx) => {
    const strategy = phoneStrategyOf({ auth: wiring.authConfig })
    const session = await sessionOf(ctx)
    // Without the strategy, the route only confirms a number on one's own account.
    if (strategy === undefined && session === null) throw notFoundError()
    // Signed in, the code adds or replaces her number: a recent sign-in, as on verify.
    if (session !== null) refuseStaleSession(ctx, session.session.createdAt)
    const number = judgedNumber(wiring, bodyOf(ctx)['phoneNumber'])
    const minutes = CODE_LIFETIME_MINUTES
    const { code, pendingId } = await reserveAndKeepCode(ctx, wiring, {
      numberHash: phoneKeyedHash('number', number),
      clientKey: phoneClientKeyOf(ctx.headers?.get(CLIENT_ADDRESS_HEADER)),
      minutes,
    })
    const { texts, wait } = await textsNumber(ctx, strategy, session !== null, number)
    if (texts) await textCode(ctx, wiring, { number, code, pendingId, minutes, wait })
    return ctx.json({ status: true })
  })

/** Confirm `number` on the signed-in caller's account: `409` when another holds it. */
const confirmOnAccount = async (
  ctx: PhoneCtx,
  wiring: PhoneWiring,
  session: { readonly user: { readonly id: string }; readonly session: { readonly token: string } },
  number: string
) => {
  const holder = await holderOf(ctx, number)
  if (holder !== null && holder.id !== session.user.id) throw refusal('CONFLICT', 'unavailable')
  const before = await ctx.context.internalAdapter.findUserById(session.user.id)
  const user = await ctx.context.internalAdapter
    .updateUser<PhoneUser>(session.user.id, { phoneNumber: number, phoneNumberVerified: true })
    .catch(async (error: unknown) => {
      throw await failedConfirmationAnswer(error, () => holderOf(ctx, number), session.user.id)
    })
  await tellOfConfirmedNumber(wiring, confirmedNumberChange(session.user.id, before, number))
  return ctx.json({ status: true, token: session.session.token, user: publicUser(user) })
}

/** The account a right code signs in: the holder of the number, or a new one. */
const accountFor = async (
  ctx: PhoneCtx,
  strategy: PhoneStrategyConfig,
  number: string
): Promise<PhoneUser> => {
  const holder = await holderOf(ctx, number)
  if (holder !== null) return holder
  if (!strategy.allowSignUp) throw refusal('BAD_REQUEST', 'invalidCode')
  try {
    return await ctx.context.internalAdapter.createUser<PhoneUser>(
      {
        email: phonePlaceholderAddress(randomUUID()),
        name: PHONE_ACCOUNT_NAME,
        emailVerified: false,
        phoneNumber: number,
        phoneNumberVerified: true,
      },
      { method: 'phone-number' as never }
    )
  } catch (error) {
    // Two right codes for one new number at once: the second finds the first's account.
    const made = await holderOf(ctx, number)
    if (made !== null) return made
    throw error
  }
}

/** What an answer says of the account. */
const publicUser = (user: PhoneUser) => ({
  id: user.id,
  name: user.name ?? null,
  phoneNumber: user.phoneNumber ?? null,
  phoneNumberVerified: user.phoneNumberVerified === true,
})

/** `POST /phone-number/verify`. */
const verifyEndpoint = (wiring: PhoneWiring) =>
  createAuthEndpoint(PHONE_VERIFY_PATH, { method: 'POST' }, async (ctx) => {
    const strategy = phoneStrategyOf({ auth: wiring.authConfig })
    const body = bodyOf(ctx)
    const updating = body['updatePhoneNumber'] === true
    const session = updating ? await sessionOf(ctx) : null
    if (updating && session === null)
      throw APIError.from('UNAUTHORIZED', {
        code: 'UNAUTHORIZED',
        message: 'Sign in to confirm a number on your account.',
      })
    if (!updating && strategy === undefined) throw notFoundError()
    // Adding or replacing a number asks for a recent sign-in, as an address
    // change does, before the code is read: a refused request spends no code.
    if (session !== null) refuseStaleSession(ctx, session.session.createdAt)
    const number = judgedNumber(wiring, body['phoneNumber'])
    const numberHash = phoneKeyedHash('number', number)
    const given = typeof body['code'] === 'string' ? body['code'].trim() : ''
    // Consumed before anything is made: two confirmations race to one winner.
    const consumed = await consumePhoneCode(databaseOf(wiring), {
      numberHash,
      codeHash: phoneKeyedHash('code', `${numberHash}:${given}`),
      now: Date.now(),
    })
    if (!consumed) throw refusal('BAD_REQUEST', 'invalidCode')
    if (session !== null) return confirmOnAccount(ctx, wiring, session, number)
    const user = await accountFor(ctx, strategy as PhoneStrategyConfig, number)
    const opened = await ctx.context.internalAdapter.createSession(user.id)
    await setSessionCookie(ctx, { session: opened, user: user as never })
    return ctx.json({ status: true, token: opened.token, user: publicUser(user) })
  })

/** The two account columns, declared as the library's plugin declares them, neither writable. */
const PHONE_USER_FIELDS = {
  user: {
    fields: {
      phoneNumber: { type: 'string', required: false, returned: true, input: false },
      phoneNumberVerified: {
        type: 'boolean',
        required: false,
        returned: true,
        input: false,
        defaultValue: false,
      },
    },
  },
} as const

/**
 * The phone plugins for `authConfig`, or none when it declares neither the
 * strategy nor the texted second factor.
 */
export const buildPhoneNumberPlugin = (
  authConfig: Auth | undefined,
  hookContext: AuthHookContext | undefined,
  env: Readonly<Record<string, string | undefined>> = process.env
): readonly BetterAuthPlugin[] => {
  if (!declaresPhoneRoad({ auth: authConfig })) return []
  const wiring: PhoneWiring = { authConfig, hookContext, send: phoneTextSenderOf(env), env }
  return [
    {
      id: 'sovrium-phone-number',
      schema: PHONE_USER_FIELDS,
      endpoints: {
        sendPhoneNumberOTP: sendCodeEndpoint(wiring),
        verifyPhoneNumber: verifyEndpoint(wiring),
      },
    } satisfies BetterAuthPlugin,
  ]
}
