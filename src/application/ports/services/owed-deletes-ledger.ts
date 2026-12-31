/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Data, type Effect } from 'effect'
import type { AuditLogEntry } from '@/domain/models/api/admin/audit-log/entry'

/**
 * The ledger of file deletes still owed, as an operator on the host reads and
 * trims it (`sovrium storage`). A delete is owed on the STORE that held the
 * bytes, named by its identity (`local:` and the id its folder's mark keeps,
 * or its directory before it had one; `s3:` and an endpoint's host and
 * bucket), never a credential. An entry's key carries its
 * uploader's file name: it never leaves this port except to be removed.
 */

/** A read or a write of the ledger that failed, with what was being done. */
export class OwedDeletesLedgerError extends Data.TaggedError('OwedDeletesLedgerError')<{
  readonly action: string
  readonly cause: unknown
  /** Set when the failure came after the audit entry was committed: something WAS recorded. */
  readonly recorded?: true
}> {}

/** How many deletes are owed on one store. */
export interface OwedStoreCount {
  readonly store: string
  readonly owed: number
}

/** What is recorded on one store: file records and owed deletes. */
export interface StoreRecordCount {
  readonly store: string
  readonly files: number
  readonly owed: number
}

/** How many files of one store a folder holds. */
export interface FolderStoreFiles {
  readonly store: string
  readonly files: number
}

/** One owed delete as it was read: what a forget removes, and only while unchanged. */
export interface OwedDeleteEntry {
  readonly store: string
  readonly key: string
  readonly token: string
}

export class OwedDeletesLedger extends Context.Service<
  OwedDeletesLedger,
  {
    /**
     * The identity of the store the `STORAGE_*` variables name, read as the
     * server reads them at boot; `undefined` when they cannot be read.
     */
    readonly configuredStore: Effect.Effect<string | undefined>
    /**
     * `store` as the server would name it: a local directory resolved through
     * its links, so another spelling of the configured directory is told apart
     * from another store. Any other identity comes back unchanged.
     */
    readonly canonicalStore: (store: string) => string
    /** How many deletes are owed on each store, the largest count first. */
    readonly countsPerStore: Effect.Effect<readonly OwedStoreCount[], OwedDeletesLedgerError>
    /** Every delete owed on `store`, named exactly. */
    readonly entriesOn: (
      store: string
    ) => Effect.Effect<readonly OwedDeleteEntry[], OwedDeletesLedgerError>
    /**
     * Remove exactly `entries` (a delete owed again since stays) and append
     * `audit`, in ONE transaction: a failed audit write removes nothing.
     * Answers how many it removed.
     */
    readonly forget: (
      entries: readonly OwedDeleteEntry[],
      audit: Readonly<AuditLogEntry>
    ) => Effect.Effect<number, OwedDeletesLedgerError>
    /** Whether `store` names a local store by the mark its folder keeps, not by a path. */
    readonly isStoreMark: (store: string) => boolean
    /** How many file records and owed deletes each store has. */
    readonly recordsPerStore: Effect.Effect<readonly StoreRecordCount[], OwedDeletesLedgerError>
    /**
     * Re-key every file record, owed delete and replace hold of `from` to `to`
     * (a delete owed on both is owed once) and append `audit`, in ONE
     * transaction. Answers how many file records and owed deletes it moved.
     */
    readonly move: (
      from: string,
      to: string,
      audit: Readonly<AuditLogEntry>
    ) => Effect.Effect<{ readonly files: number; readonly owed: number }, OwedDeletesLedgerError>
    /**
     * The local stores whose files the configured folder holds, compared with
     * the catalog as a server compares a folder with no mark at its first
     * start (recent keys of each store's mark); none when no local folder is
     * configured, or the catalog is not migrated yet.
     */
    readonly configuredFolderMarks: Effect.Effect<
      readonly FolderStoreFiles[],
      OwedDeletesLedgerError
    >
    /**
     * Append `audit`, committed first, then write the mark naming `store` into
     * the configured local folder, which has none yet, created exclusively.
     * Answers the folder; fails when the mark cannot be written, or when a
     * mark naming another store got there first (the audit entry stays).
     */
    readonly markConfiguredFolder: (
      store: string,
      audit: Readonly<AuditLogEntry>
    ) => Effect.Effect<string, OwedDeletesLedgerError>
  }
>()('OwedDeletesLedger') {}
