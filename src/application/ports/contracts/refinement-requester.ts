/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Effect } from 'effect'
import { isGuestSession } from '@/domain/models/app/auth/guest-session'

/**
 * The signed-in person a record write is made for, whose share of the app's
 * AI-field refinement budget the refinements it starts count against.
 *
 * A write's orchestration provides it around the write itself, from the
 * session (never from client input); unset, the write is one no person made
 * (the seed, a command-line import, a restore, an automation step) and its
 * refinements count against the app's budget only. On PostgreSQL the write's
 * transaction hands it to the AI-field triggers, whose notification carries it
 * to the refinement; on SQLite the write phase passes it in-process.
 */
export const RefinementRequester = Context.Reference<string | undefined>(
  'sovrium/RefinementRequester',
  { defaultValue: () => undefined }
)

/** Run `write` as made for `requesterId`; unchanged when there is none. */
export const asRefinementRequester =
  (requesterId: string | undefined) =>
  <A, E, R>(write: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> =>
    requesterId === undefined
      ? write
      : Effect.provideService(write, RefinementRequester, requesterId)

/**
 * The one requester every signed-out visitor's writes count as: together they
 * have one person's share of the app's refinement budget, in a window of
 * their own, so a flood spread across addresses cannot take everyone else's.
 */
export const GUEST_REFINEMENT_REQUESTER = 'guests'

/**
 * Whose share a write's refinements count against: the person who made it,
 * else the signed-out visitors together for a guest session, else none (a
 * write no person made counts against the app's budget only).
 */
export const refinementRequesterOf = (
  userId: string | undefined,
  personId: string | undefined
): string | undefined =>
  personId ?? (isGuestSession(userId) ? GUEST_REFINEMENT_REQUESTER : undefined)
