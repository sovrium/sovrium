/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { OrganizationRole } from './organizations-service'

/** One person of an organisation, as its people read her. */
export interface OrganizationPerson {
  /** Id of the membership: what a change of role or a removal names. */
  readonly id: string
  readonly userId: string
  /** `null` or empty when her account has none. */
  readonly name: string | null
  readonly email: string
  readonly role: OrganizationRole
  readonly joinedAt: string
}

/** One page of them, as `GET /api/organizations/{id}/members` answers it. */
export interface OrganizationPeoplePage {
  /** Owners first, then by name. */
  readonly members: readonly OrganizationPerson[]
  /** How many people the organisation has. */
  readonly total: number
  /** How many invitations nobody has answered: an owner's only, absent for a member. */
  readonly waitingInvitations?: number | undefined
}

/** The first page of them, for the page drawn for one of them. */
export interface OrganizationPeople extends OrganizationPeoplePage {
  readonly organization: { readonly id: string; readonly name: string }
  /** The account of the person the page is drawn for. */
  readonly readerId: string
}

/** An invitation nobody has answered, as an owner reads it. */
export interface WaitingInvitation {
  readonly id: string
  readonly email: string
  readonly role: OrganizationRole
  readonly expiresAt: string
}

/** How many people of an organisation a page draws, and each further read brings. */
export const PEOPLE_PER_READ = 50

type Named = Pick<OrganizationPerson, 'name' | 'email'>

/** What a person is called: the name on her account, or her address when it has none. */
export const nameOfPerson = ({ name, email }: Named): string => name?.trim() || email

/** What a button calls her by: the first word of her name, or her address. */
export const firstNameOfPerson = (person: Named): string =>
  nameOfPerson(person).split(/\s+/)[0] ?? person.email

/**
 * Whether `userId` owns the organisation and nobody else does. Read off the
 * first page: owners come first in it, so a second one is always there.
 */
export const isOnlyOwner = (
  members: readonly Pick<OrganizationPerson, 'userId' | 'role'>[],
  userId: string
): boolean => {
  const owners = members.filter(({ role }) => role === 'owner')
  return owners.length === 1 && owners[0]?.userId === userId
}

/** The time an invitation still has: whole days, or hours on its last day. */
export interface TimeLeft {
  readonly unit: 'days' | 'tomorrow' | 'hours' | 'hour'
  readonly count: number
}

const HOUR = 3_600_000
const DAY = 24 * HOUR

/**
 * The time left from `now` until `expiresAt`: rounded to the nearest day, one
 * day being tomorrow; under a day in hours, rounded up, and never none.
 */
export const timeLeftUntil = (expiresAt: string, now: number): TimeLeft => {
  const left = Date.parse(expiresAt) - now
  if (left >= DAY) {
    const count = Math.round(left / DAY)
    return { unit: count === 1 ? 'tomorrow' : 'days', count }
  }
  const count = Math.max(1, Math.ceil(left / HOUR))
  return { unit: count === 1 ? 'hour' : 'hours', count }
}

/** The whole minutes a `Retry-After` asks to wait, rounded up, one at the least. */
export const minutesToWait = (retryAfter: string | null): number => {
  const seconds = Number(retryAfter)
  return Number.isFinite(seconds) ? Math.max(1, Math.ceil(seconds / 60)) : 1
}
