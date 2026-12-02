/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `auth.inviteLinks`, read: who may create a link, what a link may grant, the
 * link a creation body describes, and the address a link may invite. Pure;
 * the app is a parameter.
 *
 *  - A CREATOR holds a role in `creators`, by default every role that may
 *    administer the app (`canEditOperations`).
 *  - A link grants one of `roles`, none of them an administrator role or the
 *    guest role of an anonymous strategy, and at or below its creator's level
 *    (an administrator may grant any listed role).
 *  - A link lasts at most `maxLifetime` (default 7 days), counts from 1 to
 *    1000 uses when asked to, and may narrow the app's email domains, never
 *    widen them.
 */

import { emailDomainAllowed } from './allowed-email-domains-service'
import { addressDomain } from './domains-service'
import {
  assignableRoleNames,
  BUILT_IN_ROLE_LEVELS,
  canEditOperations,
  isAdminEquivalent,
  isAdminTier,
} from './roles/role'
import { roleSegments } from './roles/role-write-validation'
import { unreachableAddressRefusal } from './strategies/oauth/provider-address-service'
import type { AdminRoleResolvable } from './roles/role'

/** Where a link opens: `/invite/<secret>`. */
export const INVITE_LINK_PATH_PREFIX = '/invite'

/** How long a link lasts when the configuration names no `maxLifetime`. */
export const DEFAULT_INVITE_LINK_LIFETIME_DAYS = 7

/** The most live links one creator may hold. */
export const MAX_LIVE_INVITE_LINKS_PER_CREATOR = 50

/** The most uses a link may be given. */
export const MAX_INVITE_LINK_USES = 1000

/** How many addresses one client address may send through links in an hour. */
export const INVITE_LINK_ASKS_PER_CLIENT_PER_HOUR = 10

/** How many times one address may be sent through one link in an hour. */
export const INVITE_LINK_ASKS_PER_ADDRESS_PER_HOUR = 3

/** How long an expired or revoked link's row is kept before it is deleted. */
export const INVITE_LINK_RETENTION_MS = 30 * 24 * 60 * 60 * 1000

const DAY_MS = 24 * 60 * 60 * 1000

/** The app's invite-link settings, every default resolved. */
export interface InviteLinkPolicy {
  readonly roles: readonly string[]
  readonly creators: readonly string[]
  readonly maxLifetimeDays: number
}

/** The app as this module reads it. */
export type InviteLinksApp = AdminRoleResolvable & {
  readonly auth?:
    | (NonNullable<AdminRoleResolvable['auth']> & {
        readonly inviteLinks?:
          | {
              readonly roles: readonly string[]
              readonly creators?: readonly string[] | undefined
              readonly maxLifetime?: string | undefined
            }
          | undefined
        readonly strategies?: readonly { readonly type: string; readonly role?: unknown }[]
        readonly allowedEmailDomains?: unknown
      })
    | undefined
}

/** A number of days written as `7d`, or `undefined` when it is not one. */
const daysOf = (value: unknown): number | undefined => {
  if (typeof value !== 'string' || !/^[1-9]\d*d$/.test(value)) return undefined
  return Number(value.slice(0, -1))
}

/** The app's policy, or `undefined` when it does not declare invite links. */
export const inviteLinkPolicyOf = (app: InviteLinksApp): InviteLinkPolicy | undefined => {
  const declared = app.auth?.inviteLinks
  if (declared === undefined) return undefined
  const known = [...assignableRoleNames(app)]
  return {
    roles: declared.roles,
    creators: declared.creators ?? known.filter((role) => canEditOperations(role, app)),
    maxLifetimeDays: daysOf(declared.maxLifetime) ?? DEFAULT_INVITE_LINK_LIFETIME_DAYS,
  }
}

/** Whether a stored role grants a creator role. */
export const isInviteLinkCreator = (policy: InviteLinkPolicy, role: string | undefined): boolean =>
  roleSegments(role).some((segment) => policy.creators.includes(segment))

/** The guest role of the app's anonymous strategy, if it declares one. */
export const guestRoleOf = (app: InviteLinksApp): string | undefined => {
  const anonymous = (app.auth?.strategies ?? []).find((strategy) => strategy.type === 'anonymous')
  return typeof anonymous?.role === 'string' ? anonymous.role : undefined
}

/**
 * The load-time refusal of the settings, naming `inviteLinks` and the role: a
 * role the app does not have, a role a link may grant that is an
 * administrator role or the guest role. `undefined` when they hold.
 */
export const validateInviteLinks = (app: InviteLinksApp): string | undefined => {
  const declared = app.auth?.inviteLinks
  if (declared === undefined) return undefined
  const known = assignableRoleNames(app)
  const unknown = [...declared.roles, ...(declared.creators ?? [])].find((role) => !known.has(role))
  if (unknown !== undefined) {
    return `auth.inviteLinks names the role "${unknown}", which the app does not have. Declare it in auth.roles, or remove it.`
  }
  const admin = declared.roles.find(
    (role) => isAdminTier(role, app) || isAdminEquivalent(role, app)
  )
  if (admin !== undefined) {
    return `auth.inviteLinks.roles names "${admin}", an administrator role: an administrator is made by an administrator, never through a link. Remove it.`
  }
  const guest = guestRoleOf(app)
  return guest !== undefined && declared.roles.includes(guest)
    ? `auth.inviteLinks.roles names "${guest}", the guest role of the anonymous strategy: only a guest sign-in gives it. Remove it.`
    : undefined
}

/** A role's level, the declared one first; an unknown role ranks at 0. */
const levelOf = (app: AdminRoleResolvable, role: string): number => {
  const declared = (app.auth?.roles ?? []).find((entry) => entry.name === role)
  if (typeof declared?.level === 'number') return declared.level
  return BUILT_IN_ROLE_LEVELS[role] ?? 0
}

/** Whether a creator holding `creatorRole` may grant `role` through a link. */
export const mayGrantThroughLink = (
  app: AdminRoleResolvable,
  creatorRole: string | undefined,
  role: string
): boolean => {
  const segments = roleSegments(creatorRole)
  if (segments.some((segment) => isAdminEquivalent(segment, app))) return true
  const ceiling = Math.max(0, ...segments.map((segment) => levelOf(app, segment)))
  return levelOf(app, role) <= ceiling
}

/**
 * Whether a link still grants its role, judged with its creator's role of the
 * moment: the app still lists the role, the creator still holds a creator
 * role, and the role is still at or below her level. A creator moved down,
 * or gone (no role), leaves her links dead.
 */
export const linkStillGrants = (
  app: AdminRoleResolvable,
  policy: InviteLinkPolicy,
  linkRole: string,
  creatorRole: string | undefined
): boolean =>
  policy.roles.includes(linkRole) &&
  isInviteLinkCreator(policy, creatorRole) &&
  mayGrantThroughLink(app, creatorRole, linkRole)

/** A link as its creator asked for it, every field checked. */
export interface InviteLinkDraft {
  readonly role: string
  readonly expiresInMs: number
  /** How many accounts the link may make; `undefined` for no count. */
  readonly maxUses: number | undefined
  readonly allowedEmailDomains: readonly string[]
}

/** The body read as a link, or the refusal naming the field (a `400`). */
export type InviteLinkReading =
  | { readonly ok: true; readonly draft: InviteLinkDraft }
  | { readonly ok: false; readonly message: string }

const refuse = (message: string): InviteLinkReading => ({ ok: false, message })

const DOMAIN_PATTERN = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/

/** The domains a link keeps its addresses to, lower case, or a refusal. */
const linkDomainsOf = (
  raw: unknown,
  app: InviteLinksApp
): readonly string[] | InviteLinkReading => {
  if (raw === undefined || raw === null) return []
  if (!Array.isArray(raw) || raw.some((entry) => typeof entry !== 'string')) {
    return refuse('allowedEmailDomains must be a list of email domains.')
  }
  const domains = (raw as readonly string[]).map((entry) => entry.trim().toLowerCase())
  const malformed = domains.find((domain) => !DOMAIN_PATTERN.test(domain))
  if (malformed !== undefined) {
    return refuse(`allowedEmailDomains: "${malformed}" is not an email domain.`)
  }
  // A link narrows the app-wide list, never widens it.
  const outside = domains.find((domain) => !emailDomainAllowed(app.auth, `x@${domain}`))
  return outside === undefined
    ? domains
    : refuse(`allowedEmailDomains: "${outside}" is not among the app's allowed email domains.`)
}

/** The lifetime asked for, in milliseconds, or a refusal. */
const lifetimeOf = (raw: unknown, policy: InviteLinkPolicy): number | InviteLinkReading => {
  if (raw === undefined || raw === null) return policy.maxLifetimeDays * DAY_MS
  const days = daysOf(raw)
  if (days === undefined) {
    return refuse('expiresIn must be a number of days, such as "7d".')
  }
  return days > policy.maxLifetimeDays
    ? refuse(
        `expiresIn is longer than ${String(policy.maxLifetimeDays)}d, the longest a link may last.`
      )
    : days * DAY_MS
}

/** The number of uses asked for (`'none'` for no count), or a refusal. */
const usesOf = (raw: unknown): number | 'none' | InviteLinkReading => {
  if (raw === undefined || raw === null) return 'none'
  return typeof raw === 'number' && Number.isInteger(raw) && raw >= 1 && raw <= MAX_INVITE_LINK_USES
    ? raw
    : refuse(`maxUses must be a whole number from 1 to ${String(MAX_INVITE_LINK_USES)}.`)
}

/**
 * Read a creation body for a creator holding `creatorRole`: the role one of
 * `roles` and within her level, the lifetime within `maxLifetime`, the uses
 * from 1 to 1000, the domains inside the app's own.
 */
export const readInviteLinkDraft = (
  body: Readonly<Record<string, unknown>>,
  policy: InviteLinkPolicy,
  context: { readonly app: InviteLinksApp; readonly creatorRole: string | undefined }
): InviteLinkReading => {
  const { role } = body
  if (typeof role !== 'string' || !policy.roles.includes(role)) {
    return refuse(`role must be one of the roles a link may grant: ${policy.roles.join(', ')}.`)
  }
  if (!mayGrantThroughLink(context.app, context.creatorRole, role)) {
    return refuse(`role "${role}" is above your own: a link grants your level at most.`)
  }
  const expiresInMs = lifetimeOf(body['expiresIn'], policy)
  if (typeof expiresInMs === 'object') return expiresInMs
  const uses = usesOf(body['maxUses'])
  if (typeof uses === 'object') return uses
  const allowedEmailDomains = linkDomainsOf(body['allowedEmailDomains'], context.app)
  if (!Array.isArray(allowedEmailDomains)) return allowedEmailDomains as InviteLinkReading
  const maxUses = uses === 'none' ? undefined : uses
  return { ok: true, draft: { role, expiresInMs, maxUses, allowedEmailDomains } }
}

const isAddress = (value: string): boolean =>
  value.length <= 320 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)

/**
 * The address typed on a link's page, lower case, or the refusal (a `400`):
 * malformed, unreachable, outside the link's domains or the app's.
 */
export const readInviteLinkAddress = (
  raw: unknown,
  linkDomains: readonly string[],
  app: InviteLinksApp
):
  | { readonly ok: true; readonly email: string }
  | { readonly ok: false; readonly message: string } => {
  if (typeof raw !== 'string' || !isAddress(raw.trim())) {
    return { ok: false, message: 'email must be the address to invite.' }
  }
  const email = raw.trim().toLowerCase()
  const unreachable = unreachableAddressRefusal(email)
  if (unreachable !== undefined) return { ok: false, message: unreachable }
  const domain = addressDomain(email)
  const outsideLink =
    linkDomains.length > 0 && (domain === undefined || !linkDomains.includes(domain))
  if (outsideLink || !emailDomainAllowed(app.auth, email)) {
    return {
      ok: false,
      message: "This address's domain is not among the domains this link invites.",
    }
  }
  return { ok: true, email }
}
