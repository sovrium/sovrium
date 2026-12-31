/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * An invitation an invite link sent, at its acceptance: the link is judged
 * again, and its use counted.
 *
 * Before the account is made, the link the invitation came from is re-read
 * with the configuration and its creator's role of the moment: revoked,
 * expired, its role no longer listed, its creator no longer a creator or moved
 * below its role, or deleted, the acceptance is refused. Then one
 * use is counted by compare-and-set, only while the link is under its
 * `maxUses`, so the last use goes to one acceptance only. Then a creator who is
 * not an administrator passes her scope grants on, read from her grants of that
 * moment, BEFORE the password is set, so no account ends with a password and
 * without them. An acceptance that fails or is refused up to the password gives
 * the use back. Once the password is set the account is made and the use stays
 * counted: the link row is forgotten and the use recorded as
 * `user.invite_link.used` under the new account, and a failure of either is
 * logged, never undoing the acceptance. An invitation that came from no link is
 * untouched.
 */

import { Cause, Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { InviteLinkRepository } from '@/application/ports/repositories/auth/invite-link-repository'
import {
  invitationCall,
  type InvitationServiceError,
} from '@/application/ports/services/invitations'
import { emitAuditEvent } from '@/application/use-cases/admin/audit-log-emit'
import { AUDIT_ACTIONS } from '@/domain/models/api/admin/audit-log/action-catalog'
import { inviteLinkPolicyOf, linkStillGrants } from '@/domain/models/app/auth/invite-links-service'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import { logError } from '@/infrastructure/logging/logger'
import { personActor } from './access-request-settle'
import type { InvitationStore } from '@/application/ports/contracts/invitation-services'
import type { Auth } from '@/domain/models/app/auth'

/** The link use an acceptance holds, or why it holds none. */
export type InviteLinkUse =
  | { readonly status: 'none' }
  | { readonly status: 'refused' }
  | {
      readonly status: 'claimed'
      readonly linkId: string
      readonly role: string
      readonly creatorId: string
      readonly creatorRole: string | undefined
    }

/** Judge the link the invitation to `userId` came from, and count one use (see the module header). */
export const claimInviteLinkUse = Effect.fn('auth.claim-invite-link-use')(function* (
  authConfig: Auth | undefined,
  userId: string
) {
  const repo = yield* InviteLinkRepository
  const linkId = yield* repo.invitationLinkOf(userId)
  if (linkId === undefined) return { status: 'none' } as const satisfies InviteLinkUse
  const policy = inviteLinkPolicyOf({ auth: authConfig })
  const link = yield* repo.findById(linkId)
  if (policy === undefined || link === undefined) {
    return { status: 'refused' } as const satisfies InviteLinkUse
  }
  const creatorRole = yield* (yield* AuthRepository).getUserRole(link.creatorId)
  if (
    !linkStillGrants({ auth: authConfig }, policy, link.role, creatorRole) ||
    !(yield* repo.claimUse(link.id, new Date()))
  ) {
    return { status: 'refused' } as const satisfies InviteLinkUse
  }
  return {
    status: 'claimed',
    linkId: link.id,
    role: link.role,
    creatorId: link.creatorId,
    creatorRole,
  } as const satisfies InviteLinkUse
})

/**
 * Give back a use counted for an acceptance that did not go through. A failure
 * to give it back is logged by its kind and swallowed: the acceptance's own
 * answer stands either way.
 */
export const releaseInviteLinkUseQuietly = (use: InviteLinkUse) =>
  use.status === 'claimed'
    ? Effect.gen(function* () {
        yield* (yield* InviteLinkRepository).releaseUse(use.linkId)
      }).pipe(
        Effect.tapCause(logKind('[auth] an invite-link use could not be given back')),
        // effect-swallow: logged above; the refusal or failure the acceptance answers stands either way.
        Effect.ignore,
        Effect.withSpan('auth.release-invite-link-use')
      )
    : Effect.void

/**
 * Pass a scoped creator's grants on to the account a link's invitation is
 * making, read from her grants of this moment; an administrator has none to
 * pass, and an app that declares no scope tables has none to copy. Idempotent
 * (a table the account already holds a grant on is skipped), and a failure
 * fails the acceptance rather than being swallowed.
 */
export const inheritInviteLinkScope = (
  store: InvitationStore,
  authConfig: Auth | undefined,
  inviteeId: string,
  use: InviteLinkUse
): Effect.Effect<void, InvitationServiceError> =>
  use.status === 'claimed' &&
  use.creatorRole !== undefined &&
  (authConfig?.scopeTables?.length ?? 0) > 0 &&
  !isAdminEquivalent(use.creatorRole, { auth: authConfig })
    ? Effect.asVoid(
        invitationCall('inherit the link creator scope', () =>
          store.inheritScopeAssignments({
            inviterId: use.creatorId,
            inviteeId,
            role: use.role,
            strict: true,
          })
        )
      ).pipe(Effect.withSpan('auth.inherit-invite-link-scope'))
    : Effect.void

/** Forget the link an invitation made through it came from, once its account is made. */
export const forgetInviteLinkOf = (userId: string, use: InviteLinkUse) =>
  use.status === 'claimed'
    ? Effect.gen(function* () {
        yield* (yield* InviteLinkRepository).forgetInvitation(userId)
      }).pipe(
        Effect.tapCause(
          logKind('[auth] an accepted invite-link invitation could not be forgotten')
        ),
        // effect-swallow: logged above; the account is made, and a row left behind only names its link.
        Effect.ignore,
        Effect.withSpan('auth.forget-invite-link-of')
      )
    : Effect.void

/** Record an acceptance that went through under the new account. */
export const recordInviteLinkUse = (userId: string, use: InviteLinkUse) =>
  use.status === 'claimed'
    ? Effect.gen(function* () {
        yield* emitAuditEvent({
          action: AUDIT_ACTIONS.USER_INVITE_LINK_USED,
          actor: yield* personActor(userId),
          resourceId: userId,
          severity: 'info',
          result: 'success',
          transport: 'api',
          metadata: { linkId: use.linkId, role: use.role },
        })
      }).pipe(
        Effect.tapCause(logKind('[auth] an invite-link use could not be recorded')),
        // effect-swallow: logged above; the account is made, and its use stays counted.
        Effect.ignore,
        Effect.withSpan('auth.record-invite-link-use')
      )
    : Effect.void

/** Log a failure by its kind alone: a database error's text can carry an address. */
const logKind =
  (message: string) =>
  (cause: Cause.Cause<unknown>): Effect.Effect<void> =>
    Effect.sync(() => {
      const failure = Cause.squash(cause)
      const tag =
        typeof failure === 'object' && failure !== null
          ? ((failure as { readonly _tag?: unknown })._tag ?? failure.constructor.name)
          : typeof failure
      logError(`${message} (${String(tag)})`)
    })
