/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Invite links (`auth.inviteLinks`) through the API: creating, listing and
 * revoking.
 *
 * WHO acts is judged here, on the caller the route resolved:
 *
 *  - Creating and revoking need a person's own SESSION; an API key may only
 *    list, as its owner; a person an administrator acts as may neither create
 *    nor revoke. Every refusal of who is calling answers as a route that does
 *    not exist (`not-found`, a 404).
 *  - A creator holds a creator role; she lists and revokes her own links. An
 *    administrator lists and revokes every live link. Where the app names no
 *    creators, making one is an administrator's act and is asked as one
 *    (`administers`).
 *
 * WHAT a link may be is `invite-links-service.ts`'s. The link's address is
 * built on the server's configured origin (`ServerOrigin`), never on the
 * request, and carries a secret the store mints and keeps only as a keyed
 * hash: the creation answer is the one place the address appears.
 */

import { Effect } from 'effect'
import { InviteLinkRepository } from '@/application/ports/repositories/auth/invite-link-repository'
import { ServerOrigin } from '@/application/ports/services/server-origin'
import { emitAuditEvent } from '@/application/use-cases/admin/audit-log-emit'
import { AUDIT_ACTIONS } from '@/domain/models/api/admin/audit-log/action-catalog'
import {
  INVITE_LINK_PATH_PREFIX,
  INVITE_LINK_RETENTION_MS,
  inviteLinkPolicyOf,
  isInviteLinkCreator,
  MAX_LIVE_INVITE_LINKS_PER_CREATOR,
  readInviteLinkDraft,
} from '@/domain/models/app/auth/invite-links-service'
import { adminPlaneAdmits } from '@/domain/models/app/auth/passkeys-service'
import { canEditOperations } from '@/domain/models/app/auth/roles'
import { roleSegments } from '@/domain/models/app/auth/roles/role-write-validation'
import { logError } from '@/infrastructure/logging/logger'
import { personActor } from './access-request-settle'
import type { InviteLinkRow } from '@/application/ports/repositories/auth/invite-link-repository'
import type { App } from '@/domain/models/app'
import type { InviteLinkPolicy } from '@/domain/models/app/auth/invite-links-service'

/** Who calls, as the route resolved it. */
export interface InviteLinkCaller {
  readonly id: string
  readonly role: string | undefined
  /** How her session was opened (`passkey`, or nothing); an API key says nothing. */
  readonly signInMethod: string | null | undefined
  /** `session` for a person's own session; `api-key` for an API key, which may only list. */
  readonly credential: 'session' | 'api-key'
  /** An administrator acting as this person: she may neither create nor revoke. */
  readonly impersonated: boolean
}

/** What a link road answers, before the route words it. */
export type InviteLinkAnswer =
  | { readonly status: 'not-found' }
  | { readonly status: 'refused'; readonly message: string }
  | { readonly status: 'too-many' }
  | { readonly status: 'created'; readonly link: InviteLinkRow; readonly url: string }
  | { readonly status: 'listed'; readonly items: readonly InviteLinkRow[] }
  | { readonly status: 'revoked' }

const NOT_FOUND = { status: 'not-found' } as const satisfies InviteLinkAnswer

/** How many expired or revoked links one sweep deletes at most. */
const SWEEP_BATCH = 100

/** Whether the caller acts as herself, in her own session. */
const actsAsHerself = (caller: InviteLinkCaller): boolean =>
  caller.credential === 'session' && !caller.impersonated

/**
 * Whether the caller administers the app here (she sees and revokes every
 * link): her role, on a session opened with a passkey where the app requires
 * one of its administrators. Without it she keeps the links she made.
 */
const administers = (app: App, caller: InviteLinkCaller): boolean =>
  adminPlaneAdmits(
    roleSegments(caller.role).some((segment) => canEditOperations(segment, app)),
    app,
    caller.signInMethod
  )

/**
 * Whether the caller may make a link: her role is one of the creators, and,
 * where the app names none (`creators` absent), she administers the app here.
 * Naming her role is the app's own grant, which asks nothing more.
 */
const mayMakeLink = (app: App, policy: InviteLinkPolicy, caller: InviteLinkCaller): boolean =>
  isInviteLinkCreator(policy, caller.role) &&
  (app.auth?.inviteLinks?.creators !== undefined || administers(app, caller))

/**
 * Delete the links expired or revoked 30 days ago, a bounded batch. A failed
 * sweep is logged and absorbed: an ended link is answered as absent by date.
 */
const sweepEndedLinks = Effect.gen(function* () {
  const repo = yield* InviteLinkRepository
  yield* repo.deleteEndedBefore(new Date(Date.now() - INVITE_LINK_RETENTION_MS), SWEEP_BATCH)
}).pipe(
  Effect.tapCause((cause) =>
    Effect.sync(() => logError('[auth] the invite-link retention sweep failed', cause))
  ),
  // effect-swallow: logged above; every read of a link judges its state by date.
  Effect.orElseSucceed(() => undefined),
  Effect.withSpan('auth.sweep-ended-invite-links')
)

/** Record an act on a link: who acted, its role, its uses and expiry; never its address. */
const recordLinkAct = Effect.fn('auth.record-invite-link-act')(function* (
  action: string,
  actorId: string,
  link: InviteLinkRow
) {
  yield* emitAuditEvent({
    action,
    actor: yield* personActor(actorId),
    resourceId: link.id,
    severity: 'info',
    result: 'success',
    transport: 'api',
    metadata: {
      role: link.role,
      maxUses: link.maxUses,
      expiresAt: link.expiresAt.toISOString(),
    },
  })
})

/** `POST /api/auth/invite-links` (see the module header). */
export const createInviteLink = Effect.fn('auth.create-invite-link')(function* (input: {
  readonly app: App
  readonly caller: InviteLinkCaller
  readonly body: Readonly<Record<string, unknown>>
}) {
  const { app, caller } = input
  const policy = inviteLinkPolicyOf(app)
  if (policy === undefined || !actsAsHerself(caller) || !mayMakeLink(app, policy, caller)) {
    return NOT_FOUND
  }
  const reading = readInviteLinkDraft(input.body, policy, { app, creatorRole: caller.role })
  if (!reading.ok) return { status: 'refused', message: reading.message } as const
  yield* sweepEndedLinks
  const repo = yield* InviteLinkRepository
  const now = new Date()
  const held = yield* repo.listLive({
    now,
    creatorId: caller.id,
    limit: MAX_LIVE_INVITE_LINKS_PER_CREATOR,
  })
  if (held.length >= MAX_LIVE_INVITE_LINKS_PER_CREATOR) return { status: 'too-many' } as const
  const link: InviteLinkRow = {
    id: crypto.randomUUID(),
    creatorId: caller.id,
    role: reading.draft.role,
    maxUses: reading.draft.maxUses ?? null,
    uses: 0,
    allowedEmailDomains: reading.draft.allowedEmailDomains,
    createdAt: now,
    expiresAt: new Date(now.getTime() + reading.draft.expiresInMs),
    revokedAt: null,
  }
  const { secret } = yield* repo.create({
    id: link.id,
    creatorId: link.creatorId,
    role: link.role,
    maxUses: link.maxUses,
    allowedEmailDomains: link.allowedEmailDomains,
    createdAt: link.createdAt,
    expiresAt: link.expiresAt,
  })
  yield* recordLinkAct(AUDIT_ACTIONS.USER_INVITE_LINK_CREATED, caller.id, link)
  const origin = yield* (yield* ServerOrigin).current
  return { status: 'created', link, url: `${origin}${INVITE_LINK_PATH_PREFIX}/${secret}` } as const
})

/**
 * `GET /api/auth/invite-links`: every live link for an administrator, her
 * own for a creator; an API key lists as its owner. Never an address.
 */
export const listInviteLinks = Effect.fn('auth.invite-links-listed')(function* (input: {
  readonly app: App
  readonly caller: InviteLinkCaller
}) {
  const policy = inviteLinkPolicyOf(input.app)
  if (policy === undefined || input.caller.impersonated) return NOT_FOUND
  const everyLink = administers(input.app, input.caller)
  if (!everyLink && !isInviteLinkCreator(policy, input.caller.role)) return NOT_FOUND
  yield* sweepEndedLinks
  const items = yield* (yield* InviteLinkRepository).listLive({
    now: new Date(),
    ...(everyLink ? {} : { creatorId: input.caller.id }),
    limit: 500,
  })
  return { status: 'listed', items } as const
})

/** `DELETE /api/auth/invite-links/:id`: its creator, or an administrator, revokes a link. */
export const revokeInviteLink = Effect.fn('auth.revoke-invite-link')(function* (input: {
  readonly app: App
  readonly caller: InviteLinkCaller
  readonly id: string
}) {
  const { app, caller } = input
  if (inviteLinkPolicyOf(app) === undefined || !actsAsHerself(caller)) return NOT_FOUND
  const repo = yield* InviteLinkRepository
  const link = yield* repo.findById(input.id)
  if (link === undefined || (link.creatorId !== caller.id && !administers(app, caller))) {
    return NOT_FOUND
  }
  if (!(yield* repo.revoke(link.id, new Date()))) return NOT_FOUND
  yield* recordLinkAct(AUDIT_ACTIONS.USER_INVITE_LINK_REVOKED, caller.id, link)
  return { status: 'revoked' } as const
})
