/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Deciding an access request: through the API, as an approver in her own
 * session, and from the link her email carried.
 *
 * A LINK is its recipient's whole proof; no session is read, so it answers
 * the same whatever session the browser beside it holds. At the moment of the
 * answer its recipient must still be an active account holding an approver
 * role, not held for compulsory two-factor enrolment, allowed by her role's
 * network rules on the `api` surface from the client address, and inside
 * `allowedEmailDomains`. Every refusal is a request that does not exist
 * (`not-found`), judged BEFORE the request's state, so a held approver learns
 * nothing. A request already decided or withdrawn is `conflict`; an expired
 * one is absent. Opening a link only PREVIEWS it; only the confirmation's
 * `POST` decides.
 */

import { Effect } from 'effect'
import { AccessRequestRepository } from '@/application/ports/repositories/auth/access-request-repository'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { EmailLinkTokens } from '@/application/ports/services/email-link-tokens'
import { findUserEmailById } from '@/application/use-cases/auth/find-user-email'
import {
  accessRequestExpired,
  accessRequestPolicyOf,
  administersAccessRequests,
  decidesOwnRequest,
  isAccessRequestApprover,
  type AccessRequestPolicy,
} from '@/domain/models/app/auth/access-requests-service'
import {
  emailDomainAllowed,
  restrictsEmailDomains,
} from '@/domain/models/app/auth/allowed-email-domains-service'
import { networkAllows, networkRulesOf } from '@/domain/models/app/auth/network-access-service'
import { mustEnrol } from '@/domain/models/app/auth/two-factor-requirement-service'
import {
  settleAccessRequest,
  sweepExpiredAccessRequests,
  type AccessRequestAnswer,
} from './access-request-settle'
import type { AccessRequestCaller } from './access-request-programs'
import type { InvitationMailer } from '@/application/ports/contracts/invitation-services'
import type { AccessRequestRow } from '@/application/ports/repositories/auth/access-request-repository'
import type { App } from '@/domain/models/app'

const NOT_FOUND = { status: 'not-found' } as const

/**
 * A pending request by id after the expiry sweep, or why there is none:
 * `conflict` while the request itself says it was decided or withdrawn (until
 * its 30 days are over, whatever the audit log still holds), `not-found`
 * otherwise.
 */
const pendingRequest = (id: string) =>
  Effect.gen(function* () {
    yield* sweepExpiredAccessRequests
    const row = yield* (yield* AccessRequestRepository).findById(id)
    if (row === undefined || accessRequestExpired(row.createdAt, Date.now())) return NOT_FOUND
    return row.state === 'pending' ? row : ({ status: 'conflict' } as const)
  })

/** `POST /api/auth/access-requests/:id/approve|decline` (see the module header). */
export const decideAccessRequest = Effect.fn('auth.decide-access-request')(function* (input: {
  readonly app: App
  readonly caller: AccessRequestCaller
  readonly id: string
  readonly decision: 'approve' | 'decline'
  readonly mailer: InvitationMailer
}) {
  const { app, caller } = input
  const policy = accessRequestPolicyOf(app)
  const mayDecide =
    policy !== undefined &&
    caller.credential === 'session' &&
    !caller.impersonated &&
    administersAccessRequests(policy, caller, app)
  if (!mayDecide) return NOT_FOUND
  const found = yield* pendingRequest(input.id)
  if ('status' in found) return found
  if (decidesOwnRequest(found, caller.id)) return NOT_FOUND
  return yield* settleAccessRequest({
    app,
    policy,
    row: found,
    decision: input.decision,
    approver: { id: caller.id, name: caller.name, role: caller.role },
    mailer: input.mailer,
  })
})

/** What a decision link answers. */
export type AccessRequestLinkAnswer =
  | { readonly kind: 'not-found' }
  | { readonly kind: 'decided' }
  | {
      readonly kind: 'not-carried-out'
      readonly message: string
      readonly status: 400 | 409 | 503
    }
  | { readonly kind: 'confirm'; readonly message: string; readonly decision: 'approve' | 'decline' }
  | { readonly kind: 'done'; readonly decision: 'approved' | 'declined' }

/**
 * Whether the recipient may still decide, judged on her account as stored now
 * and on `address`, the client address of the link's request.
 */
const recipientMayDecide = (
  app: App,
  policy: AccessRequestPolicy,
  recipient: string,
  address: string
) =>
  Effect.gen(function* () {
    const auth = yield* AuthRepository
    if (!(yield* auth.isActiveUser(recipient))) return undefined
    const standing = yield* auth.findUserRole(recipient)
    if (standing === undefined || !standsAsApprover(app, policy, standing, address))
      return undefined
    if (!(yield* recipientDomainAllowed(app, recipient))) return undefined
    const contact = yield* auth.findUserContactById(recipient)
    return { id: recipient, name: contact?.name ?? '', role: standing.role ?? undefined }
  })

/**
 * Whether the account still holds an approver role, is not held for
 * compulsory two-factor enrolment, and is allowed from `address` on the
 * `api` surface by her role's network rules.
 */
const standsAsApprover = (
  app: App,
  policy: AccessRequestPolicy,
  standing: { readonly role: string | null; readonly twoFactorEnabled: boolean | null },
  address: string
): boolean =>
  isAccessRequestApprover(policy, standing.role ?? undefined, app) &&
  !mustEnrol(app.auth, standing) &&
  networkAllows(networkRulesOf(app.auth), standing.role, 'api', address)

/** Whether the recipient's address is inside `allowedEmailDomains` (always, without a list). */
const recipientDomainAllowed = (app: App, recipient: string) =>
  restrictsEmailDomains(app.auth)
    ? Effect.map(findUserEmailById(recipient), (email) => emailDomainAllowed(app.auth, email))
    : Effect.succeed(true)

/** The request a link names, and the approver it may still be decided by. */
const checkLink = (token: string, app: App, address: string) =>
  Effect.gen(function* () {
    const policy = accessRequestPolicyOf(app)
    const claims = (yield* EmailLinkTokens).openAccessRequestDecision(token)
    if (policy === undefined || claims === undefined) return undefined
    const approver = yield* recipientMayDecide(app, policy, claims.recipient, address)
    if (approver === undefined || claims.expiresAt < Date.now()) return undefined
    const found = yield* pendingRequest(claims.request)
    // The requester herself never decides her own request, by a link as by the API.
    if (!('status' in found) && decidesOwnRequest(found, approver.id)) return undefined
    return { policy, claims, approver, found }
  })

/** The request in one sentence, for the confirmation page. */
const sentenceOf = (row: AccessRequestRow, requesterName: string): string =>
  row.kind === 'invite'
    ? `${requesterName} asks that ${row.email ?? ''} be invited as ${row.role}.`
    : `${requesterName} asks to be given the role ${row.role}.`

/** What opening a link shows: the request to confirm, that it was decided, or nothing. */
export const previewAccessRequestByLink = Effect.fn('auth.preview-access-request-by-link')(
  function* (token: string, app: App, address: string) {
    const checked = yield* checkLink(token, app, address)
    if (checked === undefined) return { kind: 'not-found' } as const
    const { found, claims } = checked
    if ('status' in found) {
      return found.status === 'conflict'
        ? ({ kind: 'decided' } as const)
        : ({ kind: 'not-found' } as const)
    }
    const requester = yield* (yield* AuthRepository).findUserContactById(found.requesterId)
    return {
      kind: 'confirm',
      message: sentenceOf(found, requester?.name ?? 'Someone'),
      decision: claims.decision,
    } as const
  }
)

/** Decide the request a link names, as its recipient (see the module header). */
export const decideAccessRequestByLink = Effect.fn('auth.decide-access-request-by-link')(function* (
  token: string,
  app: App,
  address: string,
  mailer: InvitationMailer
) {
  const checked = yield* checkLink(token, app, address)
  if (checked === undefined) return { answer: { kind: 'not-found' } as const }
  const { found, claims, approver, policy } = checked
  if ('status' in found) {
    return {
      answer:
        found.status === 'conflict'
          ? ({ kind: 'decided' } as const)
          : ({ kind: 'not-found' } as const),
    }
  }
  const settled = yield* settleAccessRequest({
    app,
    policy,
    row: found,
    decision: claims.decision,
    approver,
    mailer,
  })
  if (settled.status === 'decided') {
    return { answer: { kind: 'done', decision: settled.decision } as const, settled }
  }
  const notCarriedOut = notCarriedOutOf(settled)
  return { answer: notCarriedOut ?? ({ kind: 'decided' } as const) }
})

/** The link's answer for an approval whose act was refused or failed; `undefined` otherwise. */
const notCarriedOutOf = (settled: AccessRequestAnswer): AccessRequestLinkAnswer | undefined => {
  if (settled.status === 'refused') {
    return { kind: 'not-carried-out', message: settled.message, status: 400 }
  }
  if (settled.status === 'unavailable') {
    return { kind: 'not-carried-out', message: settled.message, status: 503 }
  }
  if (settled.status === 'conflict' && settled.message !== undefined) {
    return { kind: 'not-carried-out', message: settled.message, status: 409 }
  }
  return undefined
}
