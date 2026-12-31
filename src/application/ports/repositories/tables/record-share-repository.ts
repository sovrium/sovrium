/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, type Effect } from 'effect'
import type { WithinOrganization } from '@/application/ports/services/organization-boundary'
import type { ShareEntryChanges } from '@/domain/models/app/tables/activity-entry-names-service'
import type { ShareLevel } from '@/domain/models/app/tables/record-share-service'

/** Database error for record-share operations. */
export class RecordShareDatabaseError extends Data.TaggedError('RecordShareDatabaseError')<{
  readonly cause: unknown
}> {}

/** One share as `system.record_shares` keeps it. */
export interface StoredRecordShare {
  readonly id: string
  readonly tableName: string
  readonly recordId: string
  readonly recipientUserId: string | null
  readonly recipientGroup: string | null
  readonly level: ShareLevel
  readonly sharedBy: string
  readonly createdAt: Date
  readonly updatedAt: Date
  readonly expiresAt: Date | null
}

/** Who a share names: one account, or one declared group. */
export type ShareRecipientKey =
  | { readonly kind: 'user'; readonly userId: string }
  | { readonly kind: 'group'; readonly group: string }

/** What storing a share did: stored (new or changed), or refused at the record's bound or by its owner. */
export type ShareStoreOutcome =
  | { readonly kind: 'stored'; readonly row: StoredRecordShare; readonly created: boolean }
  | { readonly kind: 'full' }
  | { readonly kind: 'exists' }

/** The person a list of received shares is read for: her account and her groups now. */
export interface ShareHolder {
  readonly userId: string
  readonly groups: readonly string[]
}

/**
 * `system.record_shares` port: the shares of one record of a table, made at run
 * time by a person the table's `permissions.share` admits. The port stores and
 * reads rows only; what a share gives, and whether it still works, is judged at
 * every request by the record-share use-cases.
 *
 * A share belongs to the organisation of its record, and is listed, changed and
 * removed inside it. Two members look past that: an account's own export, which
 * holds what is hers in every organisation, and the boot's housekeeping.
 */
export class RecordShareRepository extends Context.Service<
  RecordShareRepository,
  WithinOrganization<{
    /** The record's shares, newest first, whatever their end date. */
    readonly listForRecord: (
      tableName: string,
      recordId: string
    ) => Effect.Effect<readonly StoredRecordShare[], RecordShareDatabaseError>

    /** The shares naming the holder (as a person or through a group), on one table or all. */
    readonly listNaming: (
      holder: ShareHolder,
      tableName?: string
    ) => Effect.Effect<readonly StoredRecordShare[], RecordShareDatabaseError>

    /** The shares an account made or last changed, and those naming it as their person recipient. */
    readonly listForAccount: (userId: string) => Effect.Effect<
      {
        readonly made: readonly StoredRecordShare[]
        readonly received: readonly StoredRecordShare[]
      },
      RecordShareDatabaseError
    >

    /** The share the recipient holds on the record, if any. */
    readonly findForRecipient: (
      tableName: string,
      recordId: string,
      recipient: ShareRecipientKey
    ) => Effect.Effect<StoredRecordShare | undefined, RecordShareDatabaseError>

    /** Store a new share. */
    readonly insert: (share: StoredRecordShare) => Effect.Effect<void, RecordShareDatabaseError>

    /**
     * Store a share in ONE transaction, the record's shares locked (a transaction
     * lock keyed by the record on PostgreSQL, the write transaction on SQLite): the
     * recipient's existing share is changed when `mayChange` admits it (else
     * `exists`), and a new one is inserted only while the record holds fewer
     * than `bound` live shares at `now` (else `full`).
     */
    readonly storeWithinBound: (input: {
      readonly row: StoredRecordShare
      readonly bound: number
      readonly now: Date
      readonly mayChange: (existing: StoredRecordShare) => boolean
    }) => Effect.Effect<ShareStoreOutcome, RecordShareDatabaseError>

    /** Change a share's level and end date; `sharedBy` becomes the person who changed it. */
    readonly change: (
      id: string,
      change: {
        readonly level: ShareLevel
        readonly expiresAt: Date | null
        readonly sharedBy: string
        readonly updatedAt: Date
      }
    ) => Effect.Effect<void, RecordShareDatabaseError>

    /** Remove one share (a hard delete). */
    readonly remove: (id: string) => Effect.Effect<void, RecordShareDatabaseError>

    /**
     * Write the record's activity entry of a share made or changed (`share`)
     * or removed (`unshare`), naming who did it, the recipient and the level.
     * The record history and the activity feed never read these entries.
     */
    readonly recordActivity: (entry: {
      readonly action: 'share' | 'unshare'
      readonly tableName: string
      readonly recordId: string
      readonly userId: string
      readonly changes: ShareEntryChanges
    }) => Effect.Effect<void, RecordShareDatabaseError>

    /**
     * Delete every share of a table that is not in `sharingTables`: the tables
     * whose config no longer declares `permissions.share`, or no longer exist.
     */
    readonly removeOutside: (
      sharingTables: readonly string[]
    ) => Effect.Effect<void, RecordShareDatabaseError>
  }>
>()('RecordShareRepository') {}
