/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one way a stored file goes because of something else: a record that let
 * it go, a step that replaced it, a record deleted for good, a run undone. The
 * file goes only when both answers are yes: the person who acted may delete it
 * ({@link mayDeleteStoredFile}), and nothing names it any more, asked while the
 * file is held (`removeFilesUnlessNamed`). Otherwise it stays stored.
 */

import { Array as Arr, Effect, Ref } from 'effect'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { isSignatureNamespaceKey } from '@/domain/models/app/signatures/signature-capture-service'
import { logError } from '@/infrastructure/logging/logger'
import { mayDeleteStoredFile, type JudgedFile } from './stored-file-removal-right'
import type {
  FileReferenceExclusion,
  FileRemoval,
} from '@/application/ports/repositories/tables/table-file-references'
import type { App } from '@/domain/models/app'

/**
 * Whose right a removal asks. `person`: the one who acted, nobody signed in
 * when her id is absent. `nobody`: no person acted on this file, and `because`
 * says what decides instead: the configuration a run follows, the run that
 * stored the file itself, the undo of the write that carried it, or the
 * deletion of the record it belonged to.
 */
export type FileRemovalRight =
  | { readonly asks: 'person'; readonly userId: string | undefined }
  | {
      readonly asks: 'nobody'
      readonly because: 'unattended-run' | 'stored-by-this-run' | 'write-undone' | 'record-deleted'
    }

/** What one act let go, and whose right its removal asks. */
export interface FilesLetGo {
  readonly app: App
  readonly files: readonly JudgedFile[]
  readonly right: FileRemovalRight
  /** The record deleted for good, whose own cells no longer count. */
  readonly except?: FileReferenceExclusion
  /** Forgets the resized and converted variants of a file that is gone. */
  readonly forgetDerivedVariants?: ((key: string) => void) | undefined
}

/**
 * A signature's mark, and a signing request's evidence, leave with their own
 * record, signer or retention, never because a field stopped naming them.
 */
const leavesOnItsOwn = ({ key }: JudgedFile, right: FileRemovalRight): boolean =>
  isSignatureNamespaceKey(key) && !(right.asks === 'nobody' && right.because === 'record-deleted')

/**
 * Run `removals` one after the other, each answering the keys it removed, then
 * delete the bytes of those that went in one pass over them all, once the last
 * removal has committed. The pass runs however the removals ended: one that
 * failed half way leaves no bytes of the files already removed behind.
 */
const settleAfter = <E, R>(removals: readonly Effect.Effect<readonly string[], E, R>[]) =>
  Effect.gen(function* () {
    const repo = yield* TableRepository
    const removed = yield* Ref.make<readonly string[]>([])
    const settle = Ref.get(removed).pipe(
      Effect.flatMap((keys) => (keys.length === 0 ? Effect.void : repo.settleRemovedFiles(keys)))
    )
    yield* Effect.forEach(
      removals,
      (removal) => Effect.tap(removal, (gone) => Ref.update(removed, (keys) => [...keys, ...gone])),
      { discard: true }
    ).pipe(Effect.ensuring(settle))
  })

/** The key of a file that went; none for one that stayed. */
const keyIfRemoved = ({ key }: { readonly key: string }, removal: FileRemoval | undefined) =>
  removal === 'removed' ? [key] : []

/** Remove `files` one at a time, then delete the bytes of those that went ({@link settleAfter}). */
export const removeThenSettle = Effect.fn('buckets.remove-then-settle')(function* <
  F extends { readonly key: string },
  E,
  R,
>(files: readonly F[], remove: (file: F) => Effect.Effect<FileRemoval, E, R>) {
  yield* settleAfter(
    files.map((file) => Effect.map(remove(file), (removal) => keyIfRemoved(file, removal)))
  )
})

/** Remove one file once nothing names it; a file that could not be judged stays, as if named. */
const removeUnlessNamed = (input: FilesLetGo, { key, bucket }: JudgedFile) =>
  Effect.gen(function* () {
    const repo = yield* TableRepository
    const removal = yield* repo.removeFileUnlessNamed(input.app, { key, bucket }, input.except)
    if (removal !== 'named') yield* Effect.sync(() => input.forgetDerivedVariants?.(key))
    return removal
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError('[storage] a file nothing should name any more was not removed', cause, {
          'sovrium.storage.key': key,
        })
      )
    ),
    // effect-swallow: the act that let the file go is done; a file that could not be judged or removed stays stored, logged just above.
    Effect.catchCause(() => Effect.succeed('named' as const))
  )

/** The files of `input` a road may remove at all, whoever acts. */
const removableOf = (input: FilesLetGo): readonly JudgedFile[] =>
  input.files.filter((file) => !leavesOnItsOwn(file, input.right))

/** Remove the files an act let go, one at a time, each kept unless both answers are yes. */
export const removeFilesLetGo = (input: FilesLetGo) =>
  removeThenSettle(removableOf(input), (file) =>
    Effect.gen(function* () {
      const { app, right } = input
      if (right.asks === 'person' && !(yield* mayDeleteStoredFile(app, right.userId, file))) {
        return 'named' as const
      }
      return yield* removeUnlessNamed(input, file)
    })
  ).pipe(Effect.withSpan('buckets.remove-files-let-go'))

/**
 * How many files one transaction removes. It holds the database's one writer on
 * SQLite while every record that could name them is read, so a long list goes a
 * few files at a time, and other writes run in between.
 */
const REMOVED_TOGETHER = 10

/**
 * Remove a few files, asking what names them all at once, and answer the keys
 * that went. When they cannot be judged together each is judged alone, so one
 * that cannot be never keeps the others.
 */
const removeTogether = (input: FilesLetGo, files: readonly JudgedFile[]) => {
  const oneByOne = Effect.forEach(files, (file) =>
    Effect.map(removeUnlessNamed(input, file), (removal) => keyIfRemoved(file, removal))
  ).pipe(Effect.map((keys) => keys.flat()))
  if (files.length === 1) return oneByOne
  return Effect.gen(function* () {
    const repo = yield* TableRepository
    const removals = yield* repo.removeFilesUnlessNamed(input.app, files, input.except)
    yield* Effect.sync(() =>
      files
        .filter((_, index) => removals[index] !== 'named')
        .forEach(({ key }) => input.forgetDerivedVariants?.(key))
    )
    return files.flatMap((file, index) => keyIfRemoved(file, removals[index]))
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() =>
        logError('[storage] files could not be judged together; each is judged alone', cause)
      )
    ),
    // effect-swallow: logged just above, and no file has gone; each is judged again on its own.
    Effect.catchCause(() => oneByOne)
  )
}

/** `files`, one that several fields name counted once. */
const eachOnce = (files: readonly JudgedFile[]): readonly JudgedFile[] =>
  Arr.dedupeWith(files, (a, b) => a.key === b.key && a.bucket === b.bucket)

/**
 * {@link removeFilesLetGo} for a road where no person acted: only what still
 * names them is asked, of a few files at a time.
 */
export const removeFilesNobodyActedOn = (
  input: FilesLetGo & { readonly right: { readonly asks: 'nobody' } }
) =>
  settleAfter(
    Arr.chunksOf(eachOnce(removableOf(input)), REMOVED_TOGETHER).map((files) =>
      removeTogether(input, files)
    )
  ).pipe(Effect.withSpan('buckets.remove-files-nobody-acted-on'))
