/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { InvitationIssuer } from '@/application/ports/services/invitation-issuer'
import {
  invitationCall,
  Invitations,
  type InvitationServiceError,
} from '@/application/ports/services/invitations'
import { emailDomainAllowed } from '@/domain/models/app/auth/allowed-email-domains-service'
import { isAdminEquivalent } from '@/domain/models/app/auth/roles'
import {
  buildInvitationLink,
  invitationLinkTarget,
  type InvitationLinkPage,
} from '@/domain/models/app/pages/invitation-link-service'
import { validateInviteInput } from './invitation-input'
import {
  findOrCreateInvitedUser,
  mintInvitationToken,
  type InviteUserFailure,
  type InviteUserSuccess,
} from './invitation-issuance'
import type {
  InvitationMailer,
  InvitationServices,
} from '@/application/ports/contracts/invitation-services'
import type { Auth } from '@/domain/models/app/auth'
import type { AdminRoleResolvable } from '@/domain/models/app/auth/roles'

/**
 * Build the absolute invitation URL for a given token.
 *
 * It opens the app's own invitation page — the first page declaring
 * `invitation`, with the token under the key its `param` names — or the
 * built-in `/accept-invitation` when the app declares none
 * ({@link invitationLinkTarget}). `baseURL` comes from Better Auth's runtime
 * configuration (BASE_URL env or the Hono request URL); we keep the page route
 * on the public host so the customer's browser hits the same server that
 * issued the token.
 */
export const buildAcceptInvitationUrl = (
  baseURL: string,
  token: string,
  pages?: readonly InvitationLinkPage[]
): string => buildInvitationLink(baseURL, token, invitationLinkTarget(pages))

/**
 * The pages an invitation link may open: the app's own first, then the
 * invitation pages of what is mounted on this server (the console's).
 */
const linkPagesOf = (
  app: { readonly pages?: readonly InvitationLinkPage[] | undefined },
  services: InvitationServices
): readonly InvitationLinkPage[] => [...(app.pages ?? []), ...(services.linkPages ?? [])]

/** The invitation mail of an issued invitation: to its invitee, with its link. */
export const invitationMailOf = (
  params: Pick<AdminInvitationInput, 'app' | 'baseURL' | 'inviterName'>,
  services: InvitationServices,
  issued: {
    readonly user: { readonly email: string; readonly name: string }
    readonly token: string
  }
): Parameters<InvitationMailer['invitation']>[0] => ({
  email: issued.user.email,
  name: issued.user.name,
  url: buildAcceptInvitationUrl(params.baseURL, issued.token, linkPagesOf(params.app, services)),
  inviterName: params.inviterName,
})

/** What issuing an admin invitation is handed, besides the {@link Invitations} services. */
export interface AdminInvitationInput {
  readonly authConfig: Auth | undefined
  readonly emailHandlers: InvitationMailer
  readonly baseURL: string
  readonly inviterName: string
  /**
   * The inviting operator's user id, recorded on the invitation so the pending
   * list can answer "who sent this?". Optional so a caller that has no session
   * to attribute (tooling) still issues a valid invitation rather than failing.
   */
  readonly inviterId?: string | undefined
  /**
   * The inviting caller's role. Present only when a session issued the
   * invitation. It answers one question: is this a SCOPED inviter, whose tenant
   * the invitee must inherit, or an admin-equivalent one, who has no tenant to
   * pass on? Absent, no tenant is inherited.
   */
  readonly inviterRole?: string | undefined
  /**
   * Whether a scoped inviter's grants are copied onto the invitee when the
   * invitation is issued (the default). An invite link's invitation turns it
   * off: its creator's grants pass on at acceptance, read then.
   */
  readonly inheritScopeAtIssue?: boolean | undefined
  /**
   * Whether the invitation is mailed here (the default). An invite link's
   * invitation turns it off and mails it itself, with {@link invitationMailOf},
   * once its writes are done.
   */
  readonly sendsMail?: boolean | undefined
  /** How long the link lives, overriding `auth.invitationTokenExpiry` (an automation step's `expiresIn`). */
  readonly expiresInMs?: number | undefined
  /**
   * The app whose role vocabulary the invitation's `role` must belong to, and
   * whose invitation page the emailed link opens.
   */
  readonly app: AdminRoleResolvable & { readonly pages?: readonly InvitationLinkPage[] }
  readonly body: {
    readonly email?: unknown
    readonly name?: unknown
    readonly role?: unknown
    readonly password?: unknown
  }
}

/**
 * The invitation's input as `validateInviteInput` reads it, refused as invalid
 * input when its address is outside `allowedEmailDomains`: such an address could
 * never sign in, so no invitation is made for it.
 */
const validatedInvite = (params: AdminInvitationInput) => {
  const validation = validateInviteInput(params.body, params.app)
  if ('status' in validation || emailDomainAllowed(params.authConfig, params.body.email)) {
    return validation
  }
  return {
    status: 'invalid-input',
    message: "This address's domain is not among the app's allowed email domains.",
  } satisfies InviteUserFailure
}

/**
 * The inviter whose tenant the invitee inherits at issue, if any.
 *
 * A scoped inviter passes their tenant on; an admin-equivalent one has none to
 * pass. Gating on `isAdminEquivalent` keeps an admin-issued invitation from
 * writing anything to `user_access`.
 */
const scopedInviterOf = (params: AdminInvitationInput): string | undefined => {
  const { inheritScopeAtIssue, inviterId, inviterRole, app } = params
  if (inheritScopeAtIssue === false || inviterRole === undefined) return undefined
  return isAdminEquivalent(inviterRole, app) ? undefined : inviterId
}

/** An invitation issued: whether an email left with its link, and the link. */
export interface IssuedInvitation extends InviteUserSuccess {
  readonly mailed: boolean
  readonly link: string
}

/**
 * Issue an admin invitation: create or reuse the user, generate and store a
 * single-use token, and send the invitation email.
 *
 * Answers the placeholder user record, and whether an email left with the link
 * (`mailed`) beside the link itself: the route hands it to an administrator
 * when none did. The link is a credential, so a caller that keeps or logs its
 * answer (an automation run) leaves it out.
 */
export const issueAdminInvitation = Effect.fn('auth.invite-user')(function* (
  params: AdminInvitationInput
): Effect.fn.Return<IssuedInvitation | InviteUserFailure, InvitationServiceError, Invitations> {
  const validation = validatedInvite(params)
  if ('status' in validation) {
    return validation
  }

  const services = yield* Invitations
  const issuing = { store: services.store, engine: services.engine }
  const findOrCreate = yield* findOrCreateInvitedUser(validation).pipe(
    Effect.provideService(InvitationIssuer, issuing)
  )
  if ('status' in findOrCreate) {
    return findOrCreate
  }
  const { user, existed, provisioned } = findOrCreate

  const inviterId = scopedInviterOf(params)
  if (inviterId !== undefined) {
    yield* invitationCall('inherit the inviter scope', () =>
      services.store.inheritScopeAssignments({
        inviterId,
        inviteeId: user.id,
        role: validation.role,
      })
    )
  }

  const token = yield* mintInvitationToken(params, user.id, provisioned).pipe(
    Effect.provideService(InvitationIssuer, issuing)
  )
  if (token === undefined) {
    return {
      status: 'internal-error',
      message: 'Failed to persist invitation token',
    } satisfies InviteUserFailure
  }

  // The email handler swallows its own errors. Awaited so that test fixtures
  // observing mailpit don't race the response.
  const mail = invitationMailOf(params, services, { user, token })
  const mailed =
    params.sendsMail !== false &&
    (yield* invitationCall('send the invitation', () => params.emailHandlers.invitation(mail)))

  return {
    status: 'invited',
    user,
    token,
    existed,
    mailed,
    link: mail.url,
  } satisfies IssuedInvitation
})

/**
 * {@link issueAdminInvitation} for a caller that is still Promise-shaped —
 * the automation step `auth.inviteUser`. The program runs on the `run` the
 * infrastructure built beside the services it is handed, so no use-case
 * starts a fiber itself. A transitional adapter: it goes once that step
 * composes the program into its own.
 */
export const inviteUser = (
  params: AdminInvitationInput & { readonly services: InvitationServices }
): Promise<IssuedInvitation | InviteUserFailure> => {
  const { services, ...input } = params
  return services.run(issueAdminInvitation(input))
}
