/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { BucketBinding } from '@/application/ports/services/storage-service'
import type { DatabaseError } from '@/domain/errors'
import type { App } from '@/domain/models/app'
import type { Effect } from 'effect'

/** The question `TableRepository` answers about stored files rather than rows. */
export interface TableFileReferences {
  /**
   * Whether any record names the stored file `key` — in any attachment field
   * of any table, a single cell or a list, trashed records included — read as
   * the system. `except` leaves out the one record being purged.
   */
  readonly isFileNamedByAnyRecord: (
    app: App,
    key: string,
    except?: FileReferenceExclusion
  ) => Effect.Effect<boolean, DatabaseError>
  /**
   * The records of `file.tables` naming the stored file in an attachment field
   * that stores into `file.bucket`, found as the system and bounded per table:
   * whoever asks judges each one for its reader before it opens anything.
   */
  readonly recordsNamingFile: (
    app: App,
    file: NamedFile
  ) => Effect.Effect<readonly NamingRecord[], DatabaseError>
  /**
   * Remove the stored file unless a record names it, the same question asked
   * while the file is held: a write naming it at that moment either commits
   * first, and the file stays, or is refused. `except` as above. The bytes of a
   * file removed are owed a delete, which {@link settleRemovedFiles} carries out.
   */
  readonly removeFileUnlessNamed: (
    app: App,
    file: StoredFileAddress,
    except?: FileReferenceExclusion
  ) => Effect.Effect<FileRemoval, DatabaseError>
  /**
   * {@link removeFileUnlessNamed} for several files at once, answered in their
   * order. One transaction holds them all while the question is asked of every
   * one, so whoever has many to remove asks for a few at a time.
   */
  readonly removeFilesUnlessNamed: (
    app: App,
    files: readonly StoredFileAddress[],
    except?: FileReferenceExclusion
  ) => Effect.Effect<readonly FileRemoval[], DatabaseError>
  /**
   * Delete the bytes of the files just removed, in one pass over them all.
   * Never fails: bytes a store refuses to delete stay owed, and the next pass
   * over what is owed retries them.
   */
  readonly settleRemovedFiles: (keys: readonly string[]) => Effect.Effect<void>
}

/** A stored file, and the tables whose records may name it. */
export interface NamedFile {
  readonly key: string
  readonly bucket: string
  readonly tables: readonly string[]
}

/** One record naming a stored file. */
export interface NamingRecord {
  readonly tableName: string
  readonly recordId: string
}

/** One stored file, in the bucket it is recorded under. */
export interface StoredFileAddress {
  readonly key: string
  readonly bucket: BucketBinding
}

/** What a removal found: the file removed, still named by a record, or not stored there. */
export type FileRemoval = 'removed' | 'named' | 'missing'

/** The record a reference check leaves out: the one whose own cells name the file. */
export interface FileReferenceExclusion {
  readonly tableName: string
  readonly recordId: string
}
