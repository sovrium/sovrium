/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Effect } from 'effect'
import { AfterCommit } from '@/application/ports/contracts/after-commit'

/**
 * The files a write stored on its way to its commit: a form's uploads, a
 * record's inline attachments. Each is stored before the record that names
 * it, under a fresh key (`<uuid>-<name>`), so a write that is not kept
 * removes exactly these and nobody else's file
 * (`remove-files-of-stopped-write.ts`).
 *
 * A `Context.Reference` whose default notes nothing: a write outside a road
 * that keeps them costs nothing.
 */

/** One file a write stored: its key, in its bucket. */
export interface FileStoredForWrite {
  readonly key: string
  readonly bucket: string
}

/**
 * One file a person was found to have the right to name in one field, before
 * the write that names it. `by` says who, so that what one writer may name is
 * never taken for what another may.
 */
export interface FileAdmittedForWrite {
  readonly by: string
  readonly tableName: string
  readonly field: string
  readonly key: string
}

/** Where a write notes the files it stored, and those it was admitted to name. */
export interface FilesStoredForWriteShape {
  readonly note: (file: FileStoredForWrite) => Effect.Effect<void>
  /** Note that the write was kept: the files it stored are its record's from now on. */
  readonly noteKept: Effect.Effect<void>
  /** The files noted so far. */
  readonly noted: Effect.Effect<readonly FileStoredForWrite[]>
  /** Note files already judged, so the write itself does not judge them a second time. */
  readonly noteAdmitted: (files: readonly FileAdmittedForWrite[]) => Effect.Effect<void>
  /** The files judged and admitted so far. */
  readonly admitted: Effect.Effect<readonly FileAdmittedForWrite[]>
}

/** Notes nothing: the files are the write's for good once stored. */
export const FilesStoredForWrite = Context.Reference<FilesStoredForWriteShape>(
  'sovrium/FilesStoredForWrite',
  {
    defaultValue: () => ({
      note: () => Effect.void,
      noteKept: Effect.void,
      noted: Effect.succeed([]),
      noteAdmitted: () => Effect.void,
      admitted: Effect.succeed([]),
    }),
  }
)

/** Note a file the write in scope stored, so it is removed if the write is not kept. */
export const noteFileStoredForWrite = (file: FileStoredForWrite): Effect.Effect<void> =>
  Effect.flatMap(FilesStoredForWrite, (files) => files.note(file))

/**
 * Note that the write in scope is kept, as the very first thing its commit
 * releases: whatever fails after the commit, the files stay with the record.
 * Called inside the write's transaction; one that rolls back notes nothing.
 */
export const noteWriteKeptOnCommit: Effect.Effect<void> = Effect.gen(function* () {
  const files = yield* FilesStoredForWrite
  const commit = yield* AfterCommit
  yield* commit.deferFirst(files.noteKept)
})
