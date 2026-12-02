/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Ref } from 'effect'
import {
  FilesStoredForWrite,
  type FileStoredForWrite,
} from '@/application/ports/services/files-stored-for-write'
import { StorageService } from '@/application/ports/services/storage-service'
import { writeWasStopped } from '@/application/ports/services/write-context'

/**
 * Remove each file `stored` names, through the store's own delete: a delete
 * the store cannot make now is owed, and the owed-delete sweep makes it later.
 * A failure is logged with its cause and never fails the request, whose
 * answer was already sent.
 */
const removeStoredFiles = (
  stored: readonly FileStoredForWrite[]
): Effect.Effect<void, never, StorageService> =>
  Effect.flatMap(StorageService, (storage) =>
    Effect.forEach(
      stored,
      (file) =>
        storage.delete(file.key, file.bucket).pipe(
          Effect.tapCause((cause) =>
            Effect.logWarning(
              `[storage] a file stored for a stopped write could not be removed: ${file.key}`,
              cause
            )
          ),
          // Its request was answered; an owed delete is all that is left to do.
          Effect.ignore
        ),
      { discard: true }
    )
  )

/**
 * Run a write road that stores files on its way to a commit, and remove the
 * files it stored if the write was stopped because its request was answered
 * in its handler's place (`stopOnceAnswered`): the caller was told the request
 * failed, so neither the record nor its files are kept. Every file is under a
 * fresh key, so the removal can name no file of anyone else.
 */
export const removingFilesOfStoppedWrite = <A, E, R>(
  program: Effect.Effect<A, E, R>
): Effect.Effect<A, E, R | StorageService> =>
  Effect.gen(function* () {
    const stored = yield* Ref.make<readonly FileStoredForWrite[]>([])
    const removeIfStopped = Effect.gen(function* () {
      if (!(yield* writeWasStopped)) return
      yield* removeStoredFiles(yield* Ref.get(stored))
    })
    return yield* program.pipe(
      Effect.provideService(FilesStoredForWrite, {
        note: (file) => Ref.update(stored, (files) => [...files, file]),
      }),
      Effect.ensuring(removeIfStopped)
    )
  }).pipe(Effect.withSpan('buckets.remove-files-of-stopped-write'))
