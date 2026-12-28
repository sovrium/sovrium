/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  splitGroupReferences,
  toGroupReference,
} from '@/domain/models/app/auth/groups/group-reference'
import { isOrganizationReference } from '@/domain/models/app/auth/organizations-service'
import {
  isOpenToEveryone,
  requiresOnlyASession,
  toPermissionValue,
} from '@/domain/models/app/auth/permission-evaluation'
import { BUILT_IN_ROLES } from '@/domain/models/app/auth/roles'
import {
  emailDomainAdmits,
  evaluateFormDoor,
  placementGateOf,
  toFormAccessSession,
} from '@/domain/models/app/forms/form-access-flow'
import { readEmbeddedFormRef } from './embedded-form-ref'
import { isEngineOrganizationPage } from './engine-built-page-service'
import { redirectTargetInRequestLanguage } from './redirect-target-language-service'
import type { App } from '@/domain/models/app'
import type { SessionInfo } from '@/domain/models/app/auth/session-info'
import type { PageAccess } from '@/domain/models/app/pages/access'

/**
 * Result of a page access check
 */
export type AccessDecision =
  | { readonly allowed: true }
  | { readonly allowed: false; readonly action: 'not-found' }
  | { readonly allowed: false; readonly action: 'redirect'; readonly url: string }
  | { readonly allowed: false; readonly action: 'error'; readonly message: string }

/**
 * Normalized access requirement extracted from all PageAccess formats
 */
interface NormalizedAccess {
  readonly require: 'all' | 'authenticated' | readonly string[]
  readonly redirectTo: string | undefined
}

/**
 * Normalizes all PageAccess formats into a uniform structure
 */
function normalizeAccess(access: PageAccess | undefined): NormalizedAccess {
  if (access === undefined || isOpenToEveryone(toPermissionValue(access))) {
    return { require: 'all', redirectTo: undefined }
  }
  if (requiresOnlyASession(toPermissionValue(access))) {
    return { require: 'authenticated', redirectTo: undefined }
  }
  if (Array.isArray(access)) {
    return { require: access, redirectTo: undefined }
  }
  // Extended format: { require, redirectTo }
  const extended = access as {
    readonly require: 'all' | 'authenticated' | readonly string[]
    readonly redirectTo?: string
  }
  return {
    require: extended.require,
    redirectTo: extended.redirectTo,
  }
}

/**
 * Validates that all role names in a role-based access requirement exist
 * Returns an error decision if unknown roles are found, undefined otherwise
 */
function validateRoles(roles: readonly string[], app: App): AccessDecision | undefined {
  const customRoleNames = app.auth?.roles?.map((r) => r.name) ?? []
  const allValidRoles = new Set([...BUILT_IN_ROLES, ...customRoleNames])
  const unknownRoles = roles.filter((role) => !allValidRoles.has(role))

  if (unknownRoles.length > 0) {
    return {
      allowed: false,
      action: 'error',
      message: `Error: unknown role(s): ${unknownRoles.join(', ')}`,
    }
  }
  return undefined
}

/**
 * Validates that all `group:<name>` references in an access array point to
 * groups declared in `app.auth.groups`. Returns an error decision when an
 * undefined group is referenced, undefined otherwise.
 */
function validateGroups(groups: readonly string[], app: App): AccessDecision | undefined {
  const definedGroups = new Set(app.auth?.groups?.map((g) => g.name) ?? [])
  // A role inside an organisation is checked when the config is read.
  const unknownGroups = groups.filter(
    (name) => !definedGroups.has(name) && !isOrganizationReference(name)
  )

  if (unknownGroups.length > 0) {
    return {
      allowed: false,
      action: 'error',
      message: `Error: page access references undefined group(s): ${unknownGroups
        .map(toGroupReference)
        .join(', ')}`,
    }
  }
  return undefined
}

/**
 * Checks if session satisfies the access requirement.
 *
 * Better Auth admins ("global admins" with `session.isUnrestricted === true`)
 * bypass role-based page-access checks: an unrestricted admin reaches every
 * role-gated page regardless of the listed roles. This mirrors the
 * `$currentUser.isUnrestricted` data bypass and the landing resolver, whose
 * bare-`defaultLanding` arm matches ONLY unrestricted admins — so a
 * `role-landing` login that routes an admin to an `access: ['engineer']` page
 * must also render it, not 404.
 */
function isSessionAuthorized(
  require: 'authenticated' | readonly string[],
  session: SessionInfo
): boolean {
  if (requiresOnlyASession(require)) return true
  // Global admins (Better Auth `isUnrestricted`) bypass role-based gates.
  if (session.isUnrestricted === true) return true
  if (!Array.isArray(require)) return false

  const { roles, groups } = splitGroupReferences(require)

  // Role match — the user's global role is listed in the access array.
  if (roles.includes(session.role)) return true

  // [internal ref]: consult the user_access overlay
  // roles. Mirrors the table-level Z-3 pattern (row-level-guard's
  // `effectiveRoles = mergeRoles(userRole, userAccessRoles)`). A user with
  // Better Auth role `member` but a `system.user_access` row of
  // `role: 'engineer'` passes a page guard of `access: ['engineer']`.
  const effective = session.effectiveRoles ?? []
  if (effective.some((effRole) => roles.includes(effRole))) return true

  // Group match (most-permissive-wins) — the user belongs to any group
  // referenced via the `group:<name>` prefix.
  const userGroups = session.groups ?? []
  return groups.some((groupName) => userGroups.includes(groupName))
}

/**
 * Appends a `?redirect=<encoded path>` query parameter to a denial-redirect
 * URL so the login page can bounce the user back to the page they tried to
 * reach. Skipped when `currentPath` is missing or matches the redirect
 * target (avoids self-referential loops).
 *
 * Behavioral note: this is GLOBAL — every `access.redirectTo` denial gets
 * the return-path query, not just `auth.landingPath`. This is intentional:
 * (a) it is the natural meaning of "redirect to login" (preserve where
 * the user was going), and (b) existing `authenticated-pages` specs assert
 * `toHaveURL(/\/login/)` (loose match), so they keep passing. Pages that
 * pass `redirectTo` already opted into "bounce me to a page that should
 * know how to send me back"; the query param is the contract. Login pages
 * (or whatever the `redirectTo` target is) may consume `?redirect=` after
 * sign-in to navigate the user back.
 */
export function withReturnPath(redirectTo: string, currentPath: string | undefined): string {
  if (!currentPath || currentPath === redirectTo) return redirectTo
  const separator = redirectTo.includes('?') ? '&' : '?'
  return `${redirectTo}${separator}redirect=${encodeURIComponent(currentPath)}`
}

/**
 * Builds the denial response for unauthorized access.
 *
 * `redirectTo` sends only a visitor who has NOT signed in: a signed-in caller
 * without the role gains nothing from signing in again, and the redirect would
 * disclose that the page exists — she is answered exactly as for a missing
 * page (404, anti-enumeration).
 */
function denyAccess(
  redirectTo: string | undefined,
  currentPath: string | undefined,
  hasSession: boolean
): AccessDecision {
  return redirectTo && !hasSession
    ? { allowed: false, action: 'redirect', url: withReturnPath(redirectTo, currentPath) }
    : { allowed: false, action: 'not-found' }
}

/**
 * Whether a page's `emailDomains`, when it names any, admit the session's
 * confirmed address (an unconfirmed one is outside every domain).
 */
function admittedByEmailDomains(access: PageAccess | undefined, session: SessionInfo): boolean {
  const domains =
    typeof access === 'object' && access !== null && !Array.isArray(access)
      ? (access as { readonly emailDomains?: readonly string[] }).emailDomains
      : undefined
  return (
    domains === undefined ||
    emailDomainAdmits(domains, session.emailVerified === true ? session.email : undefined)
  )
}

/**
 * Pure function that determines whether a page should be accessible
 *
 * Checks access control rules against the optional session info.
 * When session is provided, authenticated/role-based access is evaluated.
 * When session is absent, auth-requiring pages are denied.
 *
 * `currentPath` is the request path being evaluated; when provided and
 * the access rule produces a redirect, the original path is preserved
 * via a `?redirect=<encoded>` query parameter so the login page can
 * bounce the user back after sign-in. Under a `/{lang}/` prefix the redirect
 * names that language's version of the `redirectTo` page, when it has one.
 */
export function checkPageAccess(
  access: PageAccess | undefined,
  app: App,
  session?: SessionInfo,
  currentPath?: string
): AccessDecision {
  const normalized = normalizeAccess(access)

  // Public pages are always allowed
  if (isOpenToEveryone(normalized.require)) {
    return { allowed: true }
  }

  // Auth-requiring pages need auth to be configured
  if (!app.auth) {
    return {
      allowed: false,
      action: 'error',
      message: 'Error: auth must be configured to use access control',
    }
  }

  // Role-based access: validate that all roles AND group references exist.
  // `group:<name>` entries are validated against `app.auth.groups`; plain
  // entries against the built-in + custom role names.
  if (Array.isArray(normalized.require)) {
    const { roles, groups } = splitGroupReferences(normalized.require)
    const groupError = validateGroups(groups, app)
    if (groupError) return groupError
    const roleError = validateRoles(roles, app)
    if (roleError) return roleError
  }

  // Session-aware access check; email domains narrow the sign-in it admits,
  // and an account outside them is answered as for a page that does not exist.
  if (session && isSessionAuthorized(normalized.require, session)) {
    return admittedByEmailDomains(access, session)
      ? { allowed: true }
      : { allowed: false, action: 'not-found' }
  }

  const redirectTo =
    normalized.redirectTo &&
    redirectTargetInRequestLanguage(app, normalized.redirectTo, currentPath)
  return denyAccess(redirectTo, currentPath, session !== undefined)
}

// ─── Which pages a page list may name ────────────────────────────────────────

type Templates = App['components']

const templateNamed = (name: string, templates: Templates): unknown =>
  (templates ?? []).find((template) => (template as { readonly name?: unknown }).name === name)

/** The template a `{ component: name }` / `{ $ref: name }` node names, if any. */
const referenceName = (node: Readonly<Record<string, unknown>>): string | undefined => {
  if (typeof node['component'] === 'string') return node['component']
  return typeof node['$ref'] === 'string' ? node['$ref'] : undefined
}

/**
 * Every `formRef` reachable from `node`: every nested value, and every template
 * a reference names (each expanded once per path, so a cycle ends).
 *
 * WIDER than the router's walk on purpose. The router skips a subtree hidden
 * from the session by `visibility`; this walk cannot evaluate that rule in the
 * domain, so it counts the form anyway. The cost is a page left out of a list
 * it could have appeared in — never a page the router would refuse appearing.
 */
const collectFormRefs = (
  node: unknown,
  templates: Templates,
  expanding: ReadonlySet<string>
): readonly string[] => {
  if (Array.isArray(node))
    return node.flatMap((item) => collectFormRefs(item, templates, expanding))
  if (node === null || typeof node !== 'object') return []
  const record = node as Readonly<Record<string, unknown>>
  const ref = readEmbeddedFormRef(record)
  const own = ref === undefined ? [] : [ref]
  const name = referenceName(record)
  const referenced =
    name !== undefined && !expanding.has(name)
      ? collectFormRefs(templateNamed(name, templates), templates, new Set([...expanding, name]))
      : []
  const nested = Object.values(record).flatMap((value) =>
    typeof value === 'object' ? collectFormRefs(value, templates, expanding) : []
  )
  return [...own, ...referenced, ...nested]
}

/**
 * Cached per app and per component tree: a page list is built on every request,
 * and an `App` never changes once built (a config reload builds a new one).
 */
const formRefCache = new WeakMap<App, WeakMap<object, readonly string[]>>()

/** The forms a page's component tree embeds by `formRef`, templates followed. */
export const embeddedFormRefs = (components: unknown, app: App): readonly string[] => {
  if (components === null || typeof components !== 'object') return []
  const known = formRefCache.get(app)?.get(components)
  if (known !== undefined) return known
  const found = [...new Set(collectFormRefs(components, app.components, new Set()))]
  const perApp = formRefCache.get(app) ?? new WeakMap<object, readonly string[]>()
  // eslint-disable-next-line functional/no-expression-statements -- memoization of a pure function over an immutable input is referentially transparent
  perApp.set(components, found)
  // eslint-disable-next-line functional/no-expression-statements -- see above
  formRefCache.set(app, perApp)
  return found
}

/**
 * Whether every form a page embeds admits the reader — the router's second
 * gate. A `formRef` naming no declared form is ignored, as on a visit.
 */
export const embeddedFormsAdmit = (
  formRefs: readonly string[],
  app: App,
  session: SessionInfo | undefined
): boolean => {
  if (formRefs.length === 0) return true
  const formSession = session === undefined ? undefined : toFormAccessSession(session, app)
  return formRefs.every((ref) => {
    const form = app.forms?.find((candidate) => candidate.name === ref)
    return (
      form === undefined ||
      evaluateFormDoor(placementGateOf(form.access), formSession).kind === 'allow'
    )
  })
}

/**
 * Whether an address opens one page: it carries no `:param` and no `*`
 * segment. A pattern is where many pages, or none, may open.
 */
export const opensOnePage = (address: string): boolean =>
  !address.includes(':') && !address.includes('*')

/** Whether a page is behind a shared password. */
const hasSharedPassword = (access: PageAccess | undefined): boolean =>
  typeof access === 'object' && access !== null && !Array.isArray(access) && 'password' in access

/** What a page list knows of a page it may name: the address it lists, and the page. */
export interface ListedPage {
  /** The one address the list would name — already resolved for its language. */
  readonly path: string
  readonly access?: PageAccess
  /** The page's component tree, read for the forms it embeds. */
  readonly components?: unknown
  /** The embedded forms, when the caller already collected them. */
  readonly formRefs?: readonly string[]
}

/**
 * Whether a page list built by the engine may name `page` to this reader: the
 * page is served to her, and its address opens that one page.
 *
 * The ONE judgement behind every engine-built list of pages — the command
 * palette's, its authored `pages`, its search entries, and the page search.
 * "Served" is the router's own verdict: the page's `access` for this session,
 * then every form it embeds. A page behind a shared password is never listed,
 * before or after its password is typed: a list carries no unlock, and the page
 * is reached at its own address. An address with a `:param` or a `*` names a
 * pattern, not a page. Authored navigation is the author's text, never read here.
 */
export function isListablePage(
  page: ListedPage,
  app: App,
  session: SessionInfo | undefined
): boolean {
  return (
    opensOnePage(page.path) &&
    !isEngineOrganizationPage(page) &&
    !hasSharedPassword(page.access) &&
    checkPageAccess(page.access, app, session).allowed &&
    embeddedFormsAdmit(page.formRefs ?? embeddedFormRefs(page.components, app), app, session)
  )
}
