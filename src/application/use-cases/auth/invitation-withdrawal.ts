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
import { banUnderLastAdminRail } from '@/application/use-cases/auth/last-admin-rail'
import { noWayInWithdrawal } from '@/domain/models/app/auth/invitee-standing-service'
import { logError } from '@/infrastructure/logging/logger'
import type {
  InvitationStore,
  InvitationTokenRow,
} from '@/application/ports/contracts/invitation-services'
import type { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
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

/**
 * A ban through the last-administrator rail: a refusal is `onRefused`, and a
 * ban whose write did not apply fails, so the invitation stays and the
 * withdrawal answers a failure rather than a success it did not achieve.
 */
const railedBanOrFail =
  (app: AdminRoleResolvable, onRefused: AccountOutcome) =>
  (userId: string): Effect.Effect<AccountOutcome, InvitationServiceError, AuthRepository> =>
    banUnderLastAdminRail(userId, undefined, app).pipe(
      Effect.flatMap((ban) => {
        if (ban._tag === 'Refused') return Effect.succeed(onRefused)
        if (ban._tag === 'Written') return Effect.succeed<AccountOutcome>('banned')
        const cause = new Error('the ban did not apply')
        return Effect.fail(new InvitationServiceError({ operation: 'ban the invitee', cause }))
      })
    )

/**
 * A revoke's steps: an account that got in another way is banned and signed
 * out everywhere through the last-administrator rail, and one the rail keeps
 * is `refused`, the revoke writing nothing.
 */
const revokeSteps = (app: AdminRoleResolvable): WithdrawalSteps<AuthRepository> => {
  const railedBan = railedBanOrFail(app, 'refused')
  return { usable: railedBan, unerasable: railedBan, unvouched: railedBan }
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
): WithdrawalSteps<AuthRepository> => ({
  usable: () => Effect.succeed('kept'),
  unerasable: (userId) =>
    invitationCall('ban the invitee', () => store.banAccount(userId)).pipe(Effect.as('banned')),
  unvouched: railedBanOrFail(app, 'kept'),
})

/** Revoke: {@link revokeSteps}, then the row. */
export const withdrawByRevoke = (
  store: InvitationStore,
  invitation: Readonly<InvitationTokenRow>,
  app: AdminRoleResolvable
): Effect.Effect<WithdrawalResult, never, AuthRepository> =>
  withdrawInvitation(store, invitation, revokeSteps(app)).pipe(
    Effect.withSpan('auth.withdraw-invitation.revoke')
  )

/** Decline: {@link declineSteps}, then the row. */
export const withdrawByDecline = (
  store: InvitationStore,
  invitation: Readonly<InvitationTokenRow>,
  app: AdminRoleResolvable
): Effect.Effect<WithdrawalResult, never, AuthRepository> =>
  withdrawInvitation(store, invitation, declineSteps(store, app)).pipe(
    Effect.withSpan('auth.withdraw-invitation.decline')
  )
