/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Taking an invitation back, by a revoke (the operator) or a decline (the
 * invitee): what happens to its account, then the row. Split out of
 * `admin-invitation-lifecycle.ts`, which keeps the list, the resend and the two
 * entry points.
 */

import { Effect } from 'effect'
import { invitationCall, InvitationServiceError } from '@/application/ports/services/invitations'
import { recordEndedConnections } from '@/application/use-cases/auth/ai-client-trail'
import { banUnderLastAdminRail } from '@/application/use-cases/auth/last-admin-rail'
import { recordBan } from '@/application/use-cases/auth/record-user-acts'
import { noWayInWithdrawal } from '@/domain/models/app/auth/invitee-standing-service'
import { logError } from '@/infrastructure/logging/logger'
import type { OAuthEndingCause } from '@/application/ports/contracts/auth-hook-policies'
import type {
  InvitationStore,
  InvitationTokenRow,
} from '@/application/ports/contracts/invitation-services'
import type { AuditLogRepository } from '@/application/ports/repositories/admin/audit-log-repository'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import type { OAuthConnectionRecord } from '@/application/ports/repositories/auth/oauth-connection-repository'
import type {
  InvitationBanCause,
  UserActAuthor,
} from '@/application/use-cases/auth/record-user-acts'
import type { AdminRoleResolvable } from '@/domain/models/app/auth/roles'

/** What a withdrawal answers: the id it removed, a rail refusal, or a failure. */
type WithdrawalResult =
  | { readonly status: 'ok'; readonly value: string }
  | { readonly status: 'conflict'; readonly message: string }
  | { readonly status: 'internal-error'; readonly message: string }

/** Delete an invitation row that was found, answering the action's result. */
const deleteInvitation = (store: InvitationStore, id: string): Effect.Effect<WithdrawalResult> =>
  invitationCall('revoke the invitation', () => store.deleteInvitationToken(id)).pipe(
    Effect.as<WithdrawalResult>({ status: 'ok', value: id }),
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[admin-invitation] Failed to revoke invitation', cause))
    ),
    // effect-swallow: logged above; a delete that failed answers the action's `internal-error`.
    Effect.orElseSucceed((): WithdrawalResult => ({
      status: 'internal-error',
      message: 'Failed to revoke invitation',
    }))
  )

/**
 * What a withdrawal did, or must not do, to the account an invitation
 * provisioned. `refused`: the last-administrator rail kept it, and nothing
 * was written.
 */
type AccountOutcome = 'erased' | 'banned' | 'kept' | 'gone' | 'refused'

/**
 * How a road treats an account: one that can already be signed in to
 * (`usable`), one with no way in whose erase the rail refused (`unerasable`),
 * and one with no way in whose invitation does not say it created it
 * (`unvouched`, a row written before that was recorded).
 */
interface WithdrawalSteps<R> {
  readonly usable: (userId: string) => Effect.Effect<AccountOutcome, InvitationServiceError, R>
  readonly unerasable: (userId: string) => Effect.Effect<AccountOutcome, InvitationServiceError, R>
  readonly unvouched: (userId: string) => Effect.Effect<AccountOutcome, InvitationServiceError, R>
}

/**
 * Settle the account of an invitation, the account first and the row after,
 * so that a failure or a refusal leaves the invitation (and with it the
 * account's closed roads) in place. One that can already be signed in to is
 * left to the road's own step. One with no way in is erased, with its grants,
 * only when the invitation created it; when it existed before, only the
 * invitation goes; when the row does not say, the road's `unvouched` step
 * bans it ({@link noWayInWithdrawal}).
 */
const settleProvisionedAccount = <R>(
  store: InvitationStore,
  invitation: Readonly<InvitationTokenRow>,
  steps: WithdrawalSteps<R>
): Effect.Effect<AccountOutcome, InvitationServiceError, R> =>
  Effect.gen(function* () {
    const { userId } = invitation
    const account = yield* invitationCall('find the invitee', () => store.findUserById(userId))
    if (!account) return 'gone' as const
    const usable = yield* invitationCall('read the invitee ways in', () =>
      store.hasAnyWayToSignIn(userId)
    )
    if (usable) return yield* steps.usable(userId)
    const withdrawal = noWayInWithdrawal(invitation.provisioned)
    if (withdrawal === 'leave') return 'kept' as const
    if (withdrawal === 'ban') return yield* steps.unvouched(userId)
    const erased = yield* invitationCall('erase the invitee', () =>
      store.eraseProvisionedAccount(userId)
    )
    return erased ? ('erased' as const) : yield* steps.unerasable(userId)
  })

/** The refusal of a withdrawal that would leave no administrator able to sign in. */
const LAST_ADMIN_WITHDRAWAL_MESSAGE = 'This would leave no administrator able to sign in'

/**
 * Take an invitation back: the account it provisioned is settled by the
 * road's steps, then the row goes, which makes the link inert. A refused
 * settlement deletes nothing and answers `conflict`.
 */
const withdrawInvitation = <R>(
  store: InvitationStore,
  invitation: Readonly<InvitationTokenRow>,
  steps: WithdrawalSteps<R>
): Effect.Effect<WithdrawalResult, never, R> =>
  settleProvisionedAccount(store, invitation, steps).pipe(
    Effect.flatMap((outcome): Effect.Effect<WithdrawalResult> =>
      outcome === 'refused'
        ? Effect.succeed({ status: 'conflict', message: LAST_ADMIN_WITHDRAWAL_MESSAGE })
        : deleteInvitation(store, invitation.id)
    ),
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[admin-invitation] Failed to end the invited account', cause))
    ),
    // effect-swallow: logged above; the invitation is kept, so the account stays closed, and the action answers `internal-error`.
    Effect.orElseSucceed((): WithdrawalResult => ({
      status: 'internal-error',
      message: 'Failed to revoke invitation',
    }))
  )

/** What a withdrawal needs from the outside: the account rows, and the audit trail. */
type WithdrawalServices = AuthRepository | AuditLogRepository

/**
 * Who a withdrawal's ban is recorded as made by, and why: the administrator
 * for a revoke, the account the invitation was for on a decline (done holding
 * only the link's token, so there is no session to name).
 */
interface WithdrawalBanAct {
  readonly cause: InvitationBanCause & OAuthEndingCause
  readonly authorFor: (userId: string) => UserActAuthor
}

/**
 * Put a withdrawal's ban that stood on the audit trail, as every other ban
 * that stands is: the ban, then one `ai_client.disconnected` entry per
 * connection it ended, under the same cause and actor. Both already stand, so
 * the trail never holds them back: a write that fails, even by a defect, is
 * logged with its cause and the withdrawal goes on.
 */
const recordWithdrawalBan = (
  userId: string,
  act: WithdrawalBanAct,
  ended: ReadonlyArray<OAuthConnectionRecord>
): Effect.Effect<void, never, WithdrawalServices> => {
  const author = act.authorFor(userId)
  return Effect.all(
    [
      recordBan({ author, userId, expiresAt: null, cause: act.cause }).pipe(trailNeverHoldsBack),
      recordEndedConnections(userId, ended, { cause: act.cause, author }).pipe(trailNeverHoldsBack),
    ],
    { discard: true }
  )
}

/** Absorb a failed trail write after logging it: the act it records already stands. */
const trailNeverHoldsBack = <R>(
  write: Effect.Effect<void, never, R>
): Effect.Effect<void, never, R> =>
  write.pipe(
    // effect-swallow: logged here; the ban or the ending already stands, and a missing entry is the lesser harm than a withdrawal refused because of it.
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        logError('[admin-invitation] the audit entry of a withdrawal could not be written', cause)
      })
    )
  )

/**
 * A ban through the last-administrator rail: a refusal is `onRefused`, and a
 * ban whose write did not apply fails, so the invitation stays and the
 * withdrawal answers a failure rather than a success it did not achieve. A
 * ban that stood is recorded.
 */
const railedBanOrFail =
  (app: AdminRoleResolvable, onRefused: AccountOutcome, act: WithdrawalBanAct) =>
  (userId: string): Effect.Effect<AccountOutcome, InvitationServiceError, WithdrawalServices> =>
    banUnderLastAdminRail(userId, undefined, app).pipe(
      Effect.flatMap((ban) => {
        if (ban._tag === 'Refused') return Effect.succeed(onRefused)
        if (ban._tag === 'Written') {
          return recordWithdrawalBan(userId, act, ban.endedConnections).pipe(
            Effect.as<AccountOutcome>('banned')
          )
        }
        const cause = new Error('the ban did not apply')
        return Effect.fail(new InvitationServiceError({ operation: 'ban the invitee', cause }))
      })
    )

/**
 * A revoke's steps: an account that got in another way is banned and signed
 * out everywhere through the last-administrator rail, and one the rail keeps
 * is `refused`, the revoke writing nothing. The ban is the administrator's.
 */
const revokeSteps = (
  app: AdminRoleResolvable,
  adminId: string
): WithdrawalSteps<WithdrawalServices> => {
  const railedBan = railedBanOrFail(app, 'refused', {
    cause: 'invitation_revoked',
    authorFor: () => ({ kind: 'user', userId: adminId }),
  })
  return { usable: railedBan, unerasable: railedBan, unvouched: railedBan }
}

/** A decline's ban is the account's own act: the link it holds was for it. */
const DECLINE_BAN: WithdrawalBanAct = {
  cause: 'invitation_declined',
  authorFor: (userId) => ({ kind: 'user', userId }),
}

/**
 * A decline's steps: an account that can already be signed in to is never
 * changed (the invitation alone ends); one with no way in whose erase the rail
 * refused is banned, so it stays closed once its invitation is gone; one whose
 * invitation does not say it created it is banned through the rail, and kept
 * as it is when the rail refuses.
 */
const declineSteps = (
  store: InvitationStore,
  app: AdminRoleResolvable
): WithdrawalSteps<WithdrawalServices> => ({
  usable: () => Effect.succeed('kept'),
  unerasable: (userId) =>
    invitationCall('ban the invitee', () => store.banAccount(userId)).pipe(
      Effect.flatMap((ended) => recordWithdrawalBan(userId, DECLINE_BAN, ended)),
      Effect.as('banned')
    ),
  unvouched: railedBanOrFail(app, 'kept', DECLINE_BAN),
})

/** Revoke by the administrator `adminId`: {@link revokeSteps}, then the row. */
export const withdrawByRevoke = (
  store: InvitationStore,
  invitation: Readonly<InvitationTokenRow>,
  app: AdminRoleResolvable,
  adminId: string
): Effect.Effect<WithdrawalResult, never, WithdrawalServices> =>
  withdrawInvitation(store, invitation, revokeSteps(app, adminId)).pipe(
    Effect.withSpan('auth.withdraw-invitation.revoke')
  )

/** Decline: {@link declineSteps}, then the row. */
export const withdrawByDecline = (
  store: InvitationStore,
  invitation: Readonly<InvitationTokenRow>,
  app: AdminRoleResolvable
): Effect.Effect<WithdrawalResult, never, WithdrawalServices> =>
  withdrawInvitation(store, invitation, declineSteps(store, app)).pipe(
    Effect.withSpan('auth.withdraw-invitation.decline')
  )
