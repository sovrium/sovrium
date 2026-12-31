/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect, Option } from 'effect'
import { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import { ProcessEnv } from '@/application/ports/services/process-env'
import { StorageService, UNATTRIBUTED_BUCKET } from '@/application/ports/services/storage-service'
import {
  isStorageMiss,
  logStorageFailure,
} from '@/application/use-cases/buckets/storage-failure-log'
import { storageKeyCollisionForm } from '@/domain/kernel/identity/storage-key'
import { logError } from '@/infrastructure/logging/logger'
import { decodedHandler, decodeDispatchedAction, type DecodedAction } from '../decoded-handler'
import { forgetRemovedKey, recordOwnCopy } from '../run-written-files'
import { actionAttributes } from '../shared'
import {
  FileCopySettings,
  FileDeleteSettings,
  FileGetMetadataSettings,
  FileListSettings,
  FileMoveSettings,
  FileSignUrlSettings,
} from './settings'
import { signDownloadLink, signUploadLink } from './sign-upload'
import { mimeByExt, readStoredSource, storedReadMessage, uploadArtifactTo } from './support'
import type { ActionOutcome, AutomationContext } from '../shared'
import type { BucketBinding, StorageError } from '@/application/ports/services/storage-service'
import type { Cause } from 'effect'

type Storage = Effect.Success<typeof StorageService>

/**
 * Storage-operation `file:*` action handlers — list / getMetadata / move /
 * copy / delete / signUrl. These complement `file.ts` (upload / download /
 * CSV codecs); kept in a sibling module so neither file outgrows the
 * per-file line cap. Every handler resolves the {@link StorageService} port
 * and never touches a concrete backend (S3 / local / bytea).
 *
 * `move`/`copy` are composed from `download` + `upload` (+ `delete` for move)
 * rather than a backend-native rename so the contract holds uniformly across
 * providers — the bytes survive, the catalog row follows.
 */

/** A failure that callers may swallow via `output.error` (status stays success). */
const softError = (message: string): ActionOutcome => ({
  status: 'success',
  output: { error: message },
})

// ---------------------------------------------------------------------------
// list
// ---------------------------------------------------------------------------

const decodeList = decodeDispatchedAction(FileListSettings)

/**
 * List the keys under the action's `prefix`, keep those `admit` lets through,
 * then apply `limit` to what is left: a limit counts the keys listed, never
 * the keys left out. The `file/list` step (`gatedFileList`) admits every key
 * in a run nobody started, and what its starter may reach in one started by hand.
 * Its settings are decoded first: a list outside them is refused, and lists nothing.
 */
export const listFilesUnder = <R>(
  action: Readonly<Record<string, unknown>>,
  admit: (keys: readonly string[]) => Effect.Effect<readonly string[], never, R>
): Effect.Effect<ActionOutcome, never, StorageService | OrganizationBoundary | R> =>
  Effect.gen(function* () {
    const decoded = decodeList(action)
    if (decoded._tag === 'Failure') return decoded.failure
    const { prefix, limit } = decoded.success.props

    const storage = yield* StorageService
    // effect-swallow: a listing that fails ends the step with a soft error naming the prefix; the cause is logged on the way.
    const listed = yield* Effect.result(
      storage.list(prefix).pipe(
        Effect.tapCause((cause) =>
          Effect.sync(() =>
            logError('[automations] file.list could not list the prefix; the step fails', cause, {
              'sovrium.storage.prefix': prefix,
            })
          )
        )
      )
    )
    if (listed._tag === 'Failure') return softError(`failed to list files under ${prefix}`)

    const admitted = yield* admit(listed.success)
    const keys = limit !== undefined ? admitted.slice(0, limit) : admitted
    return {
      status: 'success',
      output: { files: keys.map((key) => ({ key })) },
    } as const
  }).pipe(
    Effect.withSpan('automations.file-list-admitted', { attributes: actionAttributes(action) })
  )

// ---------------------------------------------------------------------------
// getMetadata
// ---------------------------------------------------------------------------

export const handleFileGetMetadata = decodedHandler(FileGetMetadataSettings, (action) =>
  Effect.gen(function* () {
    const { key } = action.props
    if (!key) return softError('file.getMetadata requires a key')

    const storage = yield* StorageService
    // effect-swallow: every failed read answers "file not found", as the step always has; a failure other than a missing object is logged with its cause.
    const meta = yield* Effect.result(
      storage.getMetadata(key, UNATTRIBUTED_BUCKET).pipe(
        logStorageFailure(
          '[automations] file.getMetadata could not read the catalog; the step fails',
          {
            'sovrium.storage.key': key,
          }
        )
      )
    )
    if (meta._tag === 'Failure') return softError(`file not found: ${key}`)

    // The recorded bucket stays internal: the step output keeps its documented shape.
    const { bucket: _bucket, ...metadata } = meta.success
    return { status: 'success', output: metadata } as const
  }).pipe(
    Effect.withSpan('automations.handle-file-get-metadata', {
      attributes: actionAttributes(action),
    })
  )
)

// ---------------------------------------------------------------------------
// copy / move (download + upload [+ delete])
// ---------------------------------------------------------------------------

/** Log a catalog read that failed for a reason other than a missing row. */
const logCatalogFailure = (key: string, cause: Cause.Cause<StorageError>): void =>
  logError('[automations] file copy could not read the source bucket', cause, {
    'sovrium.storage.key': key,
  })

/**
 * The bucket the catalog records for `key`, or the unattributed opt-out when it
 * records none — or has no row at all (a key written to the object store out of
 * band, which the unattributed download below still reaches).
 *
 * A catalog that could not be read at all falls back the same way, but that is
 * an outage rather than an ordinary answer, so it is reported first: a copy that
 * silently lost its bucket would leave the file out of every bucket's reach with
 * nothing in the log to say why. `report` is the seam a test observes.
 */
export const recordedBucket = (
  storage: Storage,
  key: string,
  report: (key: string, cause: Cause.Cause<StorageError>) => void = logCatalogFailure
): Effect.Effect<BucketBinding, never, OrganizationBoundary> =>
  storage.getMetadata(key, UNATTRIBUTED_BUCKET).pipe(
    Effect.map((meta): BucketBinding => meta.bucket ?? UNATTRIBUTED_BUCKET),
    Effect.tapCause((cause) =>
      isStorageMiss(cause) ? Effect.void : Effect.sync(() => report(key, cause))
    ),
    // effect-swallow: no catalog row is the ordinary case for a key written out of band, and the download that just succeeded proved the store answers; unattributed is the safe binding, and any other failure was logged just above
    Effect.orElseSucceed((): BucketBinding => UNATTRIBUTED_BUCKET),
    Effect.withSpan('automations.file.recorded-bucket')
  )

/**
 * Copy `sourceKey`'s bytes to `destinationKey` via the storage port. Returns
 * the byte count on success, or a {@link softError} `ActionOutcome` on the
 * first failed step (so `move`/`copy` only have to inspect one branch).
 *
 * The destination is written under the SOURCE's recorded bucket: a file held
 * by a bucket stays reachable through that bucket (its API, `ai/transcribe`
 * with `bucket`) after it is copied or moved, instead of falling out of every
 * bucket. An unattributed source stays unattributed, so a copy never exposes
 * a file through a bucket it did not already belong to.
 */
const copyBytes = (
  storage: Storage,
  sourceKey: string,
  destinationKey: string
): Effect.Effect<
  { readonly size: number; readonly bucket: BucketBinding } | ActionOutcome,
  never,
  StorageService | OrganizationBoundary
> =>
  Effect.gen(function* () {
    // The storage port has no copy of its own: the bytes pass through memory, so
    // the read is held to the 100 MiB the `file` actions read.
    const downloaded = yield* Effect.result(readStoredSource(sourceKey))
    if (downloaded._tag === 'Failure') return softError(storedReadMessage(downloaded.failure))
    const bucket = yield* recordedBucket(storage, sourceKey)
    const mime = mimeByExt(destinationKey) ?? mimeByExt(sourceKey) ?? 'application/octet-stream'
    const file = { bytes: downloaded.success, contentType: mime }
    const wrote = yield* uploadArtifactTo(storage, destinationKey, file, bucket)
    if (!wrote) return softError(`failed to write ${destinationKey}`)
    return { size: downloaded.success.length, bucket }
  })

/**
 * Whether `destinationKey` names the very object `sourceKey` does, as the
 * storage host compares keys: equal after Unicode NFC, or a second spelling the
 * host folds onto the stored source (letter case, where it folds it). A store
 * that cannot answer the spelling read is logged and judged on NFC alone.
 */
const sameStoredObject = (storage: Storage, sourceKey: string, destinationKey: string) => {
  const exact = { caseInsensitive: false }
  if (
    storageKeyCollisionForm(sourceKey, exact) === storageKeyCollisionForm(destinationKey, exact)
  ) {
    return Effect.succeed(true)
  }
  return storage.findOtherSpelling(destinationKey).pipe(
    Effect.map((other) => Option.isSome(other) && other.value.key === sourceKey),
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[automations] a move could not compare its two keys', cause))
    ),
    // effect-swallow: the copy below then reads and writes through the same store, which refuses a second spelling itself; logged just above.
    Effect.orElseSucceed(() => false)
  )
}

/**
 * Copy (or move) one stored file onto another key. In a run started by hand
 * the gates (`gated-file-operator.ts`) have already refused a destination this run
 * did not write; the file written here is recorded as the run's own, in the
 * bucket it lands in, so a later step of the same run may use or replace it.
 */
const copyOrMove = (
  action: DecodedAction<typeof FileCopySettings> | DecodedAction<typeof FileMoveSettings>,
  automation: AutomationContext,
  deleteSource: boolean
): Effect.Effect<ActionOutcome, never, StorageService | OrganizationBoundary> =>
  Effect.gen(function* () {
    const { sourceKey, destinationKey } = action.props
    if (!sourceKey || !destinationKey) {
      return softError(
        `file.${deleteSource ? 'move' : 'copy'} requires sourceKey and destinationKey`
      )
    }

    const storage = yield* StorageService
    // A move onto its own key would copy the file onto itself, then remove it.
    if (deleteSource && (yield* sameStoredObject(storage, sourceKey, destinationKey))) {
      return softError('file.move destinationKey must differ from sourceKey')
    }
    const copied = yield* copyBytes(storage, sourceKey, destinationKey)
    if ('status' in copied) return copied
    const { bucket } = copied
    yield* Effect.sync(() =>
      recordOwnCopy(automation.writtenFiles, { bucket, sourceKey, destinationKey })
    )

    if (deleteSource) {
      // effect-swallow: a source that cannot be removed fails the step with a soft error naming it; the copy stands, and the cause is logged.
      const removed = yield* Effect.result(
        storage.delete(sourceKey, UNATTRIBUTED_BUCKET).pipe(
          logStorageFailure('[automations] file.move could not remove its source; the step fails', {
            'sovrium.storage.key': sourceKey,
          })
        )
      )
      if (removed._tag === 'Failure') return softError(`failed to remove source ${sourceKey}`)
      // The run moved its file away: the key it left is no longer its own.
      yield* Effect.sync(() => forgetRemovedKey(automation, sourceKey))
    }

    const base = { key: destinationKey, destinationKey, sourceKey, size: copied.size }
    return {
      status: 'success',
      output: deleteSource ? { ...base, moved: true } : { ...base, copied: true },
    } as const
  })

export const handleFileCopy = decodedHandler(FileCopySettings, (action, _app, automation) =>
  copyOrMove(action, automation, false)
)

export const handleFileMove = decodedHandler(FileMoveSettings, (action, _app, automation) =>
  copyOrMove(action, automation, true)
)

// ---------------------------------------------------------------------------
// delete
// ---------------------------------------------------------------------------

export const handleFileDelete = decodedHandler(FileDeleteSettings, (action, _app, automation) =>
  Effect.gen(function* () {
    const { key } = action.props
    if (!key) return { status: 'failure', error: 'file.delete requires a key' } as const

    const storage = yield* StorageService
    // effect-swallow: every failed delete answers "file not found", as the step always has; a failure other than a missing object is logged with its cause.
    const removed = yield* Effect.result(
      storage.delete(key, UNATTRIBUTED_BUCKET).pipe(
        logStorageFailure('[automations] file.delete could not delete the file; the step fails', {
          'sovrium.storage.key': key,
        })
      )
    )
    if (removed._tag === 'Failure') {
      return { status: 'failure', error: `file not found: ${key}` } as const
    }
    // A key the run deleted is no longer its own; a delete that failed forgets nothing.
    yield* Effect.sync(() => forgetRemovedKey(automation, key))
    return { status: 'success', output: { deleted: true, key } } as const
  }).pipe(
    Effect.withSpan('automations.handle-file-delete', { attributes: actionAttributes(action) })
  )
)

// ---------------------------------------------------------------------------
// signUrl
// ---------------------------------------------------------------------------

/**
 * Whether the run may hand out a link to `key`. A link opens for whoever holds
 * it, so in an app serving customer organisations the file must be one the run
 * reads itself. Any other app links the key as it is.
 */
const mayBeLinked = (storage: Storage, key: string) =>
  Effect.flatMap(OrganizationBoundary, (reach) =>
    reach.kind === 'neutral'
      ? Effect.succeed(true)
      : storage.statObject(key).pipe(
          Effect.as(true),
          Effect.tapCause((cause) =>
            isStorageMiss(cause) ? Effect.void : Effect.sync(() => logCatalogFailure(key, cause))
          ),
          // effect-swallow: a file the run cannot read gets no link; a failure other than a missing file is logged just above.
          Effect.orElseSucceed(() => false)
        )
  )

/**
 * Both links are Sovrium's own, served by the app on every storage provider. A
 * download link names the key ({@link signDownloadLink}). An upload link is
 * Sovrium's signed upload into the `system` bucket ({@link signUploadLink}), so
 * every rule of that road — catalogue, type, size, never over a stored key —
 * holds for what lands through it.
 */
export const handleFileSignUrl = decodedHandler(FileSignUrlSettings, (action, app) =>
  Effect.gen(function* () {
    const { key, contentType, operation } = action.props
    if (!key) return softError('file.signUrl requires a key')
    const expiresIn = action.props.expiresIn ?? 3600

    const storage = yield* StorageService
    if (operation !== 'upload') {
      if (!(yield* mayBeLinked(storage, key))) return softError(`failed to sign url for ${key}`)
      return signDownloadLink(key, expiresIn, yield* ProcessEnv)
    }
    return yield* signUploadLink(storage, app, { key, expiresIn, contentType })
  }).pipe(
    Effect.withSpan('automations.handle-file-sign-url', { attributes: actionAttributes(action) })
  )
)
