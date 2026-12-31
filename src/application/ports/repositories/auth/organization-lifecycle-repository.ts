/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, type Effect } from 'effect'
import type { AuditLogEntry } from '@/domain/models/api/admin/audit-log/entry'
import type { App } from '@/domain/models/app'
import type { RequiredLinkHeld } from '@/domain/models/app/auth/organization-erasure-service'

/** Database error for the statements that close a customer organisation. */
export class OrganizationLifecycleDatabaseError extends Data.TaggedError(
  'OrganizationLifecycleDatabaseError'
)<{
  readonly cause: unknown
}> {}

/** Where one organisation stands, whoever asks. */
export interface OrganizationStandingRecord {
  readonly id: string
  /** Its display name; `undefined` once it is erased. */
  readonly name: string | undefined
  readonly status: 'open' | 'closed' | 'erased'
  /**
   * Whether its erasure has begun: it still reads as closed, and takes no write
   * any more. It stays so until it is erased, even when the erasure stopped.
   */
  readonly erasing: boolean
}

/** One organisation to close. */
export interface OrganizationClosing {
  readonly organizationId: string
  /** Close it only while this person owns it; absent for staff's tools, which own none. */
  readonly ownerId?: string | undefined
  readonly at: Date
  /** What its open signing requests end with. */
  readonly signings: {
    /** The reason each one's evidence keeps. */
    readonly reason: string
    /** Until when, in epoch milliseconds, the evidence of a request of this flow is kept. */
    readonly evidenceKeptUntil: (flowName: string) => number
  }
  /** The line of it in the audit log: written with the closing, or neither is. */
  readonly line: Readonly<AuditLogEntry>
}

/** A signing request a closing ended: its flow, and the record it was sent for. */
export interface EndedSigning {
  readonly flowName: string
  readonly recordId: string
}

/**
 * What a closing left: `first` says it was open until now, `people` had access
 * to it, and `signings` were still waiting for a signature.
 */
export interface OrganizationClosed {
  readonly closedAt: Date
  readonly first: boolean
  readonly people: readonly string[]
  readonly signings: readonly EndedSigning[]
}

/** An organisation by its id. */
export type NamedOrganization = { readonly organizationId: string }

/**
 * Where a stored file stands: `closed`, filed under an organisation that has
 * closed, erased since or not; `recorded`, any other the catalogue holds;
 * `unrecorded`, a key it holds no file at, deleted since or never stored there.
 */
export type StoredFileStanding = 'closed' | 'recorded' | 'unrecorded'

/** One organisation to erase, and the app whose tables hold its records. */
export interface OrganizationErasing {
  readonly organizationId: string
  readonly app: App
  readonly at: Date
  /** The line of it in the audit log, written as it is marked erased. */
  readonly line: Readonly<AuditLogEntry>
}

/**
 * What an erasure came to: `absent`, no customer has it; `open`, it must be
 * closed first and nothing went; `held`, records of other organisations must
 * link to its own and nothing went; `out-of-reach`, files of its own are in
 * stores the settings in force do not reach and nothing went; `unfinished`,
 * its records are gone and `files` are left, which a store did not delete yet
 * or a server is still storing or replacing: its name and its people stay until
 * they are gone; `erased`, `first` saying it was not until now.
 */
export type OrganizationErased =
  | { readonly kind: 'absent' }
  | { readonly kind: 'open' }
  | { readonly kind: 'held'; readonly links: readonly RequiredLinkHeld[] }
  | { readonly kind: 'out-of-reach'; readonly stores: readonly string[] }
  | { readonly kind: 'unfinished'; readonly files: number }
  | { readonly kind: 'erased'; readonly first: boolean }

/**
 * The life of a customer organisation after it is opened. The organisation
 * holding the app's groups is none of a customer, and is `absent` here.
 */
export class OrganizationLifecycleRepository extends Context.Service<
  OrganizationLifecycleRepository,
  {
    readonly find: (
      organizationId: string
    ) => Effect.Effect<OrganizationStandingRecord | undefined, OrganizationLifecycleDatabaseError>
    /**
     * Whether the organisation `named` is closed, erased since or not, in one
     * statement.
     */
    readonly isClosed: (
      named: NamedOrganization
    ) => Effect.Effect<boolean, OrganizationLifecycleDatabaseError>
    /** Where the file at `key` stands, in one statement. */
    readonly standingOfFile: (
      key: string
    ) => Effect.Effect<StoredFileStanding, OrganizationLifecycleDatabaseError>
    /**
     * Have a person work in the organisation somebody else opened for her, on
     * every session she holds, when it is the only open one she belongs to.
     * With another one, she goes on in the one she chose.
     */
    readonly workInFirst: (
      userId: string,
      organizationId: string
    ) => Effect.Effect<void, OrganizationLifecycleDatabaseError>
    /**
     * Close one, in one transaction: the closing state is written, and what
     * gave access to it ends with it. Its keys, its connected clients, its
     * calendar addresses and its waiting invitations are deleted, and each
     * session working in it moves to another open organisation of its person,
     * or to none. Its open signing requests end `cancelled`, with the reason
     * given. Its line in the audit log is written there too, and a line that
     * cannot be written leaves it open. Its records and its memberships stay.
     *
     * One already closed keeps its first date, and nothing is written.
     */
    readonly close: (
      closing: OrganizationClosing
    ) => Effect.Effect<'absent' | OrganizationClosed, OrganizationLifecycleDatabaseError>
    /**
     * The stores holding files of one, or a delete owed for one, that the
     * settings in force do not reach, by the name the files' own rows give
     * them; none when every file can be read.
     */
    readonly storesOutOfReach: (
      organizationId: string
    ) => Effect.Effect<readonly string[], OrganizationLifecycleDatabaseError>
    /**
     * Delete for good what a closed one holds: records, files, history,
     * memberships and the organisation itself. Records of a table stating a
     * `legalKeep` stay until their date, and a record of another organisation
     * linking to one that goes stays, its link emptied. It runs in batches, and the
     * organisation counts as erased only once all of it went and its line in
     * the audit log is written: a failure, a file its store does not delete, or
     * one a server is still replacing leaves it closed, and erasing it again finishes the work.
     */
    readonly erase: (
      erasing: OrganizationErasing
    ) => Effect.Effect<OrganizationErased, OrganizationLifecycleDatabaseError>
  }
>()('OrganizationLifecycleRepository') {}
