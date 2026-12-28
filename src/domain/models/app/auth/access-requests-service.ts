/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `auth.accessRequests`, read: who may ask, who may decide, what a request
 * may ask for, and the request a body describes. Pure; the app is a parameter.
 *
 *  - An APPROVER is an account whose role may edit operations
 *    (`canEditOperations`), restricted to `approvers` when the app names them.
 *    By default, every such role.
 *  - A REQUESTER is an account holding a role in `requesters`, by default
 *    every role that is not an approver. An approver never asks, so she never
 *    decides her own request.
 *  - A request asks for one of `roles`, none of them an administrator role:
 *    an administrator is made by an administrator's direct act.
 */

import { isValidEmail } from '@/domain/kernel/sanitize/email-validation'
import { emailDomainAllowed } from './allowed-email-domains-service'
import { adminPlaneAdmits } from './passkeys-service'
import { assignableRoleNames, canEditOperations, isAdminTier } from './roles/role'
import { roleSegments } from './roles/role-write-validation'
import { unreachableAddressRefusal } from './strategies/oauth/provider-address-service'
import type { AdminRoleResolvable } from './roles/role'

/** Where an approver's decision link opens, and where its confirmation posts. */
export const ACCESS_REQUEST_EMAIL_PATH = '/api/auth/access-requests/email'

/** How long a pending request lasts. */
export const ACCESS_REQUEST_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000

/**
 * How long a request may stay `deciding` (an approval carrying out its act)
 * before the sweep returns it to `pending`: a decision the process stopped in
 * the middle of never holds the request for the rest of its 30 days.
 */
export const ACCESS_REQUEST_DECIDING_LEASE_MS = 10 * 60 * 1000

/** How many pending requests one person may hold. */
export const MAX_PENDING_ACCESS_REQUESTS = 20

/** The longest note a request may carry. */
export const ACCESS_REQUEST_NOTE_MAX_LENGTH = 500

/** How many approvers one request is emailed to, the oldest accounts first. */
export const MAX_ACCESS_REQUEST_APPROVERS_MAILED = 50

/** How many requests one person may make in an hour, each one mailing the approvers. */
export const ACCESS_REQUESTS_PER_HOUR = 30

/** How many invitation requests may name one address in an hour, whoever makes them. */
export const ACCESS_REQUESTS_PER_ADDRESS_PER_HOUR = 5

export type AccessRequestKind = 'invite' | 'role'

/** The app's access-request settings, every default resolved. */
export interface AccessRequestPolicy {
  readonly roles: readonly string[]
  readonly kinds: readonly AccessRequestKind[]
  readonly requesters: readonly string[]
  readonly approvers: readonly string[]
}

/** The app as this module reads it. */
export type AccessRequestsApp = AdminRoleResolvable & {
  readonly auth?:
    | (NonNullable<AdminRoleResolvable['auth']> & {
        readonly accessRequests?:
          | {
              readonly roles: readonly string[]
              readonly kinds?: readonly AccessRequestKind[] | undefined
              readonly requesters?: readonly string[] | undefined
              readonly approvers?: readonly string[] | undefined
            }
          | undefined
        readonly allowedEmailDomains?: unknown
      })
    | undefined
}

/** The app's policy, or `undefined` when it does not declare access requests. */
export const accessRequestPolicyOf = (app: AccessRequestsApp): AccessRequestPolicy | undefined => {
  const declared = app.auth?.accessRequests
  if (declared === undefined) return undefined
  const known = [...assignableRoleNames(app)]
  const approvers = declared.approvers ?? known.filter((role) => canEditOperations(role, app))
  return {
    roles: declared.roles,
    kinds: declared.kinds ?? ['invite', 'role'],
    requesters: declared.requesters ?? known.filter((role) => !approvers.includes(role)),
    approvers,
  }
}

/** Whether a stored role grants an approver role (and may still edit operations). */
export const isAccessRequestApprover = (
  policy: AccessRequestPolicy,
  role: string | undefined,
  app: AdminRoleResolvable
): boolean =>
  roleSegments(role).some(
    (segment) => policy.approvers.includes(segment) && canEditOperations(segment, app)
  )

/**
 * Whether a caller sees and decides other people's requests through the API:
 * an approver role, on a session opened with a passkey where the app requires
 * one of its administrators. An API key says nothing of how a session was
 * opened, so there it sees only its owner's own.
 *
 * An emailed decision link opens no session and is judged by
 * {@link isAccessRequestApprover} alone.
 */
export const administersAccessRequests = (
  policy: AccessRequestPolicy,
  caller: { readonly role: string | undefined; readonly signInMethod: string | null | undefined },
  app: AdminRoleResolvable & { readonly auth?: object }
): boolean =>
  adminPlaneAdmits(isAccessRequestApprover(policy, caller.role, app), app, caller.signInMethod)

/** Whether a stored role grants a requester role, and no approver role. */
export const isAccessRequestRequester = (
  policy: AccessRequestPolicy,
  role: string | undefined,
  app: AdminRoleResolvable
): boolean =>
  !isAccessRequestApprover(policy, role, app) &&
  roleSegments(role).some((segment) => policy.requesters.includes(segment))

/**
 * The load-time refusal of the settings, naming `accessRequests` and the
 * role: a role the app does not have, a role asked for that is an
 * administrator role, an approver role that is not one, or a role both
 * requester and approver. `undefined` when they hold.
 */
export const validateAccessRequests = (app: AccessRequestsApp): string | undefined => {
  const declared = app.auth?.accessRequests
  if (declared === undefined) return undefined
  const approvers = accessRequestPolicyOf(app)?.approvers ?? []
  const checks: readonly (() => string | undefined)[] = [
    () => unknownRoleRefusal(app, declared),
    () => adminAskedRefusal(app, declared.roles),
    () => notAdminApproverRefusal(app, declared.approvers ?? []),
    () => bothRolesRefusal(declared.requesters ?? [], approvers),
  ]
  return checks.reduce<string | undefined>((found, check) => found ?? check(), undefined)
}

type DeclaredAccessRequests = NonNullable<NonNullable<AccessRequestsApp['auth']>['accessRequests']>

const unknownRoleRefusal = (
  app: AccessRequestsApp,
  declared: DeclaredAccessRequests
): string | undefined => {
  const known = assignableRoleNames(app)
  const named = [...declared.roles, ...(declared.requesters ?? []), ...(declared.approvers ?? [])]
  const unknown = named.find((role) => !known.has(role))
  return unknown === undefined
    ? undefined
    : `auth.accessRequests names the role "${unknown}", which the app does not have. Declare it in auth.roles, or remove it.`
}

const adminAskedRefusal = (
  app: AccessRequestsApp,
  roles: readonly string[]
): string | undefined => {
  const adminAsked = roles.find((role) => isAdminTier(role, app))
  return adminAsked === undefined
    ? undefined
    : `auth.accessRequests.roles names "${adminAsked}", an administrator role: an administrator is made by an administrator, never through a request. Remove it.`
}

const notAdminApproverRefusal = (
  app: AccessRequestsApp,
  approvers: readonly string[]
): string | undefined => {
  const notAdmin = approvers.find((role) => !canEditOperations(role, app))
  return notAdmin === undefined
    ? undefined
    : `auth.accessRequests.approvers names "${notAdmin}", which is not an administrator role. Name only roles that administer the app.`
}

const bothRolesRefusal = (
  requesters: readonly string[],
  approvers: readonly string[]
): string | undefined => {
  const both = requesters.find((role) => approvers.includes(role))
  return both === undefined
    ? undefined
    : `auth.accessRequests.requesters names "${both}", which also decides requests. A role either asks or decides: remove it from requesters.`
}

/** A request as its maker wrote it, every field checked. */
export interface AccessRequestDraft {
  readonly kind: AccessRequestKind
  readonly role: string
  readonly email?: string
  readonly note?: string
}

/** The body read as a request, or the refusal naming what is wrong (a `400`). */
export type AccessRequestReading =
  | { readonly ok: true; readonly draft: AccessRequestDraft }
  | { readonly ok: false; readonly message: string }

const refuse = (message: string): AccessRequestReading => ({ ok: false, message })

const isAddress = isValidEmail

/** The note: plain text, trimmed, absent when blank, or a refusal when too long. */
const noteOf = (raw: unknown): string | undefined | AccessRequestReading => {
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'string') return refuse('note must be text.')
  const note = raw.trim()
  if (note.length > ACCESS_REQUEST_NOTE_MAX_LENGTH) {
    return refuse(`note is longer than ${String(ACCESS_REQUEST_NOTE_MAX_LENGTH)} characters.`)
  }
  return note === '' ? undefined : note
}

/** The address of an `invite` request, lower-cased, or a refusal. */
const inviteAddressOf = (raw: unknown, app: AccessRequestsApp): string | AccessRequestReading => {
  if (typeof raw !== 'string' || !isAddress(raw.trim())) {
    return refuse('email must be the address to invite.')
  }
  const email = raw.trim().toLowerCase()
  // The administrator's invitation's own checks, called rather than restated.
  const unreachable = unreachableAddressRefusal(email)
  if (unreachable !== undefined) return refuse(unreachable)
  if (!emailDomainAllowed(app.auth, email)) {
    return refuse("This address's domain is not among the app's allowed email domains.")
  }
  return email
}

/**
 * Read a request body for `callerRole`: the kind accepted, the role one of
 * `roles` (for `role`, one she does not hold already), an `invite` address
 * well-formed and inside `allowedEmailDomains`, a note of plain text.
 */
export const readAccessRequest = (
  body: Readonly<Record<string, unknown>>,
  policy: AccessRequestPolicy,
  context: { readonly app: AccessRequestsApp; readonly callerRole: string | undefined }
): AccessRequestReading => {
  const { kind, role } = body
  if (kind !== 'invite' && kind !== 'role') return refuse('kind must be invite or role.')
  if (!policy.kinds.includes(kind)) {
    return refuse(`This app does not accept requests of the kind "${kind}".`)
  }
  if (typeof role !== 'string' || !policy.roles.includes(role)) {
    return refuse(
      `role must be one of the roles a request may ask for: ${policy.roles.join(', ')}.`
    )
  }
  const note = noteOf(body['note'])
  if (typeof note === 'object') return note
  const withNote = note === undefined ? {} : { note }
  return kind === 'role'
    ? readRoleRequest(role, context.callerRole, withNote)
    : readInviteRequest(body['email'], role, context.app, withNote)
}

/** A `role` request: refused for a role she already holds. */
const readRoleRequest = (
  role: string,
  callerRole: string | undefined,
  withNote: { readonly note?: string }
): AccessRequestReading =>
  roleSegments(callerRole).includes(role)
    ? refuse(`You already hold the role "${role}".`)
    : { ok: true, draft: { kind: 'role', role, ...withNote } }

/** An `invite` request: its address checked. */
const readInviteRequest = (
  rawEmail: unknown,
  role: string,
  app: AccessRequestsApp,
  withNote: { readonly note?: string }
): AccessRequestReading => {
  const email = inviteAddressOf(rawEmail, app)
  return typeof email === 'object'
    ? email
    : { ok: true, draft: { kind: 'invite', role, email, ...withNote } }
}

/**
 * The key the hourly bound on requests naming an address counts under: the
 * requester AND the address, so each member's requests for one address are
 * bounded on their own and one member's never use another's.
 */
export const addressBoundKey = (requesterId: string, email: string): string =>
  `address:${requesterId}:${email.toLowerCase()}`

/**
 * Whether `deciderId` is the request's own requester, who never decides it,
 * by the API or by an emailed link alike.
 */
export const decidesOwnRequest = (
  request: { readonly requesterId: string },
  deciderId: string
): boolean => request.requesterId === deciderId

/** Whether a request opened at `createdAt` has expired at `now`. */
export const accessRequestExpired = (
  createdAt: Readonly<Date> | string | number,
  now: number
): boolean => !(now - new Date(createdAt as string).getTime() < ACCESS_REQUEST_LIFETIME_MS)
