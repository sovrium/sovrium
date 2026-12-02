/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, type Effect } from 'effect'

/** Database error for invite-link operations. */
export class InviteLinkDatabaseError extends Data.TaggedError('InviteLinkDatabaseError')<{
  readonly cause: unknown
}> {}

/** One invite link, as stored: never its secret. */
export interface InviteLinkRow {
  readonly id: string
  readonly creatorId: string
  readonly role: string
  readonly maxUses: number | null
  readonly uses: number
  readonly allowedEmailDomains: readonly string[]
  readonly createdAt: Date
  readonly expiresAt: Date
  readonly revokedAt: Date | null
}

/** A link to store: everything but its secret, which the store mints. */
export type NewInviteLink = Omit<InviteLinkRow, 'uses' | 'revokedAt'>

/**
 * `auth.invite_link` port. The secret is minted and hashed by the store (a
 * keyed hash), handed back once at creation, and never read again: a link is
 * found by its secret by hashing what was presented. A LIVE link is not
 * revoked, not expired and not used up.
 */
export class InviteLinkRepository extends Context.Service<
  InviteLinkRepository,
  {
    /** Store a link with a fresh secret, and hand back that secret, once. */
    readonly create: (
      link: NewInviteLink
    ) => Effect.Effect<{ readonly secret: string }, InviteLinkDatabaseError>
    /** The live link a presented secret opens, or `undefined`. */
    readonly findLiveBySecret: (
      secret: string,
      now: Date
    ) => Effect.Effect<InviteLinkRow | undefined, InviteLinkDatabaseError>
    /** The link, whatever its state, or `undefined`. */
    readonly findById: (
      id: string
    ) => Effect.Effect<InviteLinkRow | undefined, InviteLinkDatabaseError>
    /** The live links, newest first; one creator's when named. */
    readonly listLive: (input: {
      readonly now: Date
      readonly creatorId?: string
      readonly limit: number
    }) => Effect.Effect<readonly InviteLinkRow[], InviteLinkDatabaseError>
    /** Revoke a link not yet revoked; answers whether THIS call revoked it. */
    readonly revoke: (id: string, now: Date) => Effect.Effect<boolean, InviteLinkDatabaseError>
    /**
     * Count one use, by compare-and-set: only while the link is live (not
     * revoked, not expired, under its `maxUses`). Answers whether THIS call
     * counted it, so the last use goes to one acceptance only.
     */
    readonly claimUse: (id: string, now: Date) => Effect.Effect<boolean, InviteLinkDatabaseError>
    /** Give back a use claimed for an acceptance that did not go through. */
    readonly releaseUse: (id: string) => Effect.Effect<void, InviteLinkDatabaseError>
    /** Delete the links expired or revoked before `before`, at most `limit`; answers how many. */
    readonly deleteEndedBefore: (
      before: Date,
      limit: number
    ) => Effect.Effect<number, InviteLinkDatabaseError>
    /** Remember that the pending invitation to `userId` came from `linkId`. */
    readonly rememberInvitation: (
      userId: string,
      linkId: string
    ) => Effect.Effect<void, InviteLinkDatabaseError>
    /** The link the pending invitation to `userId` came from, if it came from one. */
    readonly invitationLinkOf: (
      userId: string
    ) => Effect.Effect<string | undefined, InviteLinkDatabaseError>
    /** Forget the link of the invitation to `userId` (accepted, or sent by another road). */
    readonly forgetInvitation: (userId: string) => Effect.Effect<void, InviteLinkDatabaseError>
  }
>()('InviteLinkRepository') {}
