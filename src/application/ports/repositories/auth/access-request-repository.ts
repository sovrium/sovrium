/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, type Effect } from 'effect'

/** Database error for access-request operations. */
export class AccessRequestDatabaseError extends Data.TaggedError('AccessRequestDatabaseError')<{
  readonly cause: unknown
}> {}

/**
 * Where a request stands: `pending` until someone settles it; `deciding`
 * while an approval carries out its act; then closed as `approved`,
 * `declined` or `withdrawn`.
 */
export type AccessRequestState = 'pending' | 'deciding' | 'approved' | 'declined' | 'withdrawn'

/** One access request, as stored. */
export interface AccessRequestRow {
  readonly id: string
  readonly requesterId: string
  readonly kind: 'invite' | 'role'
  readonly role: string
  /** The address of an `invite` request; erased once the request is closed. */
  readonly email: string | null
  /** The requester's note; erased once the request is closed. */
  readonly note: string | null
  readonly createdAt: Date
  readonly state: AccessRequestState
}

/**
 * `auth.access_request` port. A request is PENDING until it is settled; a
 * decided or withdrawn one stays CLOSED, its address and note erased, until it
 * is 30 days old, so a second decision answers from the row itself. Every row
 * leaves the store at 30 days, or with its requester's account.
 */
export class AccessRequestRepository extends Context.Service<
  AccessRequestRepository,
  {
    readonly insert: (row: AccessRequestRow) => Effect.Effect<void, AccessRequestDatabaseError>
    /** The request, whatever its state, or `undefined` when there is none. */
    readonly findById: (
      id: string
    ) => Effect.Effect<AccessRequestRow | undefined, AccessRequestDatabaseError>
    /** Pending requests opened at or after `since`, oldest first; one requester's when named. */
    readonly listSince: (input: {
      readonly since: Date
      readonly requesterId?: string
      readonly limit: number
    }) => Effect.Effect<readonly AccessRequestRow[], AccessRequestDatabaseError>
    /**
     * Move the request from `from` to `to` and answer whether THIS call moved
     * it: the compare-and-set every decision and withdrawal passes, so two at
     * once cannot both go through. Moving to a closed state erases the address
     * and the note and stamps when it was closed; moving back to `pending`
     * (an approval whose act was refused) keeps them. Moving to `deciding`
     * stamps when the decision began; leaving it clears the stamp.
     */
    readonly transition: (
      id: string,
      from: AccessRequestState,
      to: AccessRequestState
    ) => Effect.Effect<boolean, AccessRequestDatabaseError>
    /** Delete the request and answer whether THIS call deleted it (an expiry, an unlisted role). */
    readonly remove: (id: string) => Effect.Effect<boolean, AccessRequestDatabaseError>
    /**
     * Return to `pending` the requests left `deciding` since before `before`
     * (a decision the process stopped in the middle of), at most `limit`, each
     * by compare-and-set: one a decision concluded meanwhile is left alone.
     * Answers how many returned.
     */
    readonly releaseStaleDecisions: (
      before: Date,
      limit: number
    ) => Effect.Effect<number, AccessRequestDatabaseError>
    /** Requests opened before `before`, whatever their state, oldest first, at most `limit`. */
    readonly listOpenedBefore: (
      before: Date,
      limit: number
    ) => Effect.Effect<readonly AccessRequestRow[], AccessRequestDatabaseError>
  }
>()('AccessRequestRepository') {}
