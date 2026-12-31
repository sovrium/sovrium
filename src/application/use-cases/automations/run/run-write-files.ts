/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The files a run's record write stored itself, from an inline value it
 * carried: journalled with the write (`run-write-journal.ts`), and removed once
 * it is undone (`undo-run-writes.ts`). They are part of the record's value, so
 * nothing else in the run names them. A file a `file` or `document` step wrote,
 * and one the write only named, are never listed here.
 */

import { Effect } from 'effect'
import {
  FilesStoredForWrite,
  type FileStoredForWrite,
} from '@/application/ports/services/files-stored-for-write'
import { removeFilesNobodyActedOn } from '@/application/use-cases/buckets/remove-files-let-go'
import { referencesInCell } from '@/domain/models/app/buckets/attachment-reference-service'
import type { App } from '@/domain/models/app'

/**
 * The files stored for the write in scope that the record as written (`after`)
 * names. One set of values may be written to several records: each entry lists
 * the file, and the last one undone finds nothing naming it.
 */
export const filesCarriedBy = (
  after: Readonly<Record<string, unknown>>
): Effect.Effect<readonly FileStoredForWrite[]> =>
  Effect.gen(function* () {
    const noted = yield* Effect.flatMap(FilesStoredForWrite, (files) => files.noted)
    if (noted.length === 0) return []
    const named = new Set(Object.values(after).flatMap(referencesInCell))
    return noted.filter(({ key }) => named.has(key))
  }).pipe(Effect.withSpan('automations.files-carried-by-write'))

/** The files an entry lists, keeping only well-formed ones; none on an entry of an older version. */
export const carriedFilesOf = (value: unknown): readonly FileStoredForWrite[] =>
  Array.isArray(value)
    ? value.filter(
        (file): file is FileStoredForWrite =>
          file !== null &&
          typeof file === 'object' &&
          typeof (file as Readonly<Record<string, unknown>>)['key'] === 'string' &&
          typeof (file as Readonly<Record<string, unknown>>)['bucket'] === 'string'
      )
    : []

/** Remove the files of a write just undone, each one kept while a record still names it. */
export const removeCarriedFiles = (app: App, files: readonly FileStoredForWrite[]) =>
  removeFilesNobodyActedOn({ app, files, right: { asks: 'nobody', because: 'write-undone' } }).pipe(
    Effect.withSpan('automations.remove-carried-files')
  )
