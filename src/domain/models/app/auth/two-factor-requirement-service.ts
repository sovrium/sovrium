/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { TwoFactorRequirement } from './two-factor'

/**
 * Compulsory two-factor enrolment (`auth.twoFactor.required`), as the request
 * gate and the disable guard read it.
 *
 * Pure: the account is a parameter, read from the stored row on every request
 * by the caller, so a role change takes effect at the account's next request.
 */

/** The requirement an auth block declares, or `undefined`. Typed loosely: callers hold narrow shapes. */
export const twoFactorRequirementOf = (
  auth: { readonly twoFactor?: unknown } | undefined
): TwoFactorRequirement | undefined => {
  const twoFactor = auth?.twoFactor
  if (typeof twoFactor !== 'object' || twoFactor === null || !('required' in twoFactor)) {
    return undefined
  }
  const { required } = twoFactor as { readonly required?: TwoFactorRequirement }
  return typeof required === 'object' && required !== null ? required : undefined
}

/**
 * The role names a stored role carries. Better Auth stores several roles as one
 * comma-separated string; each one counts, so an account holding a listed role
 * among others is covered (the stricter reading).
 */
export const storedRoleNames = (role: string | null | undefined): readonly string[] =>
  (role ?? '')
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name !== '')

/**
 * Whether the requirement covers an account of this stored role. With `roles`
 * omitted it covers every account, an account with no role included.
 */
export const requirementCovers = (
  requirement: TwoFactorRequirement,
  role: string | null | undefined
): boolean => {
  if (requirement.roles === undefined) return true
  const listed = new Set(requirement.roles)
  return storedRoleNames(role).some((name) => listed.has(name))
}

/** The account facts the requirement is judged on, as the stored row holds them. */
export interface EnrolmentSubject {
  readonly role?: string | null
  readonly twoFactorEnabled?: boolean | null
}

/**
 * Whether this account must still enrol: the app requires it of her role and
 * she has no confirmed second factor. A column never written reads as none.
 */
export const mustEnrol = (
  auth: { readonly twoFactor?: unknown } | undefined,
  account: EnrolmentSubject
): boolean => {
  const requirement = twoFactorRequirementOf(auth)
  return (
    requirement !== undefined &&
    account.twoFactorEnabled !== true &&
    requirementCovers(requirement, account.role)
  )
}

/**
 * Whether turning two-step verification off is refused for this account: the
 * app requires it of her role. Judged whether or not she has enrolled.
 */
export const disableRefused = (
  auth: { readonly twoFactor?: unknown } | undefined,
  role: string | null | undefined
): boolean => {
  const requirement = twoFactorRequirementOf(auth)
  return requirement !== undefined && requirementCovers(requirement, role)
}

/**
 * The auth routes a session that must still enrol keeps: reading the session,
 * signing out, signing in or up again (which open another session and act on
 * nothing the held one may reach), and the enrolment itself. Exact paths,
 * matched with equality.
 */
export const ENROLMENT_AUTH_PATHS: ReadonlySet<string> = new Set([
  '/api/auth/get-session',
  '/api/auth/sign-out',
  '/api/auth/sign-in/email',
  '/api/auth/sign-up/email',
  '/api/auth/two-factor/enable',
  '/api/auth/two-factor/get-totp-uri',
  '/api/auth/two-factor/verify-totp',
  '/api/auth/two-factor/generate-backup-codes',
])

/**
 * Whether a page path is the enrolment page: the path itself, or the same path
 * behind one language segment of the app (`/fr/security`).
 */
export const isEnrolPagePath = (
  enrolPage: string,
  path: string,
  languageCodes: readonly string[]
): boolean => {
  const trimmed = path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : path
  if (trimmed === enrolPage) return true
  return languageCodes.some((code) =>
    enrolPage === '/' ? trimmed === `/${code}` : trimmed === `/${code}${enrolPage}`
  )
}
