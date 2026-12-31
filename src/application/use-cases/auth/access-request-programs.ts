/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Access requests (`auth.accessRequests`) through the API: making one,
 * listing, withdrawing, deciding.
 *
 * WHO acts is judged here, on the caller the route resolved:
 *
 *  - Making and withdrawing need a requester's own SESSION; deciding needs an
 *    approver's own session. An API key may only list; a person an
 *    administrator acts as (an impersonation) may neither make, withdraw nor
 *    decide. Every refusal of who is calling answers as a request that does
 *    not exist (`not-found`, a 404), the same as an id that was never made.
 *  - Where the app requires a passkey of its administrators, an approver sees
 *    and decides other people's requests from a session opened with one
 *    (`administersAccessRequests`).
 *  - An approver never asks, so she never decides her own request.
 *
 * WHAT a request may ask for is `access-requests-service.ts`'s. An invitation
 * request answers the same `202` whatever the address (with an account,
 * without, banned, already invited): nothing read here depends on whether the
 * address has an account. A second identical request answers the pending id.
 *
 * Deciding goes through {@link settleAccessRequest}, shared with the emailed
 * links: the row is CLAIMED first, so the first decision wins and a later one
 * answers `conflict`; then the approval acts through the engine's own writers
 * (the invitation an administrator would send, the role change an
 * administrator would make, each with its own audit entry), and a refused or
 * failed act leaves the request pending.
 */

import { Effect } from 'effect'
import { AccessRequestRepository } from '@/application/ports/repositories/auth/access-request-repository'
import { HourlySendCounts } from '@/application/ports/services/hourly-send-counts'
import { reserveHourlySends } from '@/application/use-cases/automations/hourly-send-ceiling'
import { AUDIT_ACTIONS } from '@/domain/models/api/admin/audit-log/action-catalog'
import {
  ACCESS_REQUEST_LIFETIME_MS,
  ACCESS_REQUESTS_PER_ADDRESS_PER_HOUR,
  ACCESS_REQUESTS_PER_HOUR,
  accessRequestPolicyOf,
  addressBoundKey,
  administersAccessRequests,
  isAccessRequestRequester,
  MAX_PENDING_ACCESS_REQUESTS,
  readAccessRequest,
  type AccessRequestPolicy,
} from '@/domain/models/app/auth/access-requests-service'
import { emailApprovers } from './access-request-mail'
import {
  personActor,
  recordAccessRequestAct,
  sweepExpiredAccessRequests,
  type AccessRequestAnswer,
} from './access-request-settle'
import type { AccessRequestRow } from '@/application/ports/repositories/auth/access-request-repository'
import type { App } from '@/domain/models/app'

/** Who calls, as the route resolved it. */
export interface AccessRequestCaller {
  readonly id: string
  readonly name: string
  readonly role: string | undefined
  /** How her session was opened (`passkey`, or nothing); an API key says nothing. */
  readonly signInMethod: string | null | undefined
  /** `session` for a person's own session; `api-key` for an API key, which may only list. */
  readonly credential: 'session' | 'api-key'
  /** An administrator acting as this person: she may neither make, withdraw nor decide. */
  readonly impersonated: boolean
}

const NOT_FOUND = { status: 'not-found' } as const satisfies AccessRequestAnswer

/** Whether the caller acts as herself, in her own session. */
const actsAsHerself = (caller: AccessRequestCaller): boolean =>
  caller.credential === 'session' && !caller.impersonated

/** The pending request of `requesterId` asking exactly what `draft` asks, if any. */
const samePending = (
  pending: readonly AccessRequestRow[],
  draft: { readonly kind: string; readonly role: string; readonly email?: string }
): AccessRequestRow | undefined =>
  pending.find(
    (row) =>
      row.kind === draft.kind && row.role === draft.role && (row.email ?? undefined) === draft.email
  )

/**
 * Whether the hourly bounds leave room for one more request: the requester's
 * own, and her requests naming this address (keyed by requester and address,
 * so each member's requests for one address are bounded on their own).
 */
const withinHourlyBounds = (requesterId: string, email: string | undefined) =>
  Effect.gen(function* () {
    const { accessRequests } = yield* HourlySendCounts
    const nowMs = Date.now()
    const own = yield* reserveHourlySends(accessRequests, {
      automation: `requester:${requesterId}`,
      wanted: 1,
      ceiling: ACCESS_REQUESTS_PER_HOUR,
      nowMs,
      whole: true,
    })
    if (own === 0) return false
    if (email === undefined) return true
    const target = yield* reserveHourlySends(accessRequests, {
      automation: addressBoundKey(requesterId, email),
      wanted: 1,
      ceiling: ACCESS_REQUESTS_PER_ADDRESS_PER_HOUR,
      nowMs,
      whole: true,
    })
    return target > 0
  })

/** The policy, and the caller allowed to make a request under it, or `undefined`. */
const requesterPolicy = (app: App, caller: AccessRequestCaller) => {
  const policy = accessRequestPolicyOf(app)
  return policy !== undefined &&
    actsAsHerself(caller) &&
    isAccessRequestRequester(policy, caller.role, app)
    ? policy
    : undefined
}

/** Store the request, record it, and mail the approvers. */
const fileRequest = (
  app: App,
  policy: AccessRequestPolicy,
  caller: AccessRequestCaller,
  row: AccessRequestRow
) =>
  Effect.gen(function* () {
    yield* (yield* AccessRequestRepository).insert(row)
    yield* recordAccessRequestAct(
      AUDIT_ACTIONS.ACCESS_REQUEST_CREATED,
      yield* personActor(caller.id),
      row
    )
    yield* emailApprovers(app, policy, { request: row, requesterName: caller.name })
  })

/** `POST /api/auth/access-requests` (see the module header). */
export const makeAccessRequest = Effect.fn('auth.make-access-request')(function* (input: {
  readonly app: App
  readonly caller: AccessRequestCaller
  readonly body: Readonly<Record<string, unknown>>
}) {
  const { app, caller } = input
  const policy = requesterPolicy(app, caller)
  if (policy === undefined) return NOT_FOUND
  const reading = readAccessRequest(input.body, policy, { app, callerRole: caller.role })
  if (!reading.ok) return { status: 'refused', message: reading.message } as const
  const { draft } = reading
  const repo = yield* AccessRequestRepository
  const since = new Date(Date.now() - ACCESS_REQUEST_LIFETIME_MS)
  const pending = yield* repo.listSince({
    since,
    requesterId: caller.id,
    limit: MAX_PENDING_ACCESS_REQUESTS + 1,
  })
  const same = samePending(pending, draft)
  if (same !== undefined) return { status: 'accepted', id: same.id } as const
  if (pending.length >= MAX_PENDING_ACCESS_REQUESTS) return { status: 'too-many' } as const
  if (!(yield* withinHourlyBounds(caller.id, draft.email))) return { status: 'too-many' } as const
  const row: AccessRequestRow = {
    id: crypto.randomUUID(),
    requesterId: caller.id,
    kind: draft.kind,
    role: draft.role,
    email: draft.email ?? null,
    note: draft.note ?? null,
    createdAt: new Date(),
    state: 'pending',
  }
  yield* fileRequest(app, policy, caller, row)
  return { status: 'accepted', id: row.id } as const
})

/** A pending request as the list shows it. */
const listedOf = (row: AccessRequestRow) => ({
  id: row.id,
  kind: row.kind,
  role: row.role,
  ...(row.email === null ? {} : { email: row.email }),
  ...(row.note === null ? {} : { note: row.note }),
  requesterId: row.requesterId,
  createdAt: row.createdAt.toISOString(),
  expiresAt: new Date(row.createdAt.getTime() + ACCESS_REQUEST_LIFETIME_MS).toISOString(),
})

/**
 * `GET /api/auth/access-requests`: every pending request for an approver
 * (`administersAccessRequests`), her own for anyone else. An API key lists as
 * its owner.
 */
export const listAccessRequests = Effect.fn('auth.access-requests-listed')(function* (input: {
  readonly app: App
  readonly caller: AccessRequestCaller
}) {
  const policy = accessRequestPolicyOf(input.app)
  if (policy === undefined) return NOT_FOUND
  yield* sweepExpiredAccessRequests
  const approver =
    !input.caller.impersonated && administersAccessRequests(policy, input.caller, input.app)
  const rows = yield* (yield* AccessRequestRepository).listSince({
    since: new Date(Date.now() - ACCESS_REQUEST_LIFETIME_MS),
    ...(approver ? {} : { requesterId: input.caller.id }),
    limit: 500,
  })
  return { status: 'listed', items: rows.map(listedOf) } as const
})

/** `DELETE /api/auth/access-requests/:id`: a requester withdraws her own pending request. */
export const withdrawAccessRequest = Effect.fn('auth.withdraw-access-request')(function* (input: {
  readonly app: App
  readonly caller: AccessRequestCaller
  readonly id: string
}) {
  if (accessRequestPolicyOf(input.app) === undefined || !actsAsHerself(input.caller)) {
    return NOT_FOUND
  }
  yield* sweepExpiredAccessRequests
  const repo = yield* AccessRequestRepository
  const row = yield* repo.findById(input.id)
  if (row === undefined || row.requesterId !== input.caller.id) return NOT_FOUND
  // Closed at once (its address and note erased); a request not pending is not hers to withdraw.
  if (!(yield* repo.transition(row.id, 'pending', 'withdrawn'))) return NOT_FOUND
  yield* recordAccessRequestAct(
    AUDIT_ACTIONS.ACCESS_REQUEST_WITHDRAWN,
    yield* personActor(input.caller.id),
    row
  )
  return { status: 'ok' } as const
})
