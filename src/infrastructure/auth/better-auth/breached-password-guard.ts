/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `rejectBreachedPasswords` on the auth library's own roads that SET a
 * password: checked in the `before` hook, before the endpoint looks anything
 * up, stores anything or sends anything.
 *
 * {@link PASSWORD_SETTING_ENDPOINTS} names every endpoint of the library whose
 * body sets a password, with the field holding it; the unit contract walks the
 * library's endpoints and fails when one taking a password is classified
 * neither here nor among {@link PASSWORD_READING_ENDPOINTS} (the ones that
 * only check a password already set, such as a sign-in, which a breach list
 * never judges: a password set earlier keeps signing in).
 *
 * Judged for a caller's request (one carrying a request or headers). A call
 * the server makes itself, with neither, is the first administrator's own
 * bootstrap, which is warned about at every start and never refused (an
 * operator's setting never locks the first administrator out); the roads the
 * server drives for someone else check before they call (the
 * `auth/createUser` automation step, `sovrium seed`).
 *
 * A sign-up is answered before the address is looked at: a taken address and
 * a free one read the same. Every other road is judged only for a caller the
 * endpoint's own session and permission checks would let through: a password
 * change with no session, or an administrator's road taken by a member, gets
 * the endpoint's own answer, and nothing is looked up or streamed. A refusal is `400` with the engine's sentence; a
 * breached password also reaches the security event stream as
 * `auth.password.breached` (a failure, with the account's id when there is
 * one, never the password, its hash or a sign-up's address). Nothing changed,
 * so nothing is audited.
 */

import { APIError, getSessionFromCtx } from 'better-auth/api'
import {
  breachRefusalOf,
  rejectsBreachedPasswords,
  type BreachVerdict,
} from '@/domain/models/app/auth/breached-password-service'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import { reportBreachedPassword } from '@/infrastructure/auth/breached-password-event'
import { breachedPasswordCheckOf } from '@/infrastructure/auth/breached-password-list'
import { readTargetUserId, sessionUserId, type AuthMiddlewareCtx } from './hook-context'
import type { Auth } from '@/domain/models/app/auth'
import type { SecurityEventPublisherShape } from '@/infrastructure/telemetry/security-events/security-event-stream'

/** The library's endpoints that set a password, each with the body field that holds it. */
export const PASSWORD_SETTING_ENDPOINTS: Readonly<Record<string, string>> = {
  '/sign-up/email': 'password',
  '/change-password': 'newPassword',
  '/reset-password': 'newPassword',
  '/email-otp/reset-password': 'password',
  '/admin/create-user': 'password',
  '/admin/set-user-password': 'newPassword',
}

/**
 * The library's endpoints that take a password only to check one already set
 * (or a one-time code named so), each with why no breach list judges it.
 */
export const PASSWORD_READING_ENDPOINTS: Readonly<Record<string, string>> = {
  '/sign-in/email': 'a sign-in checks a password set earlier',
  '/sign-in/username': 'a sign-in checks a password set earlier',
  '/verify-password': 'checks the password already set',
  '/delete-user': 'checks the password already set before an erasure',
  '/two-factor/enable': 'checks the password already set',
  '/two-factor/disable': 'checks the password already set',
  '/two-factor/get-totp-uri': 'checks the password already set',
  '/two-factor/generate-backup-codes': 'checks the password already set',
  '/change-email': 'checks the password already set',
}

/**
 * The library's password endpoints that never exist here, each with why: the
 * phone-number plugin's password sign-in and password reset by text. Sovrium
 * mounts its own phone routes (`plugins/phone-number.ts`), and a phone account
 * has no password; the unit contract proves none of them is served.
 */
export const PASSWORD_ABSENT_ENDPOINTS: Readonly<Record<string, string>> = {
  '/sign-in/phone-number': 'a phone account has no password',
  '/phone-number/request-password-reset': 'no password is reset by a texted code',
  '/phone-number/reset-password': 'no password is reset by a texted code',
}

/** Whether a caller's request is under way, rather than a call the server made itself. */
export const isCallerRequest = (ctx: AuthMiddlewareCtx): boolean =>
  ctx.request !== undefined || ctx.headers !== undefined

/** The roads an administrator's session drives, refused by the endpoint to anyone else. */
const ADMINISTRATOR_ROADS: ReadonlySet<string> = new Set([
  '/admin/create-user',
  '/admin/set-user-password',
  '/admin/update-user',
])

/** The roads a person's own session drives, refused by the endpoint without one. */
const OWN_SESSION_ROADS: ReadonlySet<string> = new Set([
  '/change-password',
  '/change-email',
  '/email-otp/request-email-change',
  '/email-otp/change-email',
])

/** The caller's session, read without extending it; `undefined` when there is none. */
export const callerSession = async (ctx: AuthMiddlewareCtx): Promise<unknown> =>
  (await getSessionFromCtx(ctx, { disableRefresh: true }).catch(() => null)) ?? undefined

/** Whether the session's account holds a role the administrator endpoints admit. */
const holdsAdministratorRole = (session: unknown, authConfig: Auth | undefined): boolean => {
  const role = (session as { readonly user?: { readonly role?: unknown } }).user?.role
  return (
    typeof role === 'string' &&
    role.split(',').some((name) => isAdminEquivalent(name.trim(), { auth: authConfig }))
  )
}

/**
 * Whether the endpoint would let this caller through to the password at all,
 * by its own session and permission checks. A sign-up and a reset (by a link
 * or an emailed code) carry no session to check; a password change asks for
 * one, and an administrator's road for an administrator's. A caller the
 * endpoint refuses anyway gets the endpoint's own answer, whatever the
 * password: nothing is looked up and nothing is streamed.
 */
const endpointAdmits = async (
  ctx: AuthMiddlewareCtx,
  authConfig: Auth | undefined,
  readSession: (ctx: AuthMiddlewareCtx) => Promise<unknown>
): Promise<{ readonly admitted: boolean; readonly session?: unknown }> => {
  if (!OWN_SESSION_ROADS.has(ctx.path) && !ADMINISTRATOR_ROADS.has(ctx.path)) {
    return { admitted: true }
  }
  const session = await readSession(ctx)
  if (session === undefined) return { admitted: false }
  if (ADMINISTRATOR_ROADS.has(ctx.path) && !holdsAdministratorRole(session, authConfig)) {
    return { admitted: false }
  }
  return { admitted: true, session }
}

/**
 * Whether the endpoint would let this request through to its input: a call
 * the server makes itself (no request, no headers) always, a caller's request
 * by the endpoint's own session and permission checks ({@link endpointAdmits}).
 * A guard judging an input only for the callers the endpoint admits asks here,
 * so a caller it refuses gets the endpoint's own answer.
 */
export const endpointAdmitsRequest = async (
  ctx: AuthMiddlewareCtx,
  authConfig: Auth | undefined,
  readSession: (ctx: AuthMiddlewareCtx) => Promise<unknown> = callerSession
): Promise<boolean> =>
  !isCallerRequest(ctx) || (await endpointAdmits(ctx, authConfig, readSession)).admitted

/** The account a refused password belongs to, when there is one: never a sign-up's. */
const accountOf = (ctx: AuthMiddlewareCtx, session: unknown): string | undefined => {
  if (ctx.path === '/admin/set-user-password') return readTargetUserId(ctx)
  return ctx.path === '/change-password' ? sessionUserId(session) : undefined
}

/** The new password a caller's request sets, when the app checks them; `undefined` otherwise. */
const newPasswordOf = (
  ctx: AuthMiddlewareCtx,
  authConfig: Auth | undefined
): string | undefined => {
  if (!rejectsBreachedPasswords(authConfig) || !isCallerRequest(ctx)) return undefined
  const field = PASSWORD_SETTING_ENDPOINTS[ctx.path]
  const password =
    field === undefined
      ? undefined
      : (ctx.body as Readonly<Record<string, unknown>> | undefined)?.[field]
  return typeof password === 'string' && password !== '' ? password : undefined
}

/**
 * The `before` hook: refuse a breached or unchecked password on a road that
 * sets one, or let the request through.
 */
export const applyBreachedPasswordGuard = async (
  ctx: AuthMiddlewareCtx,
  authConfig: Auth | undefined,
  deps: {
    readonly check: (password: string) => Promise<BreachVerdict>
    readonly publisher: SecurityEventPublisherShape
    /** The caller's session; the library's own read unless a test hands one. */
    readonly readSession?: (ctx: AuthMiddlewareCtx) => Promise<unknown>
  }
): Promise<void> => {
  const password = newPasswordOf(ctx, authConfig)
  // No password to judge: the endpoint refuses that body on its own.
  if (password === undefined) return
  const caller = await endpointAdmits(ctx, authConfig, deps.readSession ?? callerSession)
  if (!caller.admitted) return
  const verdict = await deps.check(password)
  const refusal = breachRefusalOf(verdict)
  if (refusal === undefined) return
  if (verdict === 'breached') reportBreachedPassword(deps.publisher, accountOf(ctx, caller.session))
  throw new APIError('BAD_REQUEST', refusal)
}

/**
 * The guard for one auth instance: the app's option, the breach list the
 * environment names, and the instance's security event publisher.
 */
export const breachedPasswordGuardOf = (
  authConfig: Auth | undefined,
  publisher: SecurityEventPublisherShape
): ((ctx: AuthMiddlewareCtx) => Promise<void>) => {
  const deps = { check: breachedPasswordCheckOf(process.env), publisher }
  return (ctx) => applyBreachedPasswordGuard(ctx, authConfig, deps)
}
