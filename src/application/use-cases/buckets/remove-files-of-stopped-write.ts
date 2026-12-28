/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Exit, Ref } from 'effect'
import {
  FilesStoredForWrite,
  type FileAdmittedForWrite,
  type FileStoredForWrite,
} from '@/application/ports/services/files-stored-for-write'
import { StorageService } from '@/application/ports/services/storage-service'
import { writeWasStopped } from '@/application/ports/services/write-context'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'

/** How many files are removed at once: a submission may have stored a hundred of them. */
const REMOVALS_AT_ONCE = 8

/**
 * Remove each file `stored` names, through the store's own delete: a delete
 * the store cannot make now is owed, and the owed-delete sweep makes it later.
 * A failure is logged with its cause and never fails the request, whose
 * answer is already decided.
 */
const removeStoredFiles = (
  stored: readonly FileStoredForWrite[]
): Effect.Effect<void, never, StorageService | OrganizationBoundary> =>
  Effect.flatMap(StorageService, (storage) =>
    Effect.forEach(
      stored,
      (file) =>
        storage.delete(file.key, file.bucket).pipe(
          Effect.tapCause((cause) =>
            Effect.logWarning(
              `[storage] a file stored for a write that was not kept could not be removed: ${file.key}`,
              cause
            )
          ),
          // The answer of its request is decided; an owed delete is all that is left to do.
          Effect.ignore
        ),
      { concurrency: REMOVALS_AT_ONCE, discard: true }
    )
  )

/** What one write noted: the files it stored, those it may name, and whether it was kept. */
interface WriteNotes {
  readonly stored: readonly FileStoredForWrite[]
  readonly admitted: readonly FileAdmittedForWrite[]
  readonly kept: boolean
}

/** Run `program` noting its files, and remove them once it ended if `isRefused` says so. */
const removingFilesWhen = <A, E, R>(
  program: Effect.Effect<A, E, R>,
  isRefused: (exit: Readonly<Exit.Exit<A, E>>, kept: boolean) => Effect.Effect<boolean>
): Effect.Effect<A, E, R | StorageService | OrganizationBoundary> =>
  Effect.gen(function* () {
    const notes = yield* Ref.make<WriteNotes>({ stored: [], admitted: [], kept: false })
    return yield* program.pipe(
      Effect.provideService(FilesStoredForWrite, {
        note: (file) =>
          Ref.update(notes, (noted) => ({ ...noted, stored: [...noted.stored, file] })),
        noteKept: Ref.update(notes, (noted) => ({ ...noted, kept: true })),
        noted: Effect.map(Ref.get(notes), ({ stored }) => stored),
        noteAdmitted: (files) =>
          Ref.update(notes, (noted) => ({ ...noted, admitted: [...noted.admitted, ...files] })),
        admitted: Effect.map(Ref.get(notes), ({ admitted }) => admitted),
      }),
      Effect.onExit((exit) =>
        Effect.gen(function* () {
          const { stored, kept } = yield* Ref.get(notes)
          if (stored.length > 0 && (yield* isRefused(exit, kept))) yield* removeStoredFiles(stored)
        })
      )
    )
  })

/**
 * Run a write that stores files before it is judged for good (a form's
 * submission or edit, a record's create or update, an automation's record step), and
 * remove the files it stored unless it was kept. What decides is the commit
 * (`noteWriteKeptOnCommit`, which every record write notes as it reports its
 * rows), never the answer: a write turned away after its files were stored (an
 * answer or a row its rule refuses, a value the database refuses, a parent
 * deleted meanwhile, a post the anti-spam field turned away) leaves none of
 * them, and one whose rows were written keeps them whatever a later step does.
 *
 * A run cut short from outside is no refusal, and may have been cut at its
 * very commit: its files are then removed only if its write was stopped
 * because its request was answered in its handler's place (`stopOnceAnswered`).
 * Every file is under a fresh key, so the removal can name no file of anyone else.
 */
export const removingFilesOfRefusedWrite = <A, E, R>(
  program: Effect.Effect<A, E, R>
): Effect.Effect<A, E, R | StorageService | OrganizationBoundary> =>
  removingFilesWhen(program, (exit, kept) => {
    if (kept) return Effect.succeed(false)
    return Exit.hasInterrupts(exit) ? writeWasStopped : Effect.succeed(true)
  }).pipe(Effect.withSpan('buckets.remove-files-of-refused-write'))

/**
 * Run a write that is undone whole when a later step of it fails (an
 * organisation opened with its record), and remove the files it stored unless
 * it `wrote`. Its record's commit does not decide, since that record is taken
 * back with the rest: a refusal, a failure and a stopped request all leave no
 * file behind.
 */
export const removingFilesUnlessWritten = <A, E, R>(
  program: Effect.Effect<A, E, R>,
  wrote: (outcome: A) => boolean
): Effect.Effect<A, E, R | StorageService | OrganizationBoundary> =>
  removingFilesWhen(program, (exit) =>
    Effect.succeed(!(Exit.isSuccess(exit) && wrote(exit.value)))
  ).pipe(Effect.withSpan('buckets.remove-files-unless-written'))
