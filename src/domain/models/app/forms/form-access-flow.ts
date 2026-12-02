/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  evaluatePermission,
  OPEN_WHEN_UNDECLARED,
} from '@/domain/models/app/auth/permission-evaluation'
import { isAdminEquivalent, type AdminRoleResolvable } from '@/domain/models/app/auth/roles/role'
import type { PermissionValue } from '@/domain/models/app/auth/permissions'

/**
 * Form-intrinsic access control evaluation.
 *
 * Forms carry their own `access: { require, redirectTo }` block, independent
 * of any host page's access rules. The denial semantics differ from page
 * access (which 404s most denials for anti-enumeration):
 *
 *   - `require: 'all'` (or no access)        → always allowed
 *   - `require: 'authenticated'`, no session → 401 (auth challenge)
 *   - `require: [roles]`, role mismatch/anon → 404 (S1 anti-enumeration:
 *     hide the existence of a role-restricted form from users who lack the
 *     role, so it cannot be enumerated)
 *
 * The 401-vs-404 split is deliberate: `authenticated` advertises "log in to
 * use this", whereas a role gate hides the form entirely.
 */
export type FormAccessDecision =
  | { readonly kind: 'allow' }
  | { readonly kind: 'unauthorized'; readonly require: string }
  | { readonly kind: 'not-found' }
  | { readonly kind: 'locked' }

/** Minimal session shape consumed by the evaluator. */
export interface FormAccessSession {
  readonly userId: string
  readonly role: string
  readonly groups?: readonly string[]
  /**
   * The caller is the app's administrator: the built-in `admin`, or the app's
   * top role when its level reaches the admin's. Lets an `admin` entry in the
   * form's role array admit that role. Build it with {@link toFormAccessSession}.
   */
  readonly adminEquivalent?: boolean
  /**
   * The account's address as stored now, when it is confirmed: what an
   * `emailDomains` gate judges. Absent for an unconfirmed address, which is
   * outside every domain.
   */
  readonly confirmedEmail?: string
}

/**
 * Project a resolved session onto the form evaluator's shape, marking whether
 * its role is admin-equivalent for this app. Every doorway to a form builds its
 * session here, so the page that draws a form and the endpoint that accepts it
 * reach the same verdict.
 */
export const toFormAccessSession = (
  session: {
    readonly userId: string
    readonly role: string
    readonly groups?: readonly string[]
    readonly confirmedEmail?: string | undefined
  },
  app: AdminRoleResolvable
): FormAccessSession => ({
  userId: session.userId,
  role: session.role,
  ...(session.groups !== undefined ? { groups: session.groups } : {}),
  adminEquivalent: isAdminEquivalent(session.role, app),
  ...(session.confirmedEmail === undefined ? {} : { confirmedEmail: session.confirmedEmail }),
})

/**
 * Whether a confirmed address belongs to one of `domains`: its part after the
 * last `@`, matched exactly and in any letter case (a subdomain is another
 * domain). No address admits nothing.
 */
export const emailDomainAdmits = (
  domains: readonly string[],
  confirmedEmail: string | undefined
): boolean => {
  const at = confirmedEmail?.lastIndexOf('@') ?? -1
  if (confirmedEmail === undefined || at < 1) return false
  const domain = confirmedEmail.slice(at + 1).toLowerCase()
  return domains.some((candidate) => candidate.toLowerCase() === domain)
}

/** Whether a gate's email domains, when it names any, admit the session's confirmed address. */
const withinEmailDomains = (
  domains: readonly string[] | undefined,
  session: FormAccessSession | undefined
): boolean => domains === undefined || emailDomainAdmits(domains, session?.confirmedEmail)

/**
 * A form's access as a page that PLACES it judges it: without its email
 * domains, which leave the form out of the page for an account outside them
 * rather than hiding the page.
 */
export const placementGateOf = <A extends { readonly emailDomains?: readonly string[] }>(
  access: A | undefined
): Omit<A, 'emailDomains'> | undefined => {
  if (access === undefined) return undefined
  const { emailDomains: _emailDomains, ...gate } = access
  return gate
}

/**
 * Evaluate a form's `access.require` against the (optional) session.
 *
 * A thin projection of the canonical {@link evaluatePermission} onto the form's
 * own denial vocabulary. Two policy choices are declared here rather than
 * assumed:
 *
 * - an UNDECLARED `require` leaves the form open — a form with no `access`
 *   block is a public form, which is the common case;
 * - there is NO admin override — `require: ['editor']` hides the form from an
 *   admin too. A form's audience is a product decision, not a privilege ladder.
 *   An `admin` ENTRY, though, names the app's administrator: it admits a
 *   session marked `adminEquivalent` (the app's top role), not only the
 *   literal `admin`.
 *
 * The evaluator's `denied` maps to 404 (never 403) so a role-gated form cannot
 * be enumerated, while `unauthorized` keeps its 401 auth challenge.
 */
export const evaluateFormAccess = (
  require: PermissionValue | undefined,
  session: FormAccessSession | undefined
): FormAccessDecision => {
  const decision = evaluatePermission(
    require,
    session === undefined
      ? undefined
      : { role: session.role, groups: session.groups, adminEquivalent: session.adminEquivalent },
    { whenUndeclared: OPEN_WHEN_UNDECLARED, adminOverride: 'no-admin-override' }
  )
  if (decision.kind === 'allow') return { kind: 'allow' }
  if (decision.kind === 'unauthorized') return { kind: 'unauthorized', require: 'authenticated' }
  return { kind: 'not-found' }
}

/**
 * The whole door of a form: `access.require` first, then its shared password.
 *
 * The role gate decides first, so a form a caller may not see is still answered
 * as an unknown one (S1): no prompt tells her it exists. A form she may see that
 * names `access.password` is `locked` until the request carries the unlock
 * cookie for its current value (`unlocked`): the
 * page doorway answers a password prompt, and every other doorway (a
 * submission, a step, a draft, an edit) answers 404 and stores nothing. Every
 * doorway decides through this one function, so none can open a form another
 * keeps locked; a caller that cannot read an unlock cookie (an embed on a page)
 * passes nothing and the form stays locked there.
 */
export const evaluateFormDoor = (
  access:
    | {
        readonly require?: PermissionValue
        readonly password?: string
        readonly emailDomains?: readonly string[]
      }
    | undefined,
  session: FormAccessSession | undefined,
  unlocked = false
): FormAccessDecision => {
  const decision = evaluateFormAccess(access?.require, session)
  if (decision.kind !== 'allow') return decision
  // Email domains narrow the sign-in the role gate asked for: an account outside
  // them, or whose address is not confirmed, is answered as for an unknown form.
  if (!withinEmailDomains(access?.emailDomains, session)) return { kind: 'not-found' }
  return access?.password !== undefined && !unlocked ? { kind: 'locked' } : decision
}
