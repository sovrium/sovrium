/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Folder File Record Repository Port ([internal ref] D7).
 *
 * The record of the files a `folder` trigger handled, kept per automation and
 * folder in the app's own database, the same on SQLite and PostgreSQL: for
 * each file, the version (size, modification time, identity on disk) a run was
 * last started for. An automation with no record for its folder has never
 * looked at it: its first look records what is there as handled, and starts
 * nothing for it.
 *
 * Claiming a version is how a run is started once: the row changes only when
 * it held another version, so every server sharing one PostgreSQL database
 * looks at the folder and only the one whose claim changed the row runs it.
 */

import { Context, Data } from 'effect'
import type { Effect } from 'effect'

/** Database error for the record of handled files. */
export class FolderFileRecordDatabaseError extends Data.TaggedError(
  'FolderFileRecordDatabaseError'
)<{
  readonly cause: unknown
}> {}

/** One automation's watch of one folder: whose record. */
export interface FolderWatchKey {
  readonly automationName: string
  readonly folder: string
}

/** One file version, as the record keeps it. */
export interface FolderFileRecordEntry {
  readonly path: string
  /** The version, as `folderVersionKey` writes it. */
  readonly version: string
}

export class FolderFileRecordRepository extends Context.Service<
  FolderFileRecordRepository,
  {
    /**
     * The record of `key`: each handled path with its version, or `undefined`
     * when the automation has never looked at the folder.
     */
    readonly read: (
      key: FolderWatchKey
    ) => Effect.Effect<ReadonlyMap<string, string> | undefined, FolderFileRecordDatabaseError>
    /**
     * The first look: replace the record of `key` with `entries`, each one
     * handled, in one transaction, and mark the folder as looked at.
     */
    readonly baseline: (
      key: FolderWatchKey,
      entries: readonly FolderFileRecordEntry[]
    ) => Effect.Effect<void, FolderFileRecordDatabaseError>
    /** `true` when this call recorded `entry`, `false` when the record already held that version. */
    readonly claim: (
      key: FolderWatchKey,
      entry: FolderFileRecordEntry
    ) => Effect.Effect<boolean, FolderFileRecordDatabaseError>
    /** Forget `paths`: files a complete look no longer found. */
    readonly forget: (
      key: FolderWatchKey,
      paths: readonly string[]
    ) => Effect.Effect<void, FolderFileRecordDatabaseError>
    /**
     * Forget the whole record of every watch not in `declared`: an automation
     * the config no longer has, or a folder it no longer watches. Answers how
     * many watches it forgot.
     */
    readonly forgetUndeclared: (
      declared: readonly FolderWatchKey[]
    ) => Effect.Effect<number, FolderFileRecordDatabaseError>
  }
>()('FolderFileRecordRepository') {}
