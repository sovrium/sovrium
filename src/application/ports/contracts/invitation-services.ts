/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What the admin-invitation use-cases need from the outside, injected by the
 * composition root the same way `AvatarProfileStore` is.
 *
 * Three capabilities, deliberately narrow: the invitation rows and the
 * invitee's account rows (`InvitationStore`), the two things only the auth
 * engine can do (`InvitationAuthEngine` — create a user, hash a password the
 * way its own sign-in will verify it), and the one email the flow sends
 * (`InvitationMailer`). The use-cases hold none of the engine's own types.
 *
 * Promise-shaped rather than Effect-shaped because the invitation flow is an
 * async orchestration called from Hono handlers; every method rejects on a
 * driver failure and the use-cases decide which rejections are best-effort.
 */

import type { OAuthConnectionRecord } from '@/application/ports/repositories/auth/oauth-connection-repository'
import type { Invitations } from '@/application/ports/services/invitations'
import type { BreachVerdict } from '@/domain/models/app/auth/breached-password-service'
import type { InvitationLinkPage } from '@/domain/models/app/pages/invitation-link-service'
import type { Effect } from 'effect'

/** The invitee's account, as the flow reads it. */
export interface InvitationUser {
  readonly id: string
  readonly email: string
  readonly name: string
  /** The role the account holds, where the read selects it (`findUserById`). */
  readonly role?: string | null | undefined
}

/** One persisted invitation token row. */
export interface InvitationTokenRow {
  readonly id: string
  readonly token: string
  readonly userId: string
  readonly expiresAt: Date
  /** The inviter's user id, when one was recorded. */
  readonly invitedBy?: string | undefined
  /** When the invitation was sent, where the read selects it (`findInvitationToken`). */
  readonly createdAt?: Date | undefined
  /**
   * Whether the invitation created the account (`true`) or found it already
   * there (`false`); `undefined` on a row written before the fact was recorded.
   */
  readonly provisioned?: boolean | undefined
}

/**
 * One pending invitation, joined with the invitee's account.
 *
 * `invitedBy` is the INVITER'S EMAIL, resolved from the inviter id the token
 * stores (undefined when no inviter was recorded, or when that account no
 * longer exists). The token is deliberately absent: this row feeds
 * operator surfaces that end up in logs and screenshots.
 */
export interface PendingInvitationRow {
  readonly id: string
  readonly userId: string
  readonly email: string
  readonly role: string | null
  readonly invitedBy: string | undefined
  readonly expiresAt: Date
  readonly createdAt: Date
}

export interface InvitationStore {
  readonly insertInvitationToken: (params: {
    readonly id: string
    readonly token: string
    readonly userId: string
    readonly expiresAt: Date
    readonly invitedBy?: string | undefined
    readonly provisioned?: boolean | undefined
  }) => Promise<void>
  readonly findInvitationToken: (token: string) => Promise<InvitationTokenRow | undefined>
  readonly findInvitationById: (id: string) => Promise<InvitationTokenRow | undefined>
  readonly refreshInvitationExpiry: (id: string, expiresAt: Readonly<Date>) => Promise<void>
  /** Consume a token row; answers whether this call removed it (false: already gone). */
  readonly deleteInvitationToken: (id: string) => Promise<boolean>
  /**
   * Answers the fact the cleared rows record about the account: `true` when one
   * says its invitation created it, `undefined` when one does not say, else `false`.
   */
  readonly deletePendingInvitationsForUser: (userId: string) => Promise<boolean | undefined>
  readonly listPendingInvitations: () => Promise<readonly PendingInvitationRow[]>
  readonly findUserByEmail: (email: string) => Promise<InvitationUser | undefined>
  readonly findUserById: (userId: string) => Promise<InvitationUser | undefined>
  readonly userHasCredentialPassword: (userId: string) => Promise<boolean>
  /**
   * Whether the account can already be signed in to, by any way (a password, a
   * linked identity, a passkey, a confirmed number or a confirmed address).
   */
  readonly hasAnyWayToSignIn: (userId: string) => Promise<boolean>
  readonly insertCredentialAccount: (params: {
    readonly id: string
    readonly userId: string
    readonly hashedPassword: string
  }) => Promise<void>
  /** Mark the address verified; answers whether it was not verified before. */
  readonly markUserEmailVerified: (userId: string) => Promise<boolean>
  readonly deleteCredentialAccountForUser: (userId: string) => Promise<void>
  /**
   * Hard-delete an account an invitation provisioned, with its grants, through
   * the account erasure. Answers `false` when the last-admin rail refused it.
   */
  readonly eraseProvisionedAccount: (userId: string) => Promise<boolean>
  /**
   * Ban an account and end every session it holds (its API keys stop with the
   * ban) and every connection it gave an OAuth client. For an invitation taken
   * back from an account that got in another way. Answers the connections that
   * ended, for the audit trail.
   */
  readonly banAccount: (userId: string) => Promise<ReadonlyArray<OAuthConnectionRecord>>
  /**
   * Copy a scoped inviter's table grants onto the invitee; answers how many.
   * A failure is logged and answered as none, unless `strict`, when it rejects.
   */
  readonly inheritScopeAssignments: (params: {
    readonly inviterId: string
    readonly inviteeId: string
    readonly role: string
    readonly strict?: boolean
  }) => Promise<number>
}

export interface InvitationAuthEngine {
  /**
   * Create a user through the engine's admin API and answer its id, or
   * `undefined` when the engine answered without one. Rejects when the engine
   * refuses. `role` is any role the app declares.
   */
  readonly createUser: (input: {
    readonly email: string
    readonly name: string
    readonly role: string
    readonly password: string
  }) => Promise<string | undefined>
  /** Hash with the engine's configured hasher, so its own sign-in verifies the result. */
  readonly hashPassword: (password: string) => Promise<string>
  /**
   * Look a chosen password up in the operator's breach list
   * (`rejectBreachedPasswords`). A failed lookup is `unavailable`, never `clear`.
   */
  readonly checkPassword: (password: string) => Promise<BreachVerdict>
  /**
   * Raise `auth.password.breached` on the running server's security event
   * stream for a password refused because the breach list holds it; never the
   * password or anything of it.
   */
  readonly reportBreachedPassword: () => void
}

export interface InvitationMailer {
  /**
   * Mail an invitation its link. Answers whether a mail server took the
   * message: `false` with none set up, or one that refused. Never rejects.
   */
  readonly invitation: (params: {
    readonly email: string
    readonly name: string
    readonly url: string
    readonly inviterName: string
  }) => Promise<boolean>
  /**
   * The reminder an address with an account receives when it is asked
   * through an invite link: no invitation, a link to sign in. Never rejects.
   */
  readonly inviteLinkReminder?: (params: {
    readonly email: string
    readonly signInUrl: string
  }) => Promise<void>
}

/** The store and engine an invitation route hands to the use-cases. */
/** The auth events an acceptance fires, for the app's auth automations. */
export type InvitationAuthEvent = 'emailVerified' | 'invitationAccepted'

/**
 * Starts the app's auth automations for an event the acceptance caused. Never
 * rejects: an automation must not fail the acceptance it reacts to.
 */
export type InvitationEventDispatcher = (
  event: InvitationAuthEvent,
  user: Readonly<Record<string, unknown>>,
  data?: Readonly<Record<string, unknown>>
) => Promise<void>

export interface InvitationServices {
  readonly store: InvitationStore
  readonly engine: InvitationAuthEngine
  /** Absent where no automation can listen (an automation's own `auth.inviteUser`). */
  readonly dispatchAuthEvent?: InvitationEventDispatcher
  /**
   * The invitation pages of the apps mounted on this server, under their mount
   * (the operator console's), listed after the app's own pages when a link is
   * built: the fallback for an app declaring none. Absent when nothing is mounted.
   */
  readonly linkPages?: readonly InvitationLinkPage[]
  /**
   * Run an invitation program on THIS bundle and await it — the bridge for a
   * caller that is still Promise-shaped (the automation step
   * `auth.inviteUser`). Built by the infrastructure that built the bundle, so
   * no use-case starts a fiber itself.
   */
  readonly run: <A, E>(program: Effect.Effect<A, E, Invitations>) => Promise<A>
}
