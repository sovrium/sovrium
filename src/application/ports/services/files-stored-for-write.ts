/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context, Effect } from 'effect'

/**
 * The files a write stored on its way to its commit: a form's uploads, a
 * record's inline attachments. Each is stored before the record that names
 * it, under a fresh key (`<uuid>-<name>`), so a write stopped before its
 * commit removes exactly these and nobody else's file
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

/** Where a write notes the files it stored. */
export interface FilesStoredForWriteShape {
  readonly note: (file: FileStoredForWrite) => Effect.Effect<void>
}

/** Notes nothing: the files are the write's for good once stored. */
export const FilesStoredForWrite = Context.Reference<FilesStoredForWriteShape>(
  'sovrium/FilesStoredForWrite',
  { defaultValue: () => ({ note: () => Effect.void }) }
)

/** Note a file the write in scope stored, so a stop before its commit removes it. */
export const noteFileStoredForWrite = (file: FileStoredForWrite): Effect.Effect<void> =>
  Effect.flatMap(FilesStoredForWrite, (files) => files.note(file))
