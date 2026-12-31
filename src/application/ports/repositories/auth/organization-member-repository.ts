/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, type Effect } from 'effect'
import type { OrganizationRole } from '@/domain/models/app/auth/organizations-service'

/** Database error for the statements about the people of a customer organisation. */
export class OrganizationMemberDatabaseError extends Data.TaggedError(
  'OrganizationMemberDatabaseError'
)<{
  readonly cause: unknown
}> {}

/** One person of an organisation, with her account. */
export interface OrganizationMemberRecord {
  /** Id of the membership, not of the account. */
  readonly id: string
  readonly userId: string
  readonly name: string | null
  readonly email: string
  /** The role as stored; the use-case reads it against the two roles there are. */
  readonly role: string
  readonly joinedAt: Date
}

/** Whom a change is about, and on whose word. */
export interface MemberChange {
  readonly organizationId: string
  readonly memberId: string
  /**
   * The person asking, who must own the organisation when the change is
   * written; `undefined` for staff, whose standing the caller has checked.
   */
  readonly ownerId: string | undefined
}

/**
 * Why nothing was written. `absent`: no such person there, or the one asking
 * does not own it, which the caller must not tell apart. `last-owner`: the
 * organisation would be left with no owner.
 */
export type MemberRefusal = 'absent' | 'last-owner'

/** Somebody whose membership has just ended: her account. */
export interface GoneMember {
  readonly userId: string
}

/** Somebody who has just joined, for {@link OrganizationMemberRepository} to keep or take back. */
export interface JoiningMember {
  readonly organizationId: string
  readonly userId: string
  readonly invitationId: string
  /** The most people the organisation may have. */
  readonly limit: number
}

/** An organisation just opened, for {@link OrganizationMemberRepository} to keep or take back. */
export interface OpenedOrganization {
  readonly organizationId: string
  /** Its owner. */
  readonly userId: string
  /** The most organisations she may belong to. */
  readonly limit: number
}

/** An organisation somebody owns, as a refusal names it. */
export interface OwnedOrganization {
  readonly id: string
  readonly name: string
}

/**
 * The people of a customer organisation (`auth.organizations`).
 *
 * Every change below reads what it depends on and writes in ONE transaction
 * that no other change of the same organisation runs beside, so an
 * organisation always keeps an owner, whoever leaves at the same moment.
 *
 * The organisation every app is given at its first start is none of a
 * customer, and is left out of every member, as in `OrganizationRepository`.
 */
export class OrganizationMemberRepository extends Context.Service<
  OrganizationMemberRepository,
  {
    /**
     * One page of its people, owners first, then by name, and how many there
     * are. Asked for a date, also how many invitations to it still wait then,
     * counted in the same statement as its people.
     */
    readonly list: (
      organizationId: string,
      page: { readonly limit: number; readonly offset: number },
      waitingAt?: Date
    ) => Effect.Effect<
      {
        readonly members: readonly OrganizationMemberRecord[]
        readonly total: number
        /** `undefined` when no date was given. */
        readonly waitingInvitations: number | undefined
      },
      OrganizationMemberDatabaseError
    >
    /** How many people it has. */
    readonly count: (
      organizationId: string
    ) => Effect.Effect<number, OrganizationMemberDatabaseError>
    /** How many of its people have their account banned. */
    readonly countBanned: (
      organizationId: string
    ) => Effect.Effect<number, OrganizationMemberDatabaseError>
    /** Which of the accounts `userIds` belong to it. */
    readonly among: (
      organizationId: string,
      userIds: readonly string[]
    ) => Effect.Effect<readonly string[], OrganizationMemberDatabaseError>
    /** Whether the account of `email`, whatever its case, belongs to it. */
    readonly holdsAddress: (
      organizationId: string,
      email: string
    ) => Effect.Effect<boolean, OrganizationMemberDatabaseError>
    /** Give a person the other role: the person as she is now and the role she had. */
    readonly changeRole: (
      change: MemberChange,
      role: OrganizationRole
    ) => Effect.Effect<
      MemberRefusal | { readonly member: OrganizationMemberRecord; readonly previousRole: string },
      OrganizationMemberDatabaseError
    >
    /** End a person's membership, and her sessions' choice of this organisation. */
    readonly remove: (
      change: MemberChange
    ) => Effect.Effect<MemberRefusal | GoneMember, OrganizationMemberDatabaseError>
    /** The same, by the person herself. */
    readonly leave: (
      organizationId: string,
      userId: string
    ) => Effect.Effect<MemberRefusal | GoneMember, OrganizationMemberDatabaseError>
    /** The open organisations she alone owns, by name. */
    readonly soleOwnerships: (
      userId: string
    ) => Effect.Effect<readonly OwnedOrganization[], OrganizationMemberDatabaseError>
    /**
     * Keep somebody who has just joined, or take her back when that makes one
     * more than `limit`: she is out again and her invitation waits as before.
     * People joining at the same moment are judged one after the other, so the
     * number is never passed, and never missed by one either.
     */
    readonly settleJoining: (
      joining: JoiningMember
    ) => Effect.Effect<'kept' | 'full', OrganizationMemberDatabaseError>
    /**
     * Keep an organisation just opened, or remove it when it makes its owner
     * belong to more than `limit`. Those one person opens at the same moment
     * are judged one after the other, so of two that both found room one stays.
     */
    readonly settleOpening: (
      opened: OpenedOrganization
    ) => Effect.Effect<'kept' | 'full', OrganizationMemberDatabaseError>
  }
>()('OrganizationMemberRepository') {}
