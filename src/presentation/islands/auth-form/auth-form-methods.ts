/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The auth-form's per-method requests to Better Auth: sign-in (password, mailed
 * link, two-step owed), sign-up, sign-out, the reset-password pair. Each one
 * resolves to an `AuthOutcome` the submit pipeline (`auth-form-submit.ts`)
 * turns into state, a toast or a navigation; nothing here touches the form.
 */

import { toSafeRedirectPath } from '@/domain/kernel/url/redirect-safety'
import { withMailedRequest } from '@/domain/models/app/auth/authorize-resume-service'
import { authClient } from '../runtime/auth-client'
import {
  continuesAuthorize,
  resumingAuthorize,
  returnHere,
  withAuthorizeRequest,
} from './authorize-request'
import { pageQueryParam } from './page-query-param'
import { signInDestination } from './sign-in-destination'
import { trackSignIn } from './sign-in-in-flight'
import type { AuthMethod } from '@/presentation/design/auth-form-types'

/** A form's `onSuccess` / `onError` toast config. */
export interface ToastConfig {
  readonly message?: string
  readonly variant?: string
}

/**
 * The banner a password sign-in shows when the account still owes its second
 * step: the English built-in, which the page-language words replace
 * (`twoFactor.pendingSignIn`, handed to the island by the server).
 */
const TWO_FACTOR_PENDING_MESSAGE =
  'Two-step verification is on — enter your code to finish signing in'

/**
 * A refused sign-in or sign-up, in the page language: the server files the
 * words of a wrong address or password, and of an address that already holds
 * an account, under the error code itself (`keyRefusalsByCode`). A sign-in's
 * other refusal keeps the server's own sentence; a sign-up's never does, it
 * reads the engine's generic refusal. The API body itself stays English.
 */
const refusalOf = (
  error: { readonly code?: string; readonly message?: string },
  words: Readonly<Record<string, string>> | undefined,
  fallback = error.message
): string => words?.[error.code as string] || fallback || FAILED

/** The English the server's refusal falls back to when it carries no sentence of its own. */
export const FAILED = 'Authentication failed'

/** A request's refusal as the server worded it, or nothing when it went through. */
const failureOf = (error: { readonly message?: string } | null): string | undefined =>
  error ? error.message || FAILED : undefined

/** What an auth method resolved to: a refusal, a banner, or a page to open now. */
interface AuthOutcome {
  readonly error?: string
  readonly code?: string
  readonly success?: string
  /** A same-origin path to open at once (a sign-in that still owes its code). */
  readonly navigate?: string
  /** The server continues an authorize request, and Better Auth's client follows it. */
  readonly continues?: true
}

/**
 * A password sign-in. An account with two-step on is NOT signed in yet: the
 * server answers `twoFactorRedirect` and holds the attempt in a short-lived
 * cookie until a `verifyTwoFactor` form checks the code.
 *
 * A form naming its code page (`onTwoFactor.navigate`) opens it, the cookie
 * untouched, and sends where it was headed as `callbackURL`: the server keeps
 * that beside the attempt for the code page. Without one, the form says a code
 * is needed and stays — its code form sits on the same page.
 */
async function handleLogin(
  input: AuthMethodInput,
  destination: string | undefined
): Promise<AuthOutcome> {
  const codePage = toSafeRedirectPath(input.twoFactorPath)
  // A key left undefined is not sent.
  const callbackURL = codePage && destination
  // A page opened by an application's authorize request sends it back, so signing in continues it.
  let resumed: string | undefined
  const result = await trackSignIn(
    resumingAuthorize((extra) => {
      resumed = extra.oauth_query
      return authClient.signIn.email({
        email: input.email,
        password: input.password,
        callbackURL,
        ...extra,
      })
    })
  )
  if (result.error) return { error: refusalOf(result.error, input.words), code: result.error.code }
  if (continuesAuthorize(result.data)) return { continues: true }
  const pending = (result.data as { readonly twoFactorRedirect?: unknown } | null)
    ?.twoFactorRedirect
  if (pending !== true) return {}
  // The code page keeps the request, so checking the code there continues it.
  if (codePage !== undefined) return { navigate: withAuthorizeRequest(codePage, resumed) }
  return { success: input.words?.['twoFactor.pendingSignIn'] ?? TWO_FACTOR_PENDING_MESSAGE }
}

/**
 * A sign-up; an account whose form asks for no name is named after its
 * address. One answered without a session (a confirmation owed, a claimed
 * domain's link to choose a password) stays on its page with one banner, the
 * same words for every address, so the page tells nobody whether it already
 * had an account; only a sign-up that opens a session moves on. The words
 * are always sent by the server (`auth-form-extras.ts`), English included.
 */
async function handleSignup(input: AuthMethodInput): Promise<AuthOutcome> {
  const { email } = input
  const destination = toSafeRedirectPath(input.redirectUrl)
  // A page an application's request opened sends it: a session opened now continues it, and the
  // link confirming the address carries it, checked again when it is opened.
  const result = await resumingAuthorize((extra) =>
    authClient.signUp.email({
      email,
      password: input.password,
      name: input.name || email.replace(/@.*/, ''),
      ...extra,
      callbackURL: extra.oauth_query && mailedWayBack(destination, extra.oauth_query),
    })
  )
  // A refusal is always the engine's words, never the server's sentence.
  if (result.error)
    return { error: refusalOf(result.error, input.words, input.words?.['auth.signUpFailed']) }
  if (continuesAuthorize(result.data)) return { continues: true }
  return (result.data as { readonly token?: unknown } | null)?.token
    ? {}
    : { success: input.words?.['auth.checkEmail'] }
}

async function handleLogout(): Promise<string | undefined> {
  const result = await authClient.signOut()
  // Forget this browser's language choice: the next person reads the default
  localStorage.removeItem('sovrium_language')
  return failureOf(result.error)
}

/** English fallback when the form declares no `onSuccess.toast.message`. */
const RESET_PASSWORD_SENT_MESSAGE = 'Check your email — a reset link has been sent'

/**
 * Asks Better Auth to mail a reset link to `email`.
 *
 * `redirectTo` IS the `callbackURL` that Better Auth appends the token to: the
 * emailed link hits `GET /api/auth/reset-password/:token?callbackURL=…`, which
 * redirects there with `?token=…`. It is the form's `redirectUrl`, which the
 * server sets to the app's page holding the `setNewPassword` form
 * (`auth-form-facts-stamp.ts`) — the console's own reset page on the console.
 * It is read off the document, so it goes through `toSafeRedirectPath`.
 */
async function handleResetPasswordRequest(
  email: string,
  redirectTo: string | undefined
): Promise<string | undefined> {
  const result = await authClient.requestPasswordReset({
    email,
    redirectTo: toSafeRedirectPath(redirectTo),
  })
  return failureOf(result.error)
}

async function handleSetNewPassword(password: string): Promise<string | undefined> {
  const token = pageQueryParam('token')
  const result = await authClient.resetPassword({ newPassword: password, token })
  return failureOf(result.error)
}

/** English fallback when a magic-link form declares no `onSuccess.toast.message`. */
const MAGIC_LINK_SENT_MESSAGE = 'Check your email — a sign-in link has been sent'

/**
 * Asks Better Auth to mail a sign-in link to `email`.
 *
 * Reached through `$fetch` rather than the `magicLinkClient` plugin: the plugin
 * adds nothing but a typed wrapper around this one POST, and every byte it
 * would add ships to every visitor of a page carrying any auth form.
 * `callbackURL` is where the link lands once verified: the way back in this
 * page's address, else the form's destination (the server falls back to
 * `auth.landingPath`); it goes through `toSafeRedirectPath` and an unsafe value
 * is dropped, leaving Better Auth's own default.
 *
 * `errorCallbackURL` is where a refused link (expired, already used) comes
 * back to: this page, with the way back it was opened with, so a new link asked
 * there goes where the first one was meant to.
 */
async function handleMagicLinkRequest(
  email: string,
  redirectUrl: string | undefined
): Promise<string | undefined> {
  const destination = toSafeRedirectPath(signInDestination(redirectUrl))
  // A page an application's request opened sends it, checked now and again when the link is followed.
  const result = await resumingAuthorize((extra) => {
    const request = extra.oauth_query
    const callbackURL = mailedWayBack(destination, request)
    const errorCallbackURL = toSafeRedirectPath(returnHere(request))
    return authClient.$fetch('/sign-in/magic-link', {
      method: 'POST',
      // A key left undefined is not sent.
      body: { email, ...extra, callbackURL, errorCallbackURL },
    })
  })
  return failureOf(result.error)
}

/** A mailed link's way back, carrying the page's signed request when it has one. */
const mailedWayBack = (destination: string | undefined, request: string | undefined) =>
  request === undefined ? destination : withMailedRequest(destination ?? '/', request)

/**
 * Everything `executeAuthMethod` needs, as ONE object.
 *
 * Deliberately not positional: the reset-password branch needs the form's
 * configured success copy, and a 4th positional parameter would sit exactly on
 * the `max-params: 4` ceiling (`eslint/size-limits.config.ts`) — one more
 * dependency away from a lint failure.
 */
export interface AuthMethodInput {
  readonly method: AuthMethod
  /** The action's `strategy`; `magicLink` turns a login into a mailed link. */
  readonly strategy: string | undefined
  readonly email: string
  readonly password: string
  readonly name?: string
  /** Where a mailed sign-in link lands once verified; for a reset request, where its emailed link does. */
  readonly redirectUrl: string | undefined
  /** The form's `onSuccess.toast` config, when it declares one. */
  readonly successToast: ToastConfig | undefined
  /** The form's banners in the page language (two-step owed, a link mailed), where they differ from English. */
  readonly words?: Readonly<Record<string, string>>
  /** `login`: the page an account still owing its code is sent to (`onTwoFactor.navigate`). */
  readonly twoFactorPath?: string
}

/**
 * The banner a mailed link answers with: the form's `onSuccess.toast.message`,
 * else the engine's words in the page language, else the English.
 */
const sentBanner = (input: AuthMethodInput, key: string, english: string): string =>
  input.successToast?.message ?? input.words?.[key] ?? english

/**
 * A magic-link login resolves to a banner rather than a navigation: the reader
 * is not signed in until they open the mailed link.
 */
async function executeMagicLinkLogin(
  input: AuthMethodInput
): Promise<{ error?: string; success?: string }> {
  const error = await handleMagicLinkRequest(input.email, input.redirectUrl)
  if (error) return { error }
  return { success: sentBanner(input, 'auth.magicLinkSent', MAGIC_LINK_SENT_MESSAGE) }
}

export async function executeAuthMethod(input: AuthMethodInput): Promise<AuthOutcome> {
  const { method, email, password } = input
  switch (method) {
    case 'login':
      if (input.strategy === 'magicLink') return executeMagicLinkLogin(input)
      return handleLogin(
        input,
        toSafeRedirectPath(signInDestination(input.redirectUrl, input.twoFactorPath))
      )
    case 'signup':
      return handleSignup(input)
    case 'logout':
      return { error: await handleLogout() }
    case 'resetPassword': {
      const error = await handleResetPasswordRequest(email, input.redirectUrl)
      if (error) return { error }
      // A reset request resolves to a banner instead of navigating, so the
      // form's configured `onSuccess.toast.message` is the copy the operator
      // sees. Honouring it here is what lets a localized console (the French
      // `/_admin` recovery form) speak its own language — and phrase the
      // banner conditionally, matching Better Auth's always-200,
      // anti-enumeration contract. The English string is only the fallback.
      return { success: sentBanner(input, 'auth.resetSent', RESET_PASSWORD_SENT_MESSAGE) }
    }
    case 'setNewPassword':
      return { error: await handleSetNewPassword(password) }
  }
}
