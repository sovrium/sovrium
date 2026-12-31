/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Invite people to a customer organisation: its owner sends an invitation,
 * reads those nobody has answered and cancels one.
 *
 * The invitation is written and its message sent by the
 * engine. Neither the id nor any other word of the answer opens an account:
 * the token that does is in the message only. What is answered about an
 * address with an account elsewhere in the app is what is answered about one
 * that has none.
 */

import { Effect } from 'effect'
import { AuthRepository } from '@/application/ports/repositories/auth/auth-repository'
import { OrganizationInvitationRepository } from '@/application/ports/repositories/auth/organization-invitation-repository'
import { OrganizationMemberRepository } from '@/application/ports/repositories/auth/organization-member-repository'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { ServerOrigin } from '@/application/ports/services/server-origin'
import { isBareMailbox } from '@/domain/kernel/sanitize/email-validation'
import { emailDomainAllowed } from '@/domain/models/app/auth/allowed-email-domains-service'
import { resolveInvitationExpiryMs } from '@/domain/models/app/auth/invitation-expiry-service'
import { organizationInvitationPath } from '@/domain/models/app/auth/organization-invitation-link-service'
import { shownInviterName } from '@/domain/models/app/auth/organization-inviter-name-service'
import { hasRoomForOneMore } from '@/domain/models/app/auth/organization-opening-service'
import { unreachableAddressRefusal } from '@/domain/models/app/auth/strategies/oauth/provider-address-service'
import { parsePeoplePerOrganization } from '@/domain/models/process-env/people-per-organization'
import { organizationRoleOf, ownedOrganization } from './active-organization'
import { OrganizationEngineError, type OrganizationChange } from './customer-organizations'
import type {
  OrganizationInvitationEngine,
  OrganizationInvitationMailer,
} from '@/application/ports/contracts/organization-invitation-engine'
import type { App } from '@/domain/models/app'
import type { OrganizationRole } from '@/domain/models/app/auth/organizations-service'

/** Lift one call of the library or the mailer into a typed failure. */
const engineCall = <A>(call: () => Promise<A>) =>
  Effect.tryPromise({ try: call, catch: (cause) => new OrganizationEngineError({ cause }) })

/**
 * Whether the organisation has as many people as the operator allows. Nothing
 * is counted without a limit.
 */
export const isOrganizationFull = Effect.fn('auth.organization-is-full')(function* (
  organizationId: string
) {
  const limit = parsePeoplePerOrganization(yield* ProcessEnv)
  if (limit === undefined) return false
  const people = yield* (yield* OrganizationMemberRepository).count(organizationId)
  return !hasRoomForOneMore(people, limit)
})

/** A number of messages is spent: the one this address may be sent, or the one its inviter may send. */
export interface MailingWait {
  readonly reason: 'address' | 'inviter'
  /** Seconds until one may be sent again. */
  readonly retryAfter: number
}

/** What an owner asks for, and what the route decides about sending mail. */
export interface MemberInvitation {
  readonly email: string
  readonly role: OrganizationRole
  /** Why this address cannot be mailed yet, and for how long; `undefined`: it may be mailed now. */
  readonly waitBeforeMailing: (address: string) => MailingWait | undefined
}

const NOT_AN_ADDRESS = 'Not an email address'

/** Why an address cannot be invited. A domain the app does not accept is told apart. */
type AddressRefusal =
  { readonly kind: 'invalid'; readonly message: string } | { readonly kind: 'domain' }

/** Why an address cannot be invited, or `undefined`. */
const addressRefusal = (app: App, address: string): AddressRefusal | undefined => {
  if (!isBareMailbox(address)) return { kind: 'invalid', message: NOT_AN_ADDRESS }
  const unreachable = unreachableAddressRefusal(address)
  if (unreachable !== undefined) return { kind: 'invalid', message: unreachable }
  return emailDomainAllowed(app.auth, address) ? undefined : { kind: 'domain' }
}

/** When one sent now stops working: as long as an invitation to the app lasts. */
const expiryOf = (app: App) => Effect.sync(() => Date.now() + resolveInvitationExpiryMs(app.auth))

/** What signs the link of an invitation, and what mails it. */
export interface InvitationSender {
  readonly engine: OrganizationInvitationEngine
  readonly send: OrganizationInvitationMailer
}

/** Invite somebody, as an owner: the invitation stands whether or not its message left. */
export const inviteMember = Effect.fn('auth.organization-invitations.invite')(function* (
  app: App,
  { engine, send }: InvitationSender,
  { userId, organizationId }: Omit<OrganizationChange, 'headers'>,
  invitation: MemberInvitation
) {
  const organization = yield* ownedOrganization(userId, organizationId)
  if (organization === undefined) return { kind: 'absent' } as const
  const address = invitation.email.trim().toLowerCase()
  const refusal = addressRefusal(app, address)
  if (refusal !== undefined) return refusal
  if (yield* (yield* OrganizationMemberRepository).holdsAddress(organizationId, address)) {
    return { kind: 'already-member' } as const
  }
  if (yield* isOrganizationFull(organizationId)) return { kind: 'full' } as const
  const wait = invitation.waitBeforeMailing(address)
  if (wait !== undefined) return { kind: 'too-many', ...wait } as const

  const { role } = invitation
  const expiresAt = new Date(yield* expiryOf(app))
  const id = yield* (yield* OrganizationInvitationRepository).invite({
    organizationId,
    email: address,
    role,
    inviterId: userId,
    expiresAt,
  })
  if (id === undefined) return { kind: 'absent' } as const
  const inviter = yield* (yield* AuthRepository).findUserContactById(userId)
  const origin = yield* (yield* ServerOrigin).current
  const mailed = yield* engineCall(() =>
    send({
      email: address,
      organizationName: organization.name,
      shownInviterName: shownInviterName(inviter),
      url: `${origin}${organizationInvitationPath(id, engine.linkToken(id))}`,
    })
  )
  return {
    kind: 'invited',
    invitation: { id, email: address, role, expiresAt: expiresAt.toISOString(), mailed },
  } as const
})

/**
 * Those still waiting, the first to run out first, and how many there are, for
 * an owner; `undefined` for anybody else. Without a `limit`, every one.
 */
export const listOrganizationInvitations = Effect.fn('auth.organization-invitations.list')(
  function* (
    userId: string,
    organizationId: string,
    page: { readonly limit?: number | undefined; readonly offset: number }
  ) {
    if ((yield* ownedOrganization(userId, organizationId)) === undefined) return undefined
    const { invitations, total } = yield* (yield* OrganizationInvitationRepository).listWaiting(
      organizationId,
      new Date(),
      page
    )
    return {
      invitations: invitations.map(({ id, email, role, expiresAt }) => ({
        id,
        email,
        role: organizationRoleOf(role),
        expiresAt: expiresAt.toISOString(),
      })),
      total,
    }
  }
)

/** Cancel one still waiting, as an owner; `false` when there is none of that id in her organisation. */
export const cancelOrganizationInvitation = Effect.fn('auth.organization-invitations.cancel')(
  function* (
    engine: OrganizationInvitationEngine,
    { userId, headers, organizationId }: OrganizationChange,
    invitationId: string
  ) {
    if ((yield* ownedOrganization(userId, organizationId)) === undefined) return false
    const waiting = yield* (yield* OrganizationInvitationRepository).findWaiting(
      invitationId,
      new Date()
    )
    if (waiting === undefined || waiting.organizationId !== organizationId) return false
    yield* engineCall(() => engine.cancel({ headers, invitationId }))
    return true
  }
)
