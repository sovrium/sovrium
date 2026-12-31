/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { isAdminEquivalent, isAdminTier, type AdminRoleResolvable } from './roles'
import { roleSegments } from './roles/role-write-validation'
import type { PasskeysConfig } from './passkeys'

/** The sign-in method recorded on a session a passkey opened. */
export const PASSKEY_SIGN_IN_METHOD = 'passkey'

/**
 * How a session the desktop app asks for on its channel is marked on the
 * server (the session's `signInMethod`). A session carrying it is left out of
 * the person's data export, deleted when the channel ends or the server stops,
 * and deleted at every server boot.
 */
export const DESKTOP_SIGN_IN_METHOD = 'desktop'

/**
 * The sessions the passkey rule lets through: a passkey's, and the desktop
 * app's own session for the machine's owner, which only that person's own
 * process on their own computer can ask for.
 */
const PASSES_PASSKEY_RULE: ReadonlySet<string> = new Set([
  PASSKEY_SIGN_IN_METHOD,
  DESKTOP_SIGN_IN_METHOD,
])

/**
 * Whether the admin plane must turn this session away because the app requires
 * a passkey for admins (`auth.passkeys.requireForAdmin`) and the session was
 * opened neither with a passkey nor by the desktop app.
 *
 * Callers ask it AFTER their own admin-tier check: it never admits anyone, it
 * only holds an admin's password session at the door — with the same 404 a
 * non-admin gets — until they sign in again with a passkey. Their password
 * session registers their first one, and none after it
 * ({@link administratorHeldForPasskey}).
 *
 * `signInMethod` is the one the session read of THIS request answered: that
 * read hands a desktop session back as no session unless the process that made
 * it still serves the desktop app, so a desktop mark reaching here is one it
 * accepted. A sign-in method read off a stored row by any other road is judged
 * by {@link storedSessionNeedsPasskey} instead.
 */
export const adminPlaneNeedsPasskey = (
  app: { readonly auth?: object },
  signInMethod: string | null | undefined
): boolean => requiresPasskeyForAdmin(app.auth) && !PASSES_PASSKEY_RULE.has(signInMethod ?? '')

/**
 * Whether the passkey rule holds a credential whose session's sign-in method
 * was read straight off the stored row, outside the session read (an OAuth
 * access token's `sid`): only a passkey's proves itself there.
 */
export const storedSessionNeedsPasskey = (
  app: { readonly auth?: object },
  signInMethod: string | null | undefined
): boolean => requiresPasskeyForAdmin(app.auth) && signInMethod !== PASSKEY_SIGN_IN_METHOD

/**
 * Whether an auth block sets `passkeys.requireForAdmin`. Typed loosely on
 * purpose: the admin guards hold the app through narrower role-resolution
 * shapes that do not name `passkeys`.
 */
const requiresPasskeyForAdmin = (auth: object | undefined): boolean => {
  const passkeys: PasskeysConfig | undefined =
    auth !== undefined && 'passkeys' in auth ? (auth.passkeys as PasskeysConfig) : undefined
  return typeof passkeys === 'object' && passkeys.requireForAdmin === true
}

/** How long a use of a passkey counts for an act that asks an administrator for it again: five minutes. */
export const PASSKEY_CONFIRMATION_MS = 5 * 60 * 1000

/**
 * Whether an act that asks an administrator for the passkey again still has to,
 * at `now`: the app requires one of administrators, and `session`, as stored,
 * was not opened with one in the last {@link PASSKEY_CONFIRMATION_MS}.
 *
 * Every use of a passkey opens a session, so the session itself is the proof
 * and nothing more is stored: whoever confirms holds a new one, whenever the
 * one before it was opened. A desktop session proves no passkey and is asked.
 */
export const asksForPasskeyAgain = (
  app: { readonly auth?: object },
  session: { readonly signInMethod: string | null; readonly createdAt: Date } | undefined,
  now: number
): boolean =>
  requiresPasskeyForAdmin(app.auth) &&
  (session?.signInMethod !== PASSKEY_SIGN_IN_METHOD ||
    now - session.createdAt.getTime() > PASSKEY_CONFIRMATION_MS)

/** Whether an admin-plane door admits a caller its role admits, given how the session was opened. */
export const adminPlaneAdmits = (
  roleAdmits: boolean,
  app: { readonly auth?: object },
  signInMethod: string | null | undefined
): boolean => roleAdmits && !adminPlaneNeedsPasskey(app, signInMethod)

/**
 * Whether a door only an administrator may open admits this caller: an
 * admin-equivalent role, and a session opened with a passkey when the app
 * requires one. Every such door outside the admin plane's own addresses asks
 * this, so none has to know the passkey rule.
 *
 * An API key carries no sign-in method, so it opens none of them while the
 * requirement is on, whichever session minted it.
 *
 * It says who administers the app HERE, not what her role grants on the app's
 * own records, automations and pages: those stay judged by the role alone.
 */
export const administratorAdmits = (
  caller: { readonly role: string | undefined; readonly signInMethod?: string | null | undefined },
  app: AdminRoleResolvable & { readonly auth?: object }
): boolean =>
  adminPlaneAdmits(
    caller.role !== undefined && isAdminEquivalent(caller.role, app),
    app,
    caller.signInMethod
  )

/**
 * Whether the passkey rule holds this caller on her own account: a role that
 * opens the console, on a session the rule does not let through. Held, she
 * adds her first passkey and no other, and removes none.
 *
 * `role` is the account's stored value, which may name several roles.
 */
export const administratorHeldForPasskey = (
  caller: { readonly role: unknown; readonly signInMethod?: string | null | undefined },
  app: AdminRoleResolvable & { readonly auth?: object }
): boolean =>
  roleSegments(caller.role).some((segment) => isAdminTier(segment, app)) &&
  adminPlaneNeedsPasskey(app, caller.signInMethod)

/** A Better Auth session envelope, as the admin API door reads it. */
export interface AdminDoorSession {
  readonly user?: { readonly role?: string }
  readonly session?: { readonly signInMethod?: string | null }
}

/** Whether the admin API admits this session: an admin role, and a passkey when required. */
export const admitsToAdminApi = (
  result: AdminDoorSession | null,
  app: { readonly auth?: object },
  isAdminRole: (role: string) => boolean
): boolean => {
  const role = result?.user?.role
  return adminPlaneAdmits(
    role !== undefined && isAdminRole(role),
    app,
    result?.session?.signInMethod
  )
}

/** Whether the operator console admits this session: an admin-tier role, and a passkey when required. */
export const consoleAdmits = (
  session: { readonly role: string; readonly signInMethod?: string | null | undefined },
  app: AdminRoleResolvable & { readonly auth?: object }
): boolean => adminPlaneAdmits(isAdminTier(session.role, app), app, session.signInMethod)
