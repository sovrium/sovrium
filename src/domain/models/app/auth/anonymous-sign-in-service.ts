/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Guest sign-in (`auth.strategies[].type: anonymous`), read. Pure; the app is
 * a parameter.
 *
 *  - A GUEST ACCOUNT holds the strategy's `role` and no address: the store
 *    keeps an engine placeholder on the reserved `.invalid` domain in the
 *    address column, which is never mailed, never matched by
 *    `allowedEmailDomains`, never accepted by a road that takes an address and
 *    always read as `null`.
 *  - The GUEST ROLE is held by guest accounts only: every other road that sets
 *    a role refuses it ({@link guestRoleRefusal}).
 *  - A guest account nobody has used for `deleteAfter` (default 30 days) is
 *    erased by the retention sweep.
 */

import { assignableRoleNames, isAdminEquivalent, isAdminTier } from './roles/role'
import { storedRoleNames } from './two-factor-requirement-service'
import type { AdminRoleResolvable } from './roles/role'

/** The guest sign-in route, under the auth mount. */
export const GUEST_SIGN_IN_PATH = '/sign-in/anonymous'

/** How many guest sign-ins one client address may make in an hour. */
export const GUEST_SIGN_INS_PER_CLIENT_PER_HOUR = 30

/** The code a road that would give the guest role to anyone else is refused with. */
export const ROLE_RESERVED_FOR_GUESTS_CODE = 'ROLE_RESERVED_FOR_GUESTS'

/** The code an administrator's impersonation of a guest account is refused with. */
export const CANNOT_IMPERSONATE_GUEST_CODE = 'CANNOT_IMPERSONATE_GUEST'

/** The name a guest account holds until it is upgraded. */
export const GUEST_ACCOUNT_NAME = 'Guest'

/** How long a guest account is kept without use when `deleteAfter` is not set. */
export const DEFAULT_GUEST_RETENTION_DAYS = 30

/**
 * The domain of the engine's placeholder in a guest account's address column:
 * on the reserved `.invalid` top-level domain (RFC 2606), so no mail server
 * accepts it and every road that makes an account at an address refuses it.
 */
export const GUEST_ADDRESS_DOMAIN = 'guest.sovrium.invalid'

/** The placeholder stored in the address column of the guest account `identifier`. */
export const guestPlaceholderAddress = (identifier: string): string =>
  `guest-${identifier.toLowerCase()}@${GUEST_ADDRESS_DOMAIN}`

/** Whether `address` is the engine's placeholder of a guest account. */
export const isGuestPlaceholderAddress = (address: unknown): boolean =>
  typeof address === 'string' &&
  address.trim().toLowerCase().replace(/\.$/, '').endsWith(`@${GUEST_ADDRESS_DOMAIN}`)

/**
 * Whether `address` is on the reserved `.invalid` top-level domain (RFC 2606),
 * where every engine placeholder sits: a guest account's, one made by a texted
 * code, one made by a wallet. No road stores a real address there (each refuses
 * one at creation), and no mail server accepts one.
 */
export const isPlaceholderAddress = (address: unknown): boolean =>
  typeof address === 'string' &&
  /@[^@]*\.invalid$/.test(address.trim().toLowerCase().replace(/\.$/, ''))

/**
 * The address a reader is given for an account: `null` for an engine
 * placeholder (a guest account's, one made by a texted code or by a wallet:
 * any address on `.invalid`) and for no stored address, the stored address
 * otherwise, unchanged.
 *
 * Every reader of an account's address for output goes through this one
 * function (the census in `readable-address-readers.test.ts` holds it): the
 * store keeps the placeholder in the address column, and no answer, page,
 * export, stream, mail or event ever carries it.
 */
export const readableAddress = (address: string | null | undefined): string | null =>
  // eslint-disable-next-line unicorn/no-null -- the wire contracts read "no address" as null
  typeof address === 'string' && !isPlaceholderAddress(address) ? address : null

/** The anonymous strategy, as this module reads it. */
export interface AnonymousStrategyConfig {
  readonly role: string
  readonly deleteAfterDays: number
}

/** The app as this module reads it. */
export type AnonymousApp = AdminRoleResolvable & {
  /** The app's agents, each an account holding the role it names. */
  readonly agents?: readonly { readonly name: string; readonly role?: unknown }[] | undefined
  readonly auth?:
    | (NonNullable<AdminRoleResolvable['auth']> & {
        readonly strategies?: readonly {
          readonly type: string
          readonly role?: unknown
          readonly deleteAfter?: unknown
        }[]
        readonly defaultRole?: string | undefined
        readonly sso?: unknown
        readonly twoFactor?: unknown
        readonly accessRequests?: { readonly roles: readonly string[] } | undefined
        readonly inviteLinks?: { readonly roles: readonly string[] } | undefined
      })
    | undefined
}

/** A number of days written as `7d`, or `undefined` when it is not one. */
const daysOf = (value: unknown): number | undefined => {
  if (typeof value !== 'string' || !/^[1-9]\d*d$/.test(value)) return undefined
  return Number(value.slice(0, -1))
}

/** The app's anonymous strategy, or `undefined` when it does not declare one. */
export const anonymousStrategyOf = (app: AnonymousApp): AnonymousStrategyConfig | undefined => {
  const declared = (app.auth?.strategies ?? []).find((strategy) => strategy.type === 'anonymous')
  if (declared === undefined || typeof declared.role !== 'string') return undefined
  return {
    role: declared.role,
    deleteAfterDays: daysOf(declared.deleteAfter) ?? DEFAULT_GUEST_RETENTION_DAYS,
  }
}

/** The role new accounts get when the app names none. */
const defaultRoleOf = (app: AnonymousApp): string => app.auth?.defaultRole ?? 'member'

/** The first refusal of the guest role itself, naming the key and the role. */
const guestRoleIssue = (app: AnonymousApp, role: string): string | undefined => {
  if (!assignableRoleNames(app).has(role)) {
    return `auth.strategies anonymous role "${role}" is not a role the app declares. Declare it in auth.roles.`
  }
  if (isAdminEquivalent(role, app) || isAdminTier(role, app)) {
    return `auth.strategies anonymous role "${role}" is an administrator role: a guest account never administers the app. Name a role of its own.`
  }
  if (role === defaultRoleOf(app)) {
    return `auth.strategies anonymous role "${role}" is the defaultRole: a sign-up would then stay a guest. Name a role of its own, or change auth.defaultRole.`
  }
  return undefined
}

/** The roles a `roleMapping.map` gives, whatever the claim values. */
const mappedRolesOf = (map: unknown): readonly unknown[] =>
  typeof map === 'object' && map !== null
    ? Object.values(map as Readonly<Record<string, unknown>>)
    : []

/** The roles an `auth.sso` provider's `roleMapping` may give, by provider id. */
const ssoMappedRoles = (
  sso: unknown
): readonly { readonly provider: string; readonly roles: readonly string[] }[] =>
  (Array.isArray(sso) ? (sso as readonly unknown[]) : []).flatMap((entry) => {
    if (typeof entry !== 'object' || entry === null) return []
    const { id, roleMapping } = entry as {
      readonly id?: unknown
      readonly roleMapping?: { readonly map?: unknown; readonly default?: unknown }
    }
    if (typeof id !== 'string' || roleMapping === undefined) return []
    const roles = [...mappedRolesOf(roleMapping.map), roleMapping.default].filter(
      (name): name is string => typeof name === 'string'
    )
    return [{ provider: id, roles }]
  })

/** The refusal of the guest role held by an agent or given by single sign-on, naming it. */
const accountRoadIssue = (app: AnonymousApp, role: string): string | undefined => {
  const agent = (app.agents ?? []).find((entry) => entry.role === role)
  if (agent !== undefined) {
    return `agents "${agent.name}" holds role "${role}", the guest role of the anonymous strategy: only a guest sign-in gives it. Give the agent another role.`
  }
  const sso = ssoMappedRoles(app.auth?.sso).find((provider) => provider.roles.includes(role))
  return sso === undefined
    ? undefined
    : `auth.sso provider "${sso.provider}" roleMapping names "${role}", the guest role of the anonymous strategy: only a guest sign-in gives it. Remove it from the mapping.`
}

/** The refusal of a role another setting may grant, naming that setting. */
const grantedElsewhereIssue = (app: AnonymousApp, role: string): string | undefined => {
  const { auth } = app
  const road = accountRoadIssue(app, role)
  if (road !== undefined) return road
  if (auth?.accessRequests?.roles.includes(role) === true) {
    return `auth.accessRequests.roles names "${role}", the guest role of the anonymous strategy: only a guest sign-in gives it. Remove it.`
  }
  if (auth?.inviteLinks?.roles.includes(role) === true) {
    return `auth.inviteLinks.roles names "${role}", the guest role of the anonymous strategy: only a guest sign-in gives it. Remove it.`
  }
  return undefined
}

/** Whether a compulsory second factor (`auth.twoFactor.required`) covers `role`. */
const compulsoryFactorCovers = (app: AnonymousApp, role: string): boolean => {
  const twoFactor = app.auth?.twoFactor
  if (typeof twoFactor !== 'object' || twoFactor === null || !('required' in twoFactor)) {
    return false
  }
  const { required } = twoFactor as { readonly required?: unknown }
  if (typeof required !== 'object' || required === null) return false
  const { roles } = required as { readonly roles?: readonly string[] }
  return roles === undefined || roles.includes(role)
}

/** Whether the app has a way in besides the anonymous strategy, so a guest can upgrade. */
const hasAnotherWayIn = (app: AnonymousApp): boolean =>
  (app.auth?.strategies ?? []).some((strategy) => strategy.type !== 'anonymous') ||
  (app.auth?.sso !== undefined && app.auth.sso !== null)

/**
 * The load-time refusal of the anonymous strategy, naming the key and the role;
 * `undefined` when it holds or the app does not declare it.
 */
export const validateAnonymousStrategy = (app: AnonymousApp): string | undefined => {
  const strategy = anonymousStrategyOf(app)
  if (strategy === undefined) return undefined
  const { role } = strategy
  const issue = guestRoleIssue(app, role) ?? grantedElsewhereIssue(app, role)
  if (issue !== undefined) return issue
  if (compulsoryFactorCovers(app, role)) {
    return `auth.twoFactor.required covers "${role}", the guest role of the anonymous strategy: a guest account has no address to enrol a second factor with. Name the roles it covers in auth.twoFactor.required.roles, without "${role}".`
  }
  return hasAnotherWayIn(app)
    ? undefined
    : 'auth.strategies holds only the anonymous strategy: a guest could never sign up to keep her account. Add another strategy (emailAndPassword, magicLink, oauth) or an auth.sso provider.'
}

/**
 * The refusal of a road that would give `role` to an account other than a
 * guest sign-in: a `400` naming the role. `undefined` when `role` (a stored
 * role, several roles comma-separated) does not carry the guest role, or the
 * app declares no anonymous strategy.
 */
export const guestRoleRefusal = (app: AnonymousApp, role: unknown): string | undefined => {
  const guest = anonymousStrategyOf(app)?.role
  if (guest === undefined) return undefined
  const names = Array.isArray(role)
    ? role.filter((name): name is string => typeof name === 'string')
    : storedRoleNames(typeof role === 'string' ? role : undefined)
  return names.includes(guest)
    ? `The role "${guest}" is held by guest accounts only: only a guest sign-in gives it.`
    : undefined
}

/**
 * Whether a road other than a guest sign-in may give `roleName`: a role the app
 * knows, and not the guest role.
 */
export const isGivableRole = (roleName: string, app: AnonymousApp): boolean =>
  assignableRoleNames(app).has(roleName) && guestRoleRefusal(app, roleName) === undefined

const DAY_MS = 24 * 60 * 60 * 1000

/**
 * The instant before which a guest account's last use makes it due for
 * deletion, for a sweep running at `now` (epoch milliseconds).
 */
export const guestRetentionCutoff = (strategy: AnonymousStrategyConfig, now: number): number =>
  now - strategy.deleteAfterDays * DAY_MS

/**
 * Whether a guest account is due: its last use (the newest of its sessions'
 * last activity, else its creation) is older than the cutoff.
 */
export const isGuestAccountDue = (
  lastUse: { readonly createdAt: number; readonly lastSessionUse: number | undefined },
  cutoff: number
): boolean => Math.max(lastUse.createdAt, lastUse.lastSessionUse ?? 0) < cutoff
