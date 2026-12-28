/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, type Effect } from 'effect'
import type { OrganizationRole } from '@/domain/models/app/auth/organizations-service'

/** Database error for the statements about invitations to a customer organisation. */
export class OrganizationInvitationDatabaseError extends Data.TaggedError(
  'OrganizationInvitationDatabaseError'
)<{
  readonly cause: unknown
}> {}

/** An invitation nobody has answered, with the organisation it opens. */
export interface OrganizationInvitationRecord {
  readonly id: string
  readonly organizationId: string
  readonly organizationName: string
  readonly email: string
  /** The role as stored; the use-case reads it against the two roles there are. */
  readonly role: string
  readonly expiresAt: Date
}

/** One of them read by itself, with the account that sent it. */
export interface OpenedOrganizationInvitation extends OrganizationInvitationRecord {
  /** The address says whether the name repeats it; no reader is ever shown it. */
  readonly inviter: { readonly name: string; readonly email: string }
}

/** The invitations of one organisation nobody has answered, counted. */
export interface WaitingInvitations {
  readonly count: number
  /** When the oldest was sent; `undefined` when none waits. */
  readonly oldest: Date | undefined
}

/** An invitation to write. */
export interface NewOrganizationInvitation {
  readonly organizationId: string
  /** In lower case. */
  readonly email: string
  readonly role: OrganizationRole
  /** The owner who invites. */
  readonly inviterId: string
  readonly expiresAt: Date
}

/**
 * Invitations to a customer organisation (`auth.organizations`), as the engine
 * reads and writes them. The sign-in library accepts and cancels one, but does
 * not write one: it also names a group of the app on it, which an invitation
 * to a customer organisation never has and the table has no place for. Only those still waiting are ever read: one accepted, cancelled
 * or past its date is as one that never existed. An invitation to the app
 * itself is another thing, kept elsewhere (`InvitationTokenRepository`).
 */
export class OrganizationInvitationRepository extends Context.Service<
  OrganizationInvitationRepository,
  {
    /**
     * Those of one organisation, the first to run out first, and how many there
     * are. Without a `limit`, every one after `offset`.
     */
    readonly listWaiting: (
      organizationId: string,
      now: Date,
      page: { readonly limit?: number | undefined; readonly offset: number }
    ) => Effect.Effect<
      { readonly invitations: readonly OrganizationInvitationRecord[]; readonly total: number },
      OrganizationInvitationDatabaseError
    >
    /** How many of them there are, and when the oldest was sent. */
    readonly summariseWaiting: (
      organizationId: string,
      now: Date
    ) => Effect.Effect<WaitingInvitations, OrganizationInvitationDatabaseError>
    /** One of them, by id, with who sent it: one statement. */
    readonly findWaiting: (
      invitationId: string,
      now: Date
    ) => Effect.Effect<
      OpenedOrganizationInvitation | undefined,
      OrganizationInvitationDatabaseError
    >
    /**
     * Write one, and answer its id. The one the same address had there and had
     * not answered is cancelled with it, so one link at a time works. The
     * caller has checked that the inviter owns the organisation. Answers
     * `undefined`, with nothing written, when it has closed since.
     */
    readonly invite: (
      invitation: NewOrganizationInvitation
    ) => Effect.Effect<string | undefined, OrganizationInvitationDatabaseError>
  }
>()('OrganizationInvitationRepository') {}
