/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Settling an access request: the expiry sweep, and the decision every road
 * (the API, an emailed link) goes through.
 *
 *  - The sweep deletes the requests older than 30 days, a bounded batch at a
 *    time over the `created_at` index: a pending one is recorded as
 *    `access_request.expired`, a closed one leaves without a word. It runs
 *    before anything reads a request, so an expired one is answered as absent
 *    everywhere. It also returns to `pending` a request left `deciding` for
 *    more than ten minutes (the process stopped between the claim and the
 *    close), by compare-and-set, so a decision cut short never loses it.
 *  - A decision CLAIMS the pending row first (a compare-and-set to
 *    `deciding`, or straight to `declined`), and only the call that moved it
 *    goes on: the first decision wins, a later one is `conflict`, read from
 *    the closed row itself for as long as it is kept. An approval for a role
 *    the configuration no longer lists is refused with `conflict`, and the
 *    request deleted.
 *  - An approval then carries out its act: an `invite` sends the invitation
 *    an administrator would send (`issueAdminInvitation`, with every rule on
 *    invitations), unless the address already has an account, in which case
 *    nothing is sent and nothing says so; a `role` request changes the
 *    requester's role through the writer an automation's role change uses,
 *    under the last-admin rail, recorded as `user.role.changed` made by the
 *    approver. When the act is refused (the invitation rules: `refused`, a
 *    400; the last-admin rail: `conflict`, a 409) or fails (`unavailable`, a
 *    503), the claim is RELEASED: the request is pending again, nothing is
 *    recorded as approved, nobody is mailed, and the approver is told why.
 *  - Only an act that stood closes the request (its address and note erased),
 *    records it (`access_request.approved` / `.declined`, the approver as
 *    actor, `{ kind, role }`), and tells the requester "approved" or
 *    "declined", and nothing more.
 */

import { Effect } from 'effect'
import { AccessRequestRepository } from '@/application/ports/repositories/auth/access-request-repository'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { ServerOrigin } from '@/application/ports/services/server-origin'
import { emitAuditEvent } from '@/application/use-cases/admin/audit-log-emit'
import { resolveActor } from '@/application/use-cases/admin/resolve-actor'
import { AUDIT_ACTIONS } from '@/domain/models/api/admin/audit-log/action-catalog'
import {
  ACCESS_REQUEST_DECIDING_LEASE_MS,
  ACCESS_REQUEST_LIFETIME_MS,
  type AccessRequestPolicy,
} from '@/domain/models/app/auth/access-requests-service'
import { roleChangeOf } from '@/domain/models/app/auth/roles/role-write-validation'
import { logError } from '@/infrastructure/logging/logger'
import { emailRequester } from './access-request-mail'
import { issueAdminInvitation } from './admin-invitation'
import { assignRoleUnderLastAdminRail } from './last-admin-rail'
import { recordRoleChange } from './record-user-acts'
import type { InvitationMailer } from '@/application/ports/contracts/invitation-services'
import type { AccessRequestRow } from '@/application/ports/repositories/auth/access-request-repository'
import type { Actor } from '@/domain/models/api/admin/envelope/actor'
import type { App } from '@/domain/models/app'

/** What a request road answers, before the route words it. */
export type AccessRequestAnswer =
  | { readonly status: 'not-found' }
  | { readonly status: 'conflict'; readonly message?: string }
  | { readonly status: 'refused'; readonly message: string }
  | { readonly status: 'unavailable'; readonly message: string }
  | { readonly status: 'too-many' }
  | { readonly status: 'ok' }
  | { readonly status: 'accepted'; readonly id: string }
  | { readonly status: 'listed'; readonly items: readonly Readonly<Record<string, unknown>>[] }
  | {
      readonly status: 'decided'
      readonly decision: 'approved' | 'declined'
      readonly requesterId: string
      readonly kind: AccessRequestRow['kind']
    }

/** The system as the actor of an expiry. */
const SYSTEM: Actor = { id: null, type: 'system', role: 'system' }

/** How many expired requests one sweep deletes at most. */
const SWEEP_BATCH = 100

/** Record an act on a request: who acted, its kind and role; never the address or the note. */
export const recordAccessRequestAct = (
  action: string,
  actor: Actor,
  row: Pick<AccessRequestRow, 'id' | 'kind' | 'role'>
) =>
  emitAuditEvent({
    action,
    actor,
    resourceId: row.id,
    severity: 'info',
    result: 'success',
    transport: 'api',
    metadata: { kind: row.kind, role: row.role },
  }).pipe(Effect.withSpan('auth.record-access-request-act'))

const record = recordAccessRequestAct

/**
 * Delete the requests older than 30 days, a bounded batch over the
 * `created_at` index, recording each expiry, and return to `pending` the
 * requests left `deciding` past their ten-minute lease. A failed sweep is
 * logged and absorbed: the reads that follow judge expiry by date too, and the
 * next sweep releases what this one could not.
 */
export const sweepExpiredAccessRequests = Effect.gen(function* () {
  const repo = yield* AccessRequestRepository
  const now = Date.now()
  yield* repo.releaseStaleDecisions(new Date(now - ACCESS_REQUEST_DECIDING_LEASE_MS), SWEEP_BATCH)
  const expired = yield* repo.listOpenedBefore(
    new Date(now - ACCESS_REQUEST_LIFETIME_MS),
    SWEEP_BATCH
  )
  yield* Effect.forEach(
    expired,
    (row) =>
      Effect.gen(function* () {
        // A closed request leaves at the end of its 30 days without a word.
        const open = row.state === 'pending' || row.state === 'deciding'
        if ((yield* repo.remove(row.id)) && open) {
          yield* record(AUDIT_ACTIONS.ACCESS_REQUEST_EXPIRED, SYSTEM, row)
        }
      }),
    { discard: true }
  )
}).pipe(
  Effect.tapCause((cause) =>
    Effect.sync(() => logError('[auth] the access-request expiry sweep failed', cause))
  ),
  // effect-swallow: logged above; every read of a request still judges its age by date.
  Effect.orElseSucceed(() => undefined),
  Effect.withSpan('auth.sweep-expired-access-requests')
)

/** The approver deciding, as the settlement reads her. */
export interface Approver {
  readonly id: string
  readonly name: string
  readonly role: string | undefined
}

/** What carrying out an approval's act came to. */
type ActOutcome =
  | { readonly status: 'done' }
  | Extract<AccessRequestAnswer, { readonly status: 'refused' | 'conflict' | 'unavailable' }>

const DONE: ActOutcome = { status: 'done' }

/** The approver's answer when the act failed for a reason of the server's own. */
const UNAVAILABLE: ActOutcome = {
  status: 'unavailable',
  message:
    'The approval could not be carried out right now. The request is still pending: try again in a moment.',
}

/** Send the invitation an approved `invite` request asks for, unless the address has an account. */
const inviteFor = (app: App, row: AccessRequestRow, approver: Approver, mailer: InvitationMailer) =>
  Effect.gen(function* () {
    const email = row.email ?? ''
    const known = yield* (yield* AuthRepository).findUserIdsByEmails([email])
    // An address with an account gets nothing, and nothing tells the requester.
    if (known.has(email.toLowerCase())) return DONE
    const invited = yield* issueAdminInvitation({
      authConfig: app.auth,
      emailHandlers: mailer,
      baseURL: yield* (yield* ServerOrigin).current,
      inviterName: approver.name,
      inviterId: approver.id,
      inviterRole: approver.role,
      app,
      body: { email, role: row.role },
    })
    // The invitation rules refused it: the approver is told their reason.
    if (invited.status === 'invalid-input') {
      return { status: 'refused', message: invited.message } satisfies ActOutcome
    }
    // An account made in the meantime: nothing is sent, and nothing says so.
    if (invited.status === 'invited' || invited.status === 'already-onboarded') return DONE
    logError('[auth] an approved access request sent no invitation', invited.status)
    return UNAVAILABLE
  })

/** Change the requester's role as an approved `role` request asks, recorded as the approver's change. */
const roleFor = (app: App, row: AccessRequestRow, approver: Approver) =>
  Effect.gen(function* () {
    const written = yield* assignRoleUnderLastAdminRail(row.requesterId, row.role, app)
    if (written._tag === 'Refused') {
      return { status: 'conflict', message: written.message } satisfies ActOutcome
    }
    if (written._tag !== 'Written') {
      logError('[auth] an approved access request changed no role', written._tag)
      return UNAVAILABLE
    }
    const change = roleChangeOf(written.previous, row.role)
    if (change !== undefined) {
      yield* recordRoleChange({
        author: { kind: 'user', userId: approver.id },
        userId: row.requesterId,
        ...change,
      })
    }
    return DONE
  })

/**
 * Carry out an approval's act; any failure, logged with its cause, comes back
 * as `unavailable`, so the caller can release the claim.
 */
const carryOut = (app: App, row: AccessRequestRow, approver: Approver, mailer: InvitationMailer) =>
  Effect.gen(function* () {
    return row.kind === 'invite'
      ? yield* inviteFor(app, row, approver, mailer)
      : yield* roleFor(app, row, approver)
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[auth] an approved access request could not act', cause))
    ),
    // effect-swallow: logged above; a failed act releases the claim, so the request stays pending.
    Effect.catchCause(() => Effect.succeed(UNAVAILABLE))
  )

/** The actor a person who acted is recorded as. */
export const personActor = (userId: string): Effect.Effect<Actor, never, AuthRepository> =>
  resolveActor(userId).pipe(
    // effect-swallow: an actor that cannot be read is still recorded, by id, at the lowest human tier.
    Effect.orElseSucceed((): Actor => ({ id: userId, type: 'user', role: 'operator' })),
    Effect.withSpan('auth.access-request-actor')
  )

/**
 * An approval for a role the configuration no longer lists: claimed, then
 * deleted, recorded as an expiry, and answered `conflict`.
 */
const dropUnlisted = (row: AccessRequestRow) =>
  Effect.gen(function* () {
    const repo = yield* AccessRequestRepository
    const claimed = yield* repo.transition(row.id, 'pending', 'deciding')
    if (claimed && (yield* repo.remove(row.id))) {
      yield* record(AUDIT_ACTIONS.ACCESS_REQUEST_EXPIRED, SYSTEM, row)
    }
    return { status: 'conflict' } as const satisfies AccessRequestAnswer
  })

/**
 * Carry out a claimed approval's act, then close the request as approved; a
 * refused or failed act releases the claim (the request is pending again) and
 * comes back as the approver's answer, nothing recorded or mailed.
 */
const approveClaimed = (input: {
  readonly app: App
  readonly row: AccessRequestRow
  readonly approver: Approver
  readonly mailer: InvitationMailer
}) =>
  Effect.gen(function* () {
    const repo = yield* AccessRequestRepository
    const acted = yield* carryOut(input.app, input.row, input.approver, input.mailer)
    const closed = yield* repo.transition(
      input.row.id,
      'deciding',
      acted.status === 'done' ? 'approved' : 'pending'
    )
    // An act that outlived its lease found the request returned to pending:
    // a done act still closes it, unless another decision claimed it since.
    if (!closed && acted.status === 'done') {
      yield* repo.transition(input.row.id, 'pending', 'approved')
    }
    return acted
  })

/**
 * Decide `row` as `approver` (see the module header). The caller has judged
 * that `approver` may decide it.
 */
export const settleAccessRequest = Effect.fn('auth.settle-access-request')(function* (input: {
  readonly app: App
  readonly policy: AccessRequestPolicy
  readonly row: AccessRequestRow
  readonly decision: 'approve' | 'decline'
  readonly approver: Approver
  readonly mailer: InvitationMailer
}) {
  const { app, policy, row, decision, approver } = input
  if (decision === 'approve' && !policy.roles.includes(row.role)) return yield* dropUnlisted(row)
  const repo = yield* AccessRequestRepository
  const claimed = yield* repo.transition(
    row.id,
    'pending',
    decision === 'approve' ? 'deciding' : 'declined'
  )
  if (!claimed) return { status: 'conflict' } as const satisfies AccessRequestAnswer
  if (decision === 'approve') {
    const acted = yield* approveClaimed(input)
    if (acted.status !== 'done') return acted
  }
  const outcome = decision === 'approve' ? 'approved' : 'declined'
  yield* record(
    outcome === 'approved'
      ? AUDIT_ACTIONS.ACCESS_REQUEST_APPROVED
      : AUDIT_ACTIONS.ACCESS_REQUEST_DECLINED,
    yield* personActor(approver.id),
    row
  )
  const requesterEmail = yield* (yield* AuthRepository).findUserEmailById(row.requesterId)
  yield* emailRequester(app, requesterEmail, outcome)
  return {
    status: 'decided',
    decision: outcome,
    requesterId: row.requesterId,
    kind: row.kind,
  } as const satisfies AccessRequestAnswer
})
