/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Use cases for the invitation LIFECYCLE — list / resend / revoke.
 *
 * Sovrium could already ISSUE an invitation and ACCEPT one; it could not show
 * an operator what was outstanding, send one again, or take one back. An
 * operator who invited someone and heard nothing had no way to tell whether the
 * invitation existed, expired, or had already been accepted.
 *
 * Two contracts hold across everything here:
 *
 *   1. **An invitation is identified by its row id, never by its token.** The
 *      token is the credential that ACCEPTS the invitation; the id merely names
 *      it. Keying the operator endpoints on the id is what lets the pending list
 *      stay token-free while remaining actionable — a list keyed on a credential
 *      would force every console row, log line and screenshot to carry one.
 *   2. **Expired invitations are listed, not hidden.** "It expired" and "it was
 *      never sent" are different operator problems with different next actions.
 *
 * Issue + accept live in the sibling `admin-invitation.ts`; this module is split
 * out only to keep both files within the module-size budget.
 */

import { Effect } from 'effect'
import {
  invitationCall,
  Invitations,
  type InvitationServiceError,
} from '@/application/ports/services/invitations'
import { buildAcceptInvitationUrl } from '@/application/use-cases/auth/admin-invitation'
import {
  withdrawByDecline,
  withdrawByRevoke,
} from '@/application/use-cases/auth/invitation-withdrawal'
import { resolveInvitationExpiryMs } from '@/domain/models/app/auth/invitation-expiry-service'
import { logError } from '@/infrastructure/logging/logger'
import type {
  InvitationMailer,
  InvitationStore,
  PendingInvitationRow,
} from '@/application/ports/contracts/invitation-services'
import type { AuditLogRepository } from '@/application/ports/repositories/admin/audit-log-repository'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { Auth } from '@/domain/models/app/auth'
import type { AdminRoleResolvable } from '@/domain/models/app/auth/roles'
import type { InvitationLinkPage } from '@/domain/models/app/pages/invitation-link-service'

/**
 * Lifecycle state of one invitation, derived from `expiresAt` rather than
 * stored. There is no third state on this surface: an ACCEPTED invitation has
 * had its row consumed by the accept flow, so it is absent rather than listed
 * with a status.
 */
export type InvitationStatus = 'pending' | 'expired'

/** One pending invitation as the operator surfaces see it — no token, ever. */
export interface InvitationListItem {
  readonly id: string
  readonly email: string
  readonly role: string
  readonly invitedBy: string | null
  readonly status: InvitationStatus
  readonly createdAt: string
  readonly expiresAt: string
}

/**
 * The role reported for an invitee whose `auth.user.role` column is NULL or
 * empty. Mirrors the platform default registration role and the same
 * coalescing the users directory applies, so the response's non-empty-role
 * invariant always holds.
 */
const DEFAULT_INVITATION_ROLE = 'member'

/**
 * Project one stored invitation into the operator-facing row.
 *
 * `invitedBy` stays `null` rather than becoming a placeholder string when no
 * inviter was recorded: `null` says "not recorded", which a reader can act on,
 * whereas a stand-in address would be indistinguishable from a real one.
 */
const projectInvitation = (
  row: Readonly<PendingInvitationRow>,
  // eslint-disable-next-line functional/prefer-immutable-types -- Date is structurally mutable; read-only here
  now: Date
): InvitationListItem => ({
  id: row.id,
  email: row.email,
  role: row.role !== null && row.role.length > 0 ? row.role : DEFAULT_INVITATION_ROLE,
  invitedBy: row.invitedBy ?? null,
  status: row.expiresAt.getTime() <= now.getTime() ? 'expired' : 'pending',
  createdAt: row.createdAt.toISOString(),
  expiresAt: row.expiresAt.toISOString(),
})

/**
 * List every outstanding invitation as operator-facing rows.
 *
 * `now` is injected so the pending/expired boundary is testable without waiting
 * out a 72-hour TTL.
 */
export const listInvitations = Effect.fn('auth.list-invitations')(function* () {
  const { store } = yield* Invitations
  const rows = yield* invitationCall('list the pending invitations', () =>
    store.listPendingInvitations()
  )
  return projectInvitations(rows, new Date())
})

/** Project pending rows onto operator-facing items — pure, shared with the attention strip. */
export const projectInvitations = (
  rows: readonly Readonly<PendingInvitationRow>[],
  // eslint-disable-next-line functional/prefer-immutable-types -- Date is structurally mutable; read-only here
  now: Date
): readonly InvitationListItem[] => rows.map((row) => projectInvitation(row, now))

/**
 * Outcome of a resend or revoke attempt, keyed by the invitation row id.
 *
 * The success branch is generic over what the action has to hand back: a resend
 * returns the REFRESHED invitation (the console patches the row it already
 * renders), a revoke returns only the id it removed (the row is gone, and
 * returning its fields would invite the reading that revoke merely hid it).
 */
export type InvitationActionResult<T> =
  | { readonly status: 'ok'; readonly value: T }
  | { readonly status: 'not-found'; readonly message: string }
  | { readonly status: 'conflict'; readonly message: string }
  | { readonly status: 'internal-error'; readonly message: string }

/**
 * Re-send an outstanding invitation and re-arm its expiry.
 *
 * **The token is REUSED, not rotated, and never leaves the server.** The
 * operator's intent when resending is "they did not receive it, send it again",
 * which the same link satisfies; rotating would additionally require handing the
 * new token back to the caller, putting a live credential into an API response,
 * a console and a log for no behavioural gain. Revoke already exists for the
 * case where the operator wants the outstanding link dead.
 *
 * The expiry IS re-armed, because a resend of an about-to-expire invitation that
 * kept the old deadline would deliver a link that dies moments later.
 */
export const resendInvitation = Effect.fn('auth.resend-invitation')(function* (params: {
  readonly authConfig: Auth | undefined
  readonly emailHandlers: InvitationMailer
  readonly baseURL: string
  readonly inviterName: string
  readonly id: string
  /** The app's pages: the resent link opens its invitation page, like the first one. */
  readonly pages?: readonly InvitationLinkPage[] | undefined
}): Effect.fn.Return<
  InvitationActionResult<InvitationListItem>,
  InvitationServiceError,
  Invitations
> {
  const { store } = yield* Invitations
  const invitation = yield* invitationCall('find the invitation', () =>
    store.findInvitationById(params.id)
  )
  if (!invitation) {
    return { status: 'not-found', message: 'Not Found' }
  }

  const rows = yield* invitationCall('list the pending invitations', () =>
    store.listPendingInvitations()
  )
  const listed = rows.find((row) => row.id === invitation.id)
  if (!listed) {
    // The row exists but its invitee account does not — nobody to resend to.
    return { status: 'not-found', message: 'Not Found' }
  }

  const expiresAt = new Date(Date.now() + resolveInvitationExpiryMs(params.authConfig))
  if (!(yield* refreshExpiry(store, invitation.id, expiresAt))) {
    return { status: 'internal-error', message: 'Failed to resend invitation' }
  }

  const acceptUrl = buildAcceptInvitationUrl(params.baseURL, invitation.token, params.pages)
  // Awaited so a fixture observing the mailbox cannot race the response.
  yield* invitationCall('send the invitation', () =>
    params.emailHandlers.invitation({
      email: listed.email,
      name: listed.email,
      url: acceptUrl,
      inviterName: params.inviterName,
    })
  )

  // Projected from the row we just refreshed rather than re-read: the `id` is
  // unchanged by construction (resend REFRESHES the row, it does not replace
  // it), so the console can patch the row it already renders.
  return {
    status: 'ok',
    value: projectInvitation({ ...listed, expiresAt }, new Date()),
  }
})

/**
 * Revoke an outstanding invitation.
 *
 * The account ends with it when the invitation created it (erased, or banned
 * through the last-administrator rail when it already got in another way; see
 * {@link withdrawByRevoke}; the ban is recorded as the administrator `adminId`'s), then the row goes. When the rail refuses, the revoke answers `conflict` and writes nothing. Deleting the row is what makes the
 * emailed link INERT: the accept flow resolves a token by looking that row up,
 * so once it is gone the link fails closed. A revoke that only cleared an
 * operator list would leave a standing grant the operator believes they cancelled.
 */
export const revokeInvitation = Effect.fn('auth.revoke-invitation')(function* (
  id: string,
  app: AdminRoleResolvable,
  adminId: string
): Effect.fn.Return<
  InvitationActionResult<string>,
  InvitationServiceError,
  Invitations | AuthRepository | AuditLogRepository
> {
  const { store } = yield* Invitations
  const invitation = yield* invitationCall('find the invitation', () =>
    store.findInvitationById(id)
  )
  if (!invitation) {
    return { status: 'not-found', message: 'Not Found' }
  }
  return yield* withdrawByRevoke(store, invitation, app, adminId)
})

/** Push an invitation's expiry out; whether it was stored (a failure is logged). */
const refreshExpiry = (
  store: InvitationStore,
  id: string,
  expiresAt: Readonly<Date>
): Effect.Effect<boolean> =>
  invitationCall('refresh the invitation expiry', () =>
    store.refreshInvitationExpiry(id, expiresAt)
  ).pipe(
    Effect.as(true),
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[admin-invitation] Failed to refresh invitation expiry', cause))
    ),
    // effect-swallow: logged above; an unrefreshed row answers the resend's `internal-error` and no email goes out.
    Effect.orElseSucceed(() => false)
  )

/**
 * Decline an invitation from its link — the invitee's answer, by TOKEN.
 *
 * The token IS the invitee's credential, so holding it is what lets her refuse.
 * A decline ends the invitation and never changes an account that can already
 * be signed in to, whether the link is live or expired: holding a link is no
 * right over that account. An account with no way in is erased only when the
 * invitation created it (see {@link withdrawByDecline}). A token
 * that names no outstanding invitation is answered as not found, exactly like
 * one that never existed, so a probe learns nothing.
 */
export const declineInvitation = Effect.fn('auth.decline-invitation')(function* (
  token: string,
  app: AdminRoleResolvable
): Effect.fn.Return<
  InvitationActionResult<string>,
  InvitationServiceError,
  Invitations | AuthRepository | AuditLogRepository
> {
  const { store } = yield* Invitations
  const invitation =
    token === ''
      ? undefined
      : yield* invitationCall('find the invitation token', () => store.findInvitationToken(token))
  if (!invitation) {
    return { status: 'not-found', message: 'Not Found' }
  }
  return yield* withdrawByDecline(store, invitation, app)
})
