/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Cross-validation of the access rules `auth` declares against the rest of the
 * app: every name they write must resolve, because a rule pointing at nothing
 * fails closed at request time in a way that locks people out (an enrolment
 * page that 404s) or reads as a protection that covers nobody.
 *
 * Pure; reached from the app-wide declaration filter, so a refusal is the
 * decode error `sovrium validate` and a refused boot print.
 */

import {
  isAdminEquivalent,
  isAdminTier,
  isAssignableRole,
  type AdminRoleResolvable,
} from './roles/role'
import { twoFactorRequirementOf } from './two-factor-requirement-service'

/** A page declaration as this check reads it: its path, a string or one per language. */
interface PageWithPath {
  readonly path?: unknown
}

/** The app shape the access checks read. */
export type AppForAccessValidation = AdminRoleResolvable & {
  readonly auth?: {
    readonly twoFactor?: unknown
    readonly domains?: readonly { readonly domain: string; readonly role: string }[]
    readonly networkAccess?: readonly { readonly roles?: readonly string[] }[]
  }
  readonly pages?: readonly PageWithPath[]
}

/** Every literal path a page declares, per-language ones included. */
const declaredPagePaths = (pages: readonly PageWithPath[] | undefined): ReadonlySet<string> =>
  new Set(
    (pages ?? []).flatMap((page) => {
      if (typeof page.path === 'string') return [page.path]
      if (typeof page.path === 'object' && page.path !== null) {
        return Object.values(page.path).filter((value) => typeof value === 'string')
      }
      return []
    })
  )

/** The first role of `roles` the app cannot assign, or `undefined`. */
const firstUnknownRole = (
  roles: readonly string[] | undefined,
  app: AdminRoleResolvable
): string | undefined => (roles ?? []).find((role) => !isAssignableRole(role, app))

/**
 * `auth.twoFactor.required`: `enrolPage` is a page the app declares (otherwise
 * every account in scope is sent to a 404 and locked out), and each role it
 * lists is a built-in, admin-tier or declared role.
 */
export const validateTwoFactorRequirement = (app: AppForAccessValidation): true | string => {
  const requirement = twoFactorRequirementOf(app.auth)
  if (requirement === undefined) return true
  if (!declaredPagePaths(app.pages).has(requirement.enrolPage)) {
    return `auth.twoFactor.required.enrolPage ${JSON.stringify(requirement.enrolPage)} is not a page this app declares, so every account that must enrol would be sent to a page that does not exist. Declare a page at that path, or point enrolPage at one.`
  }
  const unknownRole = firstUnknownRole(requirement.roles, app)
  return unknownRole === undefined
    ? true
    : `auth.twoFactor.required.roles names unknown role '${unknownRole}'. Use a built-in role or declare it in auth.roles.`
}

/**
 * `auth.domains`: each claim's role is a built-in or declared role, and never
 * an administrator's (an admin-equivalent or admin-tier role), since a domain
 * would otherwise hand the app's administration to everyone holding an
 * address in it.
 */
export const validateDomainClaims = (app: AppForAccessValidation): true | string => {
  const claims = app.auth?.domains ?? []
  const unknown = claims.find((claim) => !isAssignableRole(claim.role, app))
  if (unknown !== undefined) {
    return `auth.domains: the claim on ${JSON.stringify(unknown.domain)} names unknown role '${unknown.role}'. Use a built-in role or declare it in auth.roles.`
  }
  const administrative = claims.find(
    (claim) => isAdminEquivalent(claim.role, app) || isAdminTier(claim.role, app)
  )
  return administrative === undefined
    ? true
    : `auth.domains: the claim on ${JSON.stringify(administrative.domain)} names role '${administrative.role}', an administrator role, which would hand the app's administration to everyone with an address there. Name a role without administration.`
}

/** `auth.networkAccess`: each role a rule names is a built-in, admin-tier or declared role. */
export const validateNetworkAccessRoles = (app: AppForAccessValidation): true | string => {
  const unknownRole = firstUnknownRole(
    (app.auth?.networkAccess ?? []).flatMap((rule) => rule.roles ?? []),
    app
  )
  return unknownRole === undefined
    ? true
    : `auth.networkAccess names unknown role '${unknownRole}'. Use a built-in role or declare it in auth.roles.`
}

/** Every access rule `auth` declares resolves against the app; the first refusal. */
export const validateAuthAccessReferences = (app: AppForAccessValidation): true | string =>
  [validateTwoFactorRequirement, validateDomainClaims, validateNetworkAccessRoles]
    .map((check) => check(app))
    .find((verdict) => verdict !== true) ?? true
