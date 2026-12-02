/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Sign-in by a code texted to a phone (`auth.strategies[].type: phone`) and a
 * texted code as a second factor (`auth.twoFactor.phone`), read. Pure; the app
 * and the clock are parameters.
 *
 *  - A NUMBER is accepted only in international form, `+` (or `00`) then 8 to
 *    15 digits, spaces, dots and dashes ignored
 *    ({@link normalisePhoneNumber}). A national form is refused: the engine
 *    never guesses a country.
 *  - A CODE is six digits, lives five minutes and three tries, and is used once.
 *  - The LIMITS count per number and client address, and per client address,
 *    never per number alone ({@link phoneCodeLimitRefusal}).
 *  - An ACCOUNT made by phone has no address: the engine's placeholder for an
 *    account without one sits in the address column ({@link phonePlaceholderAddress}),
 *    the same family a guest account uses, and every rule for it applies.
 */

import { toRateLimitKey } from '@/domain/kernel/url/rate-limit-key'
import { anonymousStrategyOf, GUEST_ADDRESS_DOMAIN } from './anonymous-sign-in-service'

/** The route a sign-in code is asked through, under the auth mount. */
export const PHONE_SEND_PATH = '/phone-number/send-otp'

/** The route a texted code is confirmed through, under the auth mount. */
export const PHONE_VERIFY_PATH = '/phone-number/verify'

/**
 * The key the per-client limits count under, from the address the account gate
 * wrote for the request (any copy a client sent is deleted first): the engine's
 * rate-limit rule, an IPv6 address by its /64. No address: one shared key.
 */
export const phoneClientKeyOf = (address: string | null | undefined): string =>
  address === undefined || address === null || address === '' ? 'unknown' : toRateLimitKey(address)

/** How long a code lives, in minutes, on every app: a fixed lifetime, not an option. */
export const CODE_LIFETIME_MINUTES = 5

/** The tries one code allows; the next one finds it dead. */
export const CODE_TRIES = 3

/** The digits of a code. */
export const CODE_DIGITS = 6

/** The name an account made by phone holds. */
export const PHONE_ACCOUNT_NAME = 'Member'

/** How long a pending code's row is kept at most, used or not. */
export const PENDING_CODE_RETENTION_MS = 24 * 60 * 60 * 1000

/** The refusal codes of the phone routes. */
export const PHONE_CODES = {
  invalidNumber: 'PHONE_NUMBER_INVALID',
  notAllowed: 'PHONE_NUMBER_NOT_ALLOWED',
  invalidCode: 'PHONE_CODE_INVALID',
  tooMany: 'TOO_MANY_CODES',
  unavailable: 'PHONE_NUMBER_UNAVAILABLE',
  smsUnavailable: 'SMS_UNAVAILABLE',
} as const

/** The messages of the phone refusals: the same words whatever the reason behind them. */
export const PHONE_MESSAGES = {
  invalidNumber:
    'Write the number in international form: a plus sign, the country code and the number.',
  notAllowed: 'Codes cannot be texted to this number.',
  invalidCode: 'This code is not valid. Ask for a new one.',
  tooMany: 'Too many codes were asked. Try again later.',
  unavailable: 'This number is already confirmed on another account.',
  smsUnavailable: 'We could not send a code right now. Try again in a moment.',
} as const

/** The phone strategy, as this module reads it. */
export interface PhoneStrategyConfig {
  readonly allowSignUp: boolean
}

/** The app as this module reads it. */
export interface PhoneApp {
  readonly auth?:
    | {
        readonly strategies?: readonly {
          readonly type: string
          readonly allowSignUp?: unknown
          readonly role?: unknown
        }[]
        readonly allowSignUp?: boolean | undefined
        readonly allowedEmailDomains?: unknown
        readonly twoFactor?: unknown
      }
    | undefined
}

/** The app's phone strategy, or `undefined` when it declares none. */
export const phoneStrategyOf = (app: PhoneApp): PhoneStrategyConfig | undefined => {
  const declared = (app.auth?.strategies ?? []).find((strategy) => strategy.type === 'phone')
  if (declared === undefined) return undefined
  return {
    allowSignUp:
      typeof declared.allowSignUp === 'boolean'
        ? declared.allowSignUp
        : app.auth?.allowSignUp === true,
  }
}

/** Whether the app turns on a texted code as a second factor (`auth.twoFactor.phone`). */
export const isTextedSecondFactorOn = (app: PhoneApp): boolean => {
  const twoFactor = app.auth?.twoFactor
  return (
    typeof twoFactor === 'object' &&
    twoFactor !== null &&
    (twoFactor as { readonly phone?: unknown }).phone === true
  )
}

/** Whether the app texts codes at all: the phone strategy, or the texted second factor. */
export const declaresPhoneRoad = (app: PhoneApp): boolean =>
  phoneStrategyOf(app) !== undefined || isTextedSecondFactorOn(app)

/**
 * Whether the app makes accounts without an address: the guest, the phone or
 * the wallet sign-in, the three roads that may.
 */
export const makesAddresslessAccounts = (app: PhoneApp): boolean =>
  phoneStrategyOf(app) !== undefined ||
  (app.auth?.strategies ?? []).some((strategy) => strategy.type === 'wallet') ||
  anonymousStrategyOf(app as Parameters<typeof anonymousStrategyOf>[0]) !== undefined

/**
 * The load-time refusal of the phone strategy, naming the keys; `undefined`
 * when it holds. A phone account has no address the domain rule could judge,
 * so an open phone sign-up beside `allowedEmailDomains` is refused.
 */
export const validatePhoneStrategy = (app: PhoneApp): string | undefined => {
  const strategy = phoneStrategyOf(app)
  if (strategy === undefined || !strategy.allowSignUp) return undefined
  const domains = app.auth?.allowedEmailDomains
  return Array.isArray(domains)
    ? 'auth.strategies phone is open to sign-up beside auth.allowedEmailDomains: an account made by phone has no address the domain list could judge. Close the phone sign-up (allowSignUp: false) or remove allowedEmailDomains.'
    : undefined
}

/** The placeholder stored in the address column of the phone account `identifier`. */
export const phonePlaceholderAddress = (identifier: string): string =>
  `phone-${identifier.toLowerCase()}@${GUEST_ADDRESS_DOMAIN}`

/** A number read: its international form, or why it is refused. */
export type PhoneNumberReading =
  | { readonly ok: true; readonly number: string }
  | { readonly ok: false; readonly code: typeof PHONE_CODES.invalidNumber }

const INTERNATIONAL = /^\+[1-9]\d{7,14}$/

/**
 * `raw` in international form (`+33612345678`), or refused. Spaces, dots and
 * dashes are ignored (a bracketed trunk `(0)` is refused, never guessed) and a leading `00` reads as `+`; a number
 * that starts with neither is a national form and is refused.
 */
export const normalisePhoneNumber = (raw: unknown): PhoneNumberReading => {
  if (typeof raw !== 'string' || raw.length > 40)
    return { ok: false, code: PHONE_CODES.invalidNumber }
  const compact = raw.trim().replace(/[\s.-]/g, '')
  const plus = compact.startsWith('00') ? `+${compact.slice(2)}` : compact
  return INTERNATIONAL.test(plus)
    ? { ok: true, number: plus }
    : { ok: false, code: PHONE_CODES.invalidNumber }
}

/** What the limits of a sign-in code read, counted from the store. */
export interface PhoneCodeCounts {
  /** Whether a code asked from this client address for this number is still pending and under a minute old. */
  readonly pendingWithinMinute: boolean
  /** Codes asked for this number from this client address in the last hour. */
  readonly numberAndClientLastHour: number
  /** Codes asked from this client address in the last hour. */
  readonly clientLastHour: number
}

/** The per-number-and-address and per-address budgets, and the per-number window. */
export const PHONE_CODE_LIMITS = {
  numberAndClientPerHour: 3,
  clientPerHour: 10,
  accountSecondStepPerHour: 5,
  /** Codes one number may hold, made in the last {@link NUMBER_CODE_WINDOW_MS}, that signed nobody in. */
  numberCodesPerWindow: 3,
} as const

/** The window the per-number bound counts codes over: ten minutes. */
export const NUMBER_CODE_WINDOW_MS = 10 * 60 * 1000

/**
 * The per-number bound, wherever the codes were asked from: `undefined` when a
 * number holding `madeAt` (the creation times of its codes in the window that
 * signed nobody in, the one just kept included) may keep the newest; else the
 * seconds until the oldest of them is out of the window.
 */
export const numberWindowRetryAfter = (
  madeAt: readonly number[],
  now: number
): number | undefined => {
  if (madeAt.length <= PHONE_CODE_LIMITS.numberCodesPerWindow) return undefined
  const oldest = Math.min(...madeAt)
  return Math.max(1, Math.ceil((oldest + NUMBER_CODE_WINDOW_MS - now) / 1000))
}

/**
 * Whether a sign-in code may be asked, the counts read AFTER this request was
 * reserved (each count includes it): `'limited'` refuses it.
 */
export const phoneCodeLimitRefusal = (counts: PhoneCodeCounts): 'limited' | undefined =>
  counts.pendingWithinMinute ||
  counts.numberAndClientLastHour > PHONE_CODE_LIMITS.numberAndClientPerHour ||
  counts.clientLastHour > PHONE_CODE_LIMITS.clientPerHour
    ? 'limited'
    : undefined

/** The start of the clock hour `now` falls in, in epoch milliseconds (UTC). */
export const hourStartOf = (now: number): number => now - (now % (60 * 60 * 1000))

/** Seconds until the clock hour `now` falls in turns. */
export const secondsToNextHour = (now: number): number =>
  Math.max(1, Math.ceil((hourStartOf(now) + 60 * 60 * 1000 - now) / 1000))

/** One SMS segment: the most characters a sign-in text holds. */
export const SMS_SEGMENT_CHARACTERS = 160

/**
 * The sign-in text, `template` filled once: `{code}`, `{app}` and `{minutes}`.
 * A value is never read as a placeholder, and the app's name is shortened so
 * the text stays within one segment.
 */
export const signInCodeText = (
  template: string,
  values: { readonly code: string; readonly app: string; readonly minutes: number }
): string => {
  const fill = (app: string): string =>
    template.replace(/\{(code|app|minutes)\}/g, (_, name: string) =>
      name === 'code' ? values.code : name === 'app' ? app : String(values.minutes)
    )
  const full = fill(values.app)
  if (full.length <= SMS_SEGMENT_CHARACTERS) return full
  const over = full.length - SMS_SEGMENT_CHARACTERS
  const room = Math.max(1, values.app.length - over - 1)
  return fill(`${values.app.slice(0, room)}…`).slice(0, SMS_SEGMENT_CHARACTERS)
}
