/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The door a shared password (`access.password: $env.NAME`) puts in front of a
 * form or a page, at the HTTP edge: whether this request carries its unlock
 * cookie, and the answer to a typed password.
 *
 * - The expected value is read from the environment per request: an unset
 *   variable resolves empty and refuses every password.
 * - The right password sets an HTTP-only, `SameSite=Lax` cookie (`Secure` on a
 *   secure posture or an https request) holding a seal of the door and of the
 *   password's current value (`shared-password-seal.ts`): it opens that door
 *   only, for a week from the moment it was typed, and a changed password
 *   locks every visitor out.
 * - Ten wrong passwords from one client address in fifteen minutes lock that
 *   door for that address: every attempt, the right one included, is answered
 *   `429` with `Retry-After`. The address comes from `getRequestRateLimitKey`
 *   (an IPv6 client by its /64) and is never stored beyond the window, never
 *   logged. The count is per server process, kept across a reload of the
 *   configuration: a restart resets it, and an app served by several processes
 *   counts per process.
 * - Neither the password nor the cookie is ever logged.
 */

import { Context, Effect, Schema } from 'effect'
import { getCookie, setCookie } from 'hono/cookie'
import { ServerEnv } from '@/application/ports/services/server-env'
import { decodeSafe } from '@/domain/kernel/config-parsing/decode'
import { toSafeRedirectPath } from '@/domain/kernel/url/redirect-safety'
import { buildEnvLookup, resolveSecretInString } from '@/domain/models/app/env-reference-service'
import { validateLanguageSubdirectory } from '@/domain/models/app/languages/language-detection'
import {
  UNLOCK_SEAL_MAX_AGE_SECONDS,
  sealSharedPasswordUnlock,
  sharedPasswordMatches,
  unlockSealMatches,
} from '@/infrastructure/forms/shared-password-seal'
import { publishedDomainContext } from '@/infrastructure/logging/request-effect'
import { isTransportRelaxed } from '@/infrastructure/process/security-posture'
import {
  createSlidingWindowLimiter,
  type SlidingWindowLimiter,
} from '@/infrastructure/process/sliding-window-limiter'
import { getRequestRateLimitKey } from '@/presentation/api/middleware/client-ip'
import { readFormBody } from '@/presentation/api/runtime/request-body'
import { requestEnv } from '@/presentation/api/runtime/request-env'
import { renderPasswordPrompt } from '@/presentation/render/page/password-prompt-page'
import { runFormProgram } from './form-program'
import type { App } from '@/domain/models/app'
import type { PasswordPromptNotice } from '@/presentation/render/page/password-prompt-page'
import type { Context as HonoContext } from 'hono'

/** One door: what it guards (`form:<name>`, `page:<name>`) and the `$env.NAME` it reads. */
export interface SharedPasswordDoor {
  readonly key: string
  readonly password: string
}

/** Wrong passwords tolerated per address and door within the window. */
const MAX_WRONG_ATTEMPTS = 10
const WINDOW_MS = 15 * 60 * 1000

/** The window the wrong attempts are counted in. */
const ATTEMPT_WINDOW = { windowMs: WINDOW_MS, maxRequests: MAX_WRONG_ATTEMPTS } as const

/**
 * Wrong attempts by door and client address, per running server: held by the
 * server's own services, which a reload of the configuration keeps, so a
 * reload keeps the count while a restart (or a test boot) starts with none.
 * The shared sliding-window primitive sweeps the keys with no attempt left in
 * the window, so many addresses or doors cannot grow the map past two windows.
 */
const attemptsByServer = new WeakMap<object, SlidingWindowLimiter>()

/** The holder of a request served outside a server's services: this process. */
const OUTSIDE_A_SERVER = {}

/** The server this request reached: its environment service, one per server, kept by a reload. */
const serverOf = (c: HonoContext): object => {
  const services = publishedDomainContext(c)
  return services === undefined ? OUTSIDE_A_SERVER : Context.get(services, ServerEnv)
}

const attemptsOf = (c: HonoContext): SlidingWindowLimiter => {
  const server = serverOf(c)
  const known = attemptsByServer.get(server)
  if (known !== undefined) return known
  const fresh = createSlidingWindowLimiter()
  attemptsByServer.set(server, fresh)
  return fresh
}

/** The cookie a door's seal travels in. */
export const unlockCookieName = (door: SharedPasswordDoor): string =>
  `sovrium_unlock_${door.key.replace(/[^A-Za-z0-9_-]/g, '_')}`

/** The password the door expects now: `''` while its variable is unset. */
const expectedPasswordOf = (c: HonoContext, app: Readonly<App>, door: SharedPasswordDoor): string =>
  resolveSecretInString(door.password, buildEnvLookup(app.env, requestEnv(c)))

/** Whether this request carries the unlock cookie of `door` under its current password. */
export const isDoorUnlocked = (
  c: HonoContext,
  app: Readonly<App>,
  door: SharedPasswordDoor
): boolean =>
  unlockSealMatches(
    door.key,
    expectedPasswordOf(c, app, door),
    getCookie(c, unlockCookieName(door))
  )

/**
 * The language the prompt is written in: the `/{lang}/` prefix of the address
 * it guards, or the `?lang` the visitor asked for, when that is a language the
 * app declares, else the app's default, else English.
 */
const promptLanguageOf = (app: Readonly<App>, address: string, asked?: string): string =>
  validateLanguageSubdirectory(app, address.split('?')[0] ?? '') ??
  (asked !== undefined && isDeclaredLanguage(app, asked) ? asked : undefined) ??
  app.languages?.default ??
  'en'

/** Whether `code` is a language the app declares, as a `?lang` asks for one. */
const isDeclaredLanguage = (app: Readonly<App>, code: string): boolean =>
  (app.languages?.supported ?? []).some((language) => language.code === code)

/**
 * The prompt in front of `door`, posting to `action` and returning the visitor
 * to `returnTo`. `401` while nothing is typed or the password was wrong; the
 * response is never stored.
 */
export const answerPasswordPrompt = (
  c: HonoContext,
  app: Readonly<App>,
  prompt: {
    readonly action: string
    readonly returnTo: string
    /** The language the page is served in, when its route decided one; else the address decides. */
    readonly lang?: string | undefined
    readonly notice?: PasswordPromptNotice
    /** Seconds until a locked prompt takes a password again: answered `429`. */
    readonly retryAfter?: number
  }
): Response => {
  const html = renderPasswordPrompt(app, {
    action: prompt.action,
    returnTo: prompt.returnTo,
    lang: promptLanguageOf(app, prompt.returnTo, prompt.lang ?? c.req.query('lang')),
    ...(prompt.notice === undefined ? {} : { notice: prompt.notice }),
    ...(prompt.retryAfter === undefined ? {} : { retryAfter: prompt.retryAfter }),
  })
  if (prompt.retryAfter === undefined) return c.html(html, 401, { 'Cache-Control': 'no-store' })
  return c.html(html, 429, {
    'Cache-Control': 'no-store',
    'Retry-After': String(prompt.retryAfter),
  })
}

/** The prompt's posted fields: the password and the address to return to. */
const UnlockAttemptSchema = Schema.Struct({
  password: Schema.optional(Schema.String),
  returnTo: Schema.optional(Schema.String),
})

/** Read the prompt's post: urlencoded or multipart, decoded against its two fields. */
const readUnlockAttempt = (c: HonoContext) =>
  readFormBody(c).pipe(
    Effect.map((raw): typeof UnlockAttemptSchema.Type => {
      const decoded = decodeSafe(UnlockAttemptSchema)(raw)
      return decoded.success ? decoded.data : {}
    }),
    // effect-swallow: a body the runtime cannot read carries no password, so it is answered as a wrong one, counted against the limit; its content is never logged, since it may hold the password.
    Effect.orElseSucceed((): typeof UnlockAttemptSchema.Type => ({}))
  )

/**
 * Answer a typed password at `door`.
 *
 * Over the limit, `429` with `Retry-After` whatever was typed. The right
 * password sets the unlock cookie and sends the visitor back (`303`) to the
 * same-origin path she came from, else to `fallbackReturn`; a wrong one counts
 * against the limit and draws the prompt again with its alert.
 */
export const answerUnlockAttempt = (
  c: HonoContext,
  app: Readonly<App>,
  door: SharedPasswordDoor & {
    readonly action: string
    readonly fallbackReturn: string
    readonly lang?: string | undefined
  }
): Promise<Response> =>
  runFormProgram(
    c,
    Effect.map(readUnlockAttempt(c), (attempt) => answerAttempt(c, app, { ...door, attempt }))
  )

/** {@link answerUnlockAttempt} once the typed password is read. */
const answerAttempt = (
  c: HonoContext,
  app: Readonly<App>,
  door: SharedPasswordDoor & {
    readonly action: string
    readonly fallbackReturn: string
    readonly lang?: string | undefined
    readonly attempt: typeof UnlockAttemptSchema.Type
  }
): Response => {
  const { attempt } = door
  // An IPv6 client is counted by its /64, as every per-address limit counts it.
  const attemptKey = `${door.key}\u0000${getRequestRateLimitKey(c)}`
  const returnTo = toSafeRedirectPath(attempt.returnTo) ?? door.fallbackReturn
  const attempts = attemptsOf(c)
  if (attempts.isExceeded(attemptKey, ATTEMPT_WINDOW)) {
    const retryAfter = attempts.getRetryAfter(attemptKey, WINDOW_MS, { minSeconds: 1 })
    return answerPasswordPrompt(c, app, { ...door, returnTo, notice: 'locked', retryAfter })
  }
  const expected = expectedPasswordOf(c, app, door)
  if (!sharedPasswordMatches(expected, attempt.password)) {
    attempts.record(attemptKey, ATTEMPT_WINDOW)
    return answerPasswordPrompt(c, app, { ...door, returnTo, notice: 'wrong' })
  }
  setCookie(c, unlockCookieName(door), sealSharedPasswordUnlock(door.key, expected), {
    path: '/',
    httpOnly: true,
    sameSite: 'Lax',
    secure: !isTransportRelaxed() || new URL(c.req.url).protocol === 'https:',
    maxAge: UNLOCK_SEAL_MAX_AGE_SECONDS,
  })
  return c.redirect(returnTo, 303)
}
