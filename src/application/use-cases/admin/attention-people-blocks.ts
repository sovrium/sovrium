/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The blocks of the attention report about people: the accounts banned and the
 * invitations nobody has answered. Both are of the whole app for staff, and of
 * one organisation for a key naming it.
 */

import { Effect } from 'effect'
import { InvitationTokenRepository } from '@/application/ports/repositories/auth/invitation-token-repository'
import { UsersDirectoryRepository } from '@/application/ports/repositories/tables/users-directory-repository'
import { projectInvitations } from '@/application/use-cases/auth/admin-invitation-lifecycle'
import { degradeTo } from './attention-blocks'
import { EMPTY_CELL, formatWaited } from './attention-cells'
import {
  bannedOfOneOrganization,
  invitationsOfOneOrganization,
  type OneOrganizationCounts,
} from './overview-of-one-organization'
import type { Cell, Sourced } from './attention-cells'
import type { ConsoleLanguage } from './operator-language'
import type { WaitingInvitations } from '@/application/ports/repositories/auth/organization-invitation-repository'
import type { Logger } from '@/infrastructure/logging/logger'

/** How many invitations to the app are still pending at `now`, and when the oldest was sent. */
const waitingOf = (
  rows: Parameters<typeof projectInvitations>[0],
  now: Readonly<Date>
): WaitingInvitations => {
  const sent = projectInvitations(rows, now)
    .filter((invitation) => invitation.status === 'pending')
    .map((invitation) => Date.parse(invitation.createdAt))
    .toSorted((a, b) => a - b)
  return { count: sent.length, oldest: sent[0] === undefined ? undefined : new Date(sent[0]) }
}

/**
 * `invitationsPending` — invitations still awaiting acceptance (STATE).
 *
 * An EXPIRED invitation is not pending: its link is dead. `GET /api/admin/invitations`
 * still lists it as expired, which is where that distinction belongs.
 *
 * The detail says how long the OLDEST has waited, in the operator's language,
 * never who: an invitee address is a person's email, and the strip is a pulse.
 *
 * For a key naming one organisation they are the invitations into that one: an
 * invitation to the app itself belongs to none.
 */
export const invitationsPendingBlock = (
  nowMs: number,
  language: ConsoleLanguage = 'en'
): Effect.Effect<
  Sourced<Cell>,
  never,
  InvitationTokenRepository | OneOrganizationCounts | Logger
> =>
  degradeTo(
    Effect.gen(function* () {
      const now = new Date(nowMs)
      const ofOne = yield* invitationsOfOneOrganization(now)
      const waiting = ofOne ?? waitingOf(yield* (yield* InvitationTokenRepository).listPending, now)
      if (waiting.oldest === undefined) return EMPTY_CELL
      const detail = formatWaited(waiting.oldest.toISOString(), nowMs, language)
      return { count: waiting.count, detail }
    }),
    'invitations',
    EMPTY_CELL
  ).pipe(Effect.withSpan('admin.attention-invitations-pending'))

/**
 * `usersBanned` — accounts whose ban flag is set.
 *
 * A subset of the Users tile's own headline, never larger: a banned user is
 * still a user. Read through the directory port, which already excludes
 * agent-mirrored accounts (an agent is not a person) — so the subset relation
 * holds against the figure the tile above it shows. For a key naming one
 * organisation they are the people of that one.
 */
export const usersBannedBlock: Effect.Effect<
  Sourced<number>,
  never,
  UsersDirectoryRepository | OneOrganizationCounts | Logger
> = degradeTo(
  Effect.gen(function* () {
    const ofOne = yield* bannedOfOneOrganization
    if (ofOne !== undefined) return ofOne
    const repository = yield* UsersDirectoryRepository
    const rows = yield* repository.listAllUsers()
    return rows.filter((row) => row.banned === true).length
  }),
  'users',
  0
).pipe(Effect.withSpan('admin.attention-users-banned'))
