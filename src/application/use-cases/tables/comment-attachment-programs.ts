/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The files of a comment: stored before the comment is written, read back for
 * whoever may read the comment, and deleted with it.
 *
 * A file is held to the instance's rules, as a form's upload is: its name, the
 * size cap (`STORAGE_MAX_FILE_SIZE`), the storage quota, and the type its
 * CONTENT is judged to be, which it is stored and served as whatever its name
 * says. Every file is judged before the first is stored, so a refused post
 * stores nothing. The bytes go in the storage catalogue bound to no bucket, with
 * the author as uploader (what account erasure removes a person's files by),
 * under a key no bucket route serves (`COMMENT_ATTACHMENT_KEY_PREFIX`).
 */

import { Data, Effect } from 'effect'
import {
  CommentAttachmentRepository,
  type CommentAttachmentRecord,
  type NewCommentAttachment,
} from '@/application/ports/repositories/comment-attachment-repository'
import { CommentRepository } from '@/application/ports/repositories/comment-repository'
import { ImageTransformService } from '@/application/ports/services/image-transform-service'
import { ProcessEnv, type ProcessEnvShape } from '@/application/ports/services/process-env'
import {
  StorageService,
  UNATTRIBUTED_BUCKET,
  type StorageError,
  type UploadContent,
} from '@/application/ports/services/storage-service'
import { checkStorageQuota } from '@/application/use-cases/buckets/bucket-file-programs'
import { keepImageVariant, readImageVariant } from '@/application/use-cases/buckets/image-variants'
import { readRecordedFile } from '@/application/use-cases/buckets/recorded-file-read'
import { checkUnbucketedUploadShape } from '@/application/use-cases/buckets/upload-policy'
import { pictureDimensions } from '@/domain/kernel/identity/picture-dimensions'
import { COMMENT_ATTACHMENT_KEY_PREFIX } from '@/domain/kernel/identity/storage-key'
import { judgeUpload } from '@/domain/kernel/identity/upload-claims'
import { buildTransformCacheKey } from '@/domain/models/app/buckets/image-transform-cache-key'
import {
  belongsToAddress,
  type CommentAddress,
} from '@/domain/models/app/tables/comment-address-service'
import { isUnusableFileName } from '@/domain/models/app/tables/comment-file-name-validation'
import { logError } from '@/infrastructure/logging/logger'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { ImageVariantCache } from '@/application/ports/services/image-variant-cache'
import type { OrganizationBoundary } from '@/application/ports/services/organization-boundary'
import type { DatabaseError } from '@/domain/errors'
import type { ByteSample } from '@/domain/kernel/identity/attachment-content-type'

/** A file of a post the server will not store, and why: nothing of the post is stored. */
export class CommentAttachmentRefused extends Data.TaggedError('CommentAttachmentRefused')<{
  readonly reason: 'too-large' | 'invalid' | 'quota-exceeded'
  readonly message: string
}> {}

/** A file as it arrived with a post, before any judgement. */
export interface IncomingCommentFile {
  readonly name: string
  /** The type the uploader declared: it only names a text type, never decides a family. */
  readonly declaredType: string
  /**
   * What the content judge reads: the whole file, or the sample of its two ends
   * a spooled file carries; either way `bytes.length` is its size.
   */
  readonly bytes: Uint8Array | ByteSample
  /** What the store reads: the bytes, or the spool the file waits in. */
  readonly content: UploadContent
}

/** A file the rules admitted, with the type it is stored as. */
interface AdmittedCommentFile extends IncomingCommentFile {
  readonly type: string
}

/** One file judged by the instance's rules: its name and size, then its content. */
const admitOne = (
  file: IncomingCommentFile,
  env: ProcessEnvShape
): Effect.Effect<AdmittedCommentFile, CommentAttachmentRefused> => {
  if (isUnusableFileName(file.name)) {
    return Effect.fail(
      new CommentAttachmentRefused({ reason: 'invalid', message: 'A file needs a usable name.' })
    )
  }
  const shape = checkUnbucketedUploadShape({ name: file.name, size: file.bytes.length }, env)
  if (shape !== undefined) {
    return Effect.fail(
      new CommentAttachmentRefused({
        reason: shape.reason === 'file-too-large' ? 'too-large' : 'invalid',
        message: `${file.name}: ${shape.message}`,
      })
    )
  }
  const verdict = judgeUpload(file.bytes, { name: file.name, mimeType: file.declaredType }, 'name')
  return Effect.succeed({ ...file, type: verdict.stored })
}

/** Remove stored objects; one already gone is not a failure. */
const deleteStoredObjects = (keys: readonly string[]) =>
  Effect.gen(function* () {
    const storage = yield* StorageService
    yield* Effect.forEach(keys, (key) => storage['delete'](key, UNATTRIBUTED_BUCKET), {
      concurrency: 1,
      discard: true,
    })
  })

/**
 * {@link deleteStoredObjects}, total: a failure is logged and left. The object
 * still names its uploader in the storage catalogue, so erasing the account
 * removes it, and no route serves a file whose comment is gone.
 */
export const removeStoredCommentFiles = (
  keys: readonly string[]
): Effect.Effect<void, never, StorageService | OrganizationBoundary> =>
  deleteStoredObjects(keys).pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => logError('[comments] could not delete a comment file', cause))
    ),
    // effect-swallow: logged above; the catalogue row still names the uploader, so account erasure removes the object, and no route serves it once its comment is gone
    Effect.ignoreCause,
    Effect.withSpan('tables.remove-stored-comment-files')
  )

/**
 * The row a file is written with. Its key carries no part of its name (the
 * name lives in the row, and in the catalogue it is recorded under).
 */
const rowOf = (file: AdmittedCommentFile, userId: string): NewCommentAttachment => {
  const id = crypto.randomUUID()
  const { name, type } = file
  return {
    id,
    userId,
    storageKey: `${COMMENT_ATTACHMENT_KEY_PREFIX}${id}`,
    name,
    type,
    size: file.bytes.length,
  }
}

/**
 * Judge every file of a post, then store them, and answer the rows the
 * comment's insert writes beside it. A refusal stores nothing; a store that
 * fails part-way takes back what it stored before failing.
 */
export const storeCommentFiles = (input: {
  readonly userId: string
  readonly files: readonly IncomingCommentFile[]
}): Effect.Effect<
  readonly NewCommentAttachment[],
  CommentAttachmentRefused | StorageError,
  StorageService | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const env = yield* ProcessEnv
    const admitted = yield* Effect.forEach(input.files, (file) => admitOne(file, env))
    const total = admitted.reduce((sum, file) => sum + file.bytes.length, 0)
    const quota = yield* checkStorageQuota(total)
    if (quota.kind === 'exceeded') {
      return yield* new CommentAttachmentRefused({
        reason: 'quota-exceeded',
        message: 'There is no room left to store these files',
      })
    }
    const rows = admitted.map((file) => rowOf(file, input.userId))
    const storage = yield* StorageService
    const results = yield* Effect.forEach(
      rows,
      (row, index) =>
        Effect.result(
          storage.upload(row.storageKey, admitted[index]!.content, row.type, {
            bucket: UNATTRIBUTED_BUCKET,
            uploadedById: input.userId,
            filename: row.name,
          })
        ),
      { concurrency: 1 }
    )
    const failure = results.find((result) => result._tag === 'Failure')
    if (failure !== undefined && failure._tag === 'Failure') {
      yield* removeStoredCommentFiles(
        rows.filter((_, index) => results[index]?._tag === 'Success').map((row) => row.storageKey)
      )
      return yield* failure.failure
    }
    return rows
  }).pipe(Effect.withSpan('tables.store-comment-files'))

/** The files of `commentIds`, each comment's in the order attached. */
export const listCommentFiles = (
  commentIds: readonly string[]
): Effect.Effect<readonly CommentAttachmentRecord[], DatabaseError, CommentAttachmentRepository> =>
  Effect.gen(function* () {
    if (commentIds.length === 0) return []
    return yield* (yield* CommentAttachmentRepository).listForComments(commentIds)
  }).pipe(Effect.withSpan('tables.list-comment-files'))

/** A comment image's one thumbnail width: what the thread draws it at. */
const THUMBNAIL_WIDTH = 480

/** A file of a comment, ready to be served: its bytes and the type they are in. */
export interface ServedCommentFile {
  readonly record: CommentAttachmentRecord
  readonly bytes: Uint8Array
  readonly type: string
}

/** Whether a stored type is a raster image the transform reads (never an SVG). */
const isRasterImage = (type: string): boolean =>
  type.startsWith('image/') && type !== 'image/svg+xml'

/**
 * An image's one thumbnail: {@link THUMBNAIL_WIDTH} wide, never wider than the
 * image its header declares, served as WebP. It is kept as a bucket's image
 * variants are, keyed by the file's storage key, so it is computed once and
 * forgotten with the file. An image the transform cannot read is served as stored.
 */
const thumbnailOf = (record: CommentAttachmentRecord) =>
  Effect.gen(function* () {
    const transform = { fit: 'inside' as const, format: 'webp' as const }
    const cacheKey = buildTransformCacheKey(
      record.storageKey,
      { ...transform, width: THUMBNAIL_WIDTH },
      'webp',
      // No bucket holds a comment's file: its own prefix names the variants' place.
      COMMENT_ATTACHMENT_KEY_PREFIX
    )
    const kept = yield* readImageVariant(cacheKey)
    if (kept !== undefined) return { record, bytes: kept.bytes, type: kept.contentType }
    const bytes = yield* readRecordedFile(record.storageKey, UNATTRIBUTED_BUCKET)
    const declared = pictureDimensions(bytes)?.width ?? THUMBNAIL_WIDTH
    const width = Math.min(THUMBNAIL_WIDTH, declared)
    const thumbnail = yield* (yield* ImageTransformService).negotiateTransform(
      bytes,
      { ...transform, width },
      undefined
    )
    if (!thumbnail.ok) return { record, bytes, type: record.type }
    const type = thumbnail.contentType ?? 'image/webp'
    // Served only by this route, which sends no ETag: the key names the variant.
    yield* keepImageVariant(cacheKey, { bytes: thumbnail.bytes, contentType: type, etag: '' })
    return { record, bytes: thumbnail.bytes, type }
  })

/**
 * One file of a comment the caller may already read, or `undefined` when the
 * comment holds no file by that id. Asking for any `width` answers an image's
 * one thumbnail; a file that is no raster image is served as stored.
 */
export const readCommentFile = (input: {
  readonly commentId: string
  readonly attachmentId: string
  readonly width?: number
}): Effect.Effect<
  ServedCommentFile | undefined,
  DatabaseError | StorageError,
  | CommentAttachmentRepository
  | StorageService
  | OrganizationBoundary
  | ImageTransformService
  | ImageVariantCache
> =>
  Effect.gen(function* () {
    const record = yield* (yield* CommentAttachmentRepository).find(input)
    if (record === undefined) return undefined
    if (input.width !== undefined && isRasterImage(record.type)) return yield* thumbnailOf(record)
    const bytes = yield* readRecordedFile(record.storageKey, UNATTRIBUTED_BUCKET)
    return { record, bytes, type: record.type }
  }).pipe(Effect.withSpan('tables.read-comment-file'))

/**
 * {@link readCommentFile} for a caller the record's comment read gate has
 * already admitted: the comment must be live, written on `address`, and one
 * her thread shows her (published, her own, or any for a moderator), and the
 * record must be there: a record in the trash, or deleted for good, answers no
 * file to anyone, as it answers no comment. Anything else answers `undefined`,
 * as a file that does not exist (S1).
 */
export const readThreadCommentFile = Effect.fn('tables.read-thread-comment-file')(
  function* (input: {
    readonly session: Readonly<UserSession>
    readonly tableName: string
    readonly address: CommentAddress
    readonly commentId: string
    readonly attachmentId: string
    readonly viewerIsAdmin: boolean
    readonly width?: number
  }) {
    const comments = yield* CommentRepository
    const comment = yield* comments.getWithUser(input)
    const shown =
      comment !== undefined &&
      belongsToAddress(comment, input.address) &&
      (comment.status === 'approved' ||
        input.viewerIsAdmin ||
        (comment.userId !== null && comment.userId === input.session.userId))
    if (!shown) return undefined
    const { session, tableName, commentId, attachmentId, width } = input
    // The gate judged who may read the record, not whether it is there: as the single comment does.
    const { recordId } = input.address
    const there = yield* comments.checkRecordExists({ session, tableName, recordId, isAdmin: true })
    if (!there) return undefined
    return yield* readCommentFile({
      commentId,
      attachmentId,
      ...(width === undefined ? {} : { width }),
    })
  }
)

/**
 * Delete a deleted comment's files: their rows, then their catalogue entries
 * and bytes. A store that refuses is logged ({@link removeStoredCommentFiles}):
 * the comment is gone, so no route serves the file.
 */
export const deleteCommentFiles = (
  commentId: string
): Effect.Effect<
  void,
  DatabaseError,
  CommentAttachmentRepository | StorageService | OrganizationBoundary
> =>
  Effect.gen(function* () {
    const deleted = yield* (yield* CommentAttachmentRepository).deleteForComment(commentId)
    yield* removeStoredCommentFiles(deleted.map((record) => record.storageKey))
  }).pipe(Effect.withSpan('tables.delete-comment-files'))
