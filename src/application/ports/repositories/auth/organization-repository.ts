/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, type Effect } from 'effect'

/** Database error for the statements about customer organisations. */
export class OrganizationDatabaseError extends Data.TaggedError('OrganizationDatabaseError')<{
  readonly cause: unknown
}> {}

/** One person's membership of one organisation, with the organisation's name. */
export interface OrganizationMembershipRecord {
  readonly id: string
  readonly name: string
  /** The role as stored; the use-case reads it against the two roles there are. */
  readonly role: string
}

/** Where an organisation stands. */
export type OrganizationStatus = 'open' | 'closed' | 'erased'

/** One organisation as staff read it. */
export interface StaffOrganizationRecord {
  readonly id: string
  /** `null` once it is erased. */
  readonly name: string | null
  readonly status: OrganizationStatus
  readonly createdAt: Date
  /** `null` while it is open. */
  readonly closedAt: Date | null
  readonly memberCount: number
  /** Addresses of its owners: one without an address is counted, not listed. */
  readonly owners: readonly string[]
  /** How many people own it. */
  readonly ownerCount: number
}

/**
 * What the list may be ordered by. In either direction, one erased comes last
 * by name, and one still open comes last by the date of its closing.
 */
export type StaffOrganizationsSort = 'nameLabel' | 'createdAt' | 'closedAt'

/** What staff asked for: where it stands, a part of the name, and which page. */
export interface StaffOrganizationQuery {
  /** Every one of them, wherever it stands, when absent. */
  readonly status?: OrganizationStatus | undefined
  /** Only this one, for a caller held to it. */
  readonly only?: string | undefined
  /** Only those closed at this date or before it. */
  readonly closedBy?: Date | undefined
  /** An erased organisation has no name left, so a search never finds one. */
  readonly search?: string | undefined
  /** What the list is ordered by: the name when absent. */
  readonly sort?: StaffOrganizationsSort | undefined
  readonly order?: 'asc' | 'desc' | undefined
  readonly limit: number
  readonly offset: number
}

/**
 * Customer organisations (`auth.organizations`), as the engine reads them.
 *
 * The organisation every app is given at its first start is none of a
 * customer: it holds the groups. The implementation leaves it out of every
 * member below, so no caller has to know its id: it is never listed, never
 * chosen, never renamed and never removed.
 */
export class OrganizationRepository extends Context.Service<
  OrganizationRepository,
  {
    /** The organisations a person belongs to, by name. */
    readonly listMemberships: (
      userId: string
    ) => Effect.Effect<readonly OrganizationMembershipRecord[], OrganizationDatabaseError>
    /**
     * Her membership of one organisation, read from the row as it is now;
     * `undefined` when she is not in it or it does not exist, which the caller
     * must not tell apart.
     */
    readonly findMembership: (
      userId: string,
      organizationId: string
    ) => Effect.Effect<OrganizationMembershipRecord | undefined, OrganizationDatabaseError>
    /**
     * The closed organisation of that id she belonged to, not erased yet;
     * `undefined` for any other, which the caller must not tell apart.
     */
    readonly findClosedMembership: (
      userId: string,
      organizationId: string
    ) => Effect.Effect<OrganizationMembershipRecord | undefined, OrganizationDatabaseError>
    /**
     * The organisation the session `sessionId` names now, `null` when it names
     * none and `undefined` when the session is gone: what an open connection
     * is judged on, whose own copy of its session is as old as it is.
     */
    readonly findChosenBy: (
      sessionId: string
    ) => Effect.Effect<string | null | undefined, OrganizationDatabaseError>
    /** Whether `organizationId` is an organisation of a customer, still open. */
    readonly exists: (organizationId: string) => Effect.Effect<boolean, OrganizationDatabaseError>
    /** The id of every organisation of a customer, still open: what a job repeated in each one runs over. */
    readonly listOpenIds: Effect.Effect<readonly string[], OrganizationDatabaseError>
    /** One page of every organisation of the app, by name unless `sort` says otherwise, and how many match. */
    readonly listForStaff: (query: StaffOrganizationQuery) => Effect.Effect<
      {
        readonly organizations: readonly StaffOrganizationRecord[]
        readonly total: number
      },
      OrganizationDatabaseError
    >
    /**
     * The name of each organisation of `ids` that still has one, by its id: an
     * erased one, and an id of none, is left out. One statement however many.
     */
    readonly namesOf: (
      ids: readonly string[]
    ) => Effect.Effect<ReadonlyMap<string, string>, OrganizationDatabaseError>
    /** The id of every erased organisation: what a list kept to their records is held to. */
    readonly listErasedIds: Effect.Effect<readonly string[], OrganizationDatabaseError>
    /** Keep the organisation she just chose on her account: her next sign-in returns her to it. */
    readonly rememberChoice: (
      userId: string,
      organizationId: string
    ) => Effect.Effect<void, OrganizationDatabaseError>
    /** Remove an organisation and its memberships: the undo of an opening that did not finish. */
    readonly remove: (organizationId: string) => Effect.Effect<void, OrganizationDatabaseError>
  }
>()('OrganizationRepository') {}
