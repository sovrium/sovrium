/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { besideRecordsOf } from '@/application/use-cases/tables/caller-reach'
import {
  listCommentFiles,
  storeCommentFiles,
  type CommentAttachmentRefused,
  type IncomingCommentFile,
} from '@/application/use-cases/tables/comment-attachment-programs'
import { writeOwnerGoneIn } from '@/domain/errors/organization-erasing-error'
import { ApiErrorCode } from '@/domain/models/api/error'
import { MAX_COMMENT_ATTACHMENTS } from '@/domain/models/api/tables/comments'
import { logError } from '@/infrastructure/logging/logger'
import { errorBody } from '@/presentation/api/runtime/auth-helpers'
import { readUploadedBytes } from '@/presentation/api/runtime/multipart-file'
import { toErrorResponse } from '@/presentation/api/runtime/run-effect'
import { SpooledFormFile } from '@/presentation/api/runtime/spooled-form-file'
import type {
  CommentAttachmentRecord,
  NewCommentAttachment,
} from '@/application/ports/repositories/comment-attachment-repository'
import type { FormBodyRead } from '@/presentation/api/runtime/streamed-multipart-body'
import type { Context } from 'hono'

/**
 * A comment's files on the wire: refusing a post's files, storing them, and
 * listing each comment's files with the address it downloads from.
 */

/** A file of a comment, as every answer carrying the comment lists it. */
export interface CommentAttachmentWire {
  readonly id: string
  readonly name: string
  readonly type: string
  readonly size: number
  readonly url: string
}

/** Where the comments of a record live: the table's name and the record's id. */
export interface CommentThreadAddress {
  readonly tableName: string
  readonly recordId: string
}

/** The address a comment's file downloads from, under the comment's own route. */
const attachmentUrl = (
  thread: CommentThreadAddress,
  record: Pick<CommentAttachmentRecord, 'commentId' | 'id'>
): string =>
  `/api/tables/${encodeURIComponent(thread.tableName)}/records/${encodeURIComponent(thread.recordId)}/comments/${encodeURIComponent(record.commentId)}/attachments/${encodeURIComponent(record.id)}`

/** One file, as the wire lists it. */
export const toAttachmentWire = (
  thread: CommentThreadAddress,
  record: Omit<CommentAttachmentRecord, 'userId' | 'storageKey' | 'position'>
): CommentAttachmentWire => ({
  id: record.id,
  name: record.name,
  type: record.type,
  size: record.size,
  url: attachmentUrl(thread, record),
})

/** `{ attachments }` for a comment that has files, nothing for one that has none. */
export const attachmentsField = (
  attachments: readonly CommentAttachmentWire[]
): { readonly attachments?: readonly CommentAttachmentWire[] } =>
  attachments.length === 0 ? {} : { attachments }

/** The files a freshly written comment holds, in the order attached. */
export const storedAttachmentsOf = (
  thread: CommentThreadAddress,
  commentId: string,
  stored: readonly NewCommentAttachment[]
): readonly CommentAttachmentWire[] =>
  stored.map((file) => toAttachmentWire(thread, { ...file, commentId }))

/**
 * Each comment of a page with its files, read in one query for the page. A
 * comment with none is left as it is.
 */
export const withCommentAttachments = <C extends { readonly id: string }>(
  thread: CommentThreadAddress,
  comments: readonly C[]
) =>
  Effect.map(listCommentFiles(comments.map((comment) => comment.id)), (records) =>
    comments.map((comment) => ({
      ...comment,
      ...attachmentsField(
        records
          .filter((record) => record.commentId === comment.id)
          .map((record) => toAttachmentWire(thread, record))
      ),
    }))
  )

/**
 * Each posted file, with its name and declared type: a spooled file by the
 * sample of its two ends and its spool, never read whole; any other (a post
 * within the API's body limit) read whole.
 */
const readCommentFiles = (files: readonly File[]) =>
  Effect.forEach(files, (file) =>
    file instanceof SpooledFormFile
      ? Effect.succeed<IncomingCommentFile>({
          name: file.name,
          declaredType: file.type,
          bytes: file.sample,
          content: file.content,
        })
      : Effect.map(readUploadedBytes(file), (bytes): IncomingCommentFile => ({
          name: file.name,
          declaredType: file.type,
          bytes,
          content: bytes,
        }))
  )

const badRequest = (c: Context, error: string): Response =>
  c.json(errorBody({ error, code: ApiErrorCode.VALIDATION_ERROR }), 400)

/**
 * The refusal of a post's files before anything is judged or stored: a guest
 * attaches nothing, and a comment carries at most {@link MAX_COMMENT_ATTACHMENTS}.
 * Her text is never stored without them.
 */
export const refuseCommentFiles = (
  c: Context,
  files: readonly File[],
  isAuthenticated: boolean
): Response | undefined => {
  if (files.length === 0) return undefined
  if (!isAuthenticated) return badRequest(c, 'Sign in to attach files to a comment.')
  return files.length > MAX_COMMENT_ATTACHMENTS
    ? badRequest(c, `A comment can carry at most ${MAX_COMMENT_ATTACHMENTS} files.`)
    : undefined
}

/** When a post refused for the uploads in progress may be sent again, in seconds. */
const UPLOADS_RETRY_AFTER_SECONDS = '5'

/**
 * A post stopped while it arrived, nothing of it kept: a file past the
 * instance's cap (`413`), files past the storage quota (`507`), too many
 * uploads in progress from the address (`429`) or on the server (`503`), both
 * saying when to come back, more files than a comment takes (`400`), or text
 * or a whole body past what a post carries (`413`).
 */
export const respondStoppedCommentPost = (
  c: Context,
  stop: Exclude<FormBodyRead, { readonly kind: 'read' | 'unreadable' }>,
  cap: number | undefined
): Response => {
  const [status, error, code] = stoppedAnswerOf(stop, cap)
  const answered = c.json(errorBody({ error, code }), status)
  if (stop.kind === 'refused') answered.headers.set('Retry-After', UPLOADS_RETRY_AFTER_SECONDS)
  return answered
}

/** The status, words and code a stopped post is answered with. */
const stoppedAnswerOf = (
  stop: Exclude<FormBodyRead, { readonly kind: 'read' | 'unreadable' }>,
  cap: number | undefined
): readonly [400 | 413 | 429 | 503 | 507, string, ApiErrorCode] => {
  switch (stop.kind) {
    case 'too-large':
      return [
        413,
        `A file exceeds the limit of ${String(cap)} bytes a comment file may have.`,
        ApiErrorCode.PAYLOAD_TOO_LARGE,
      ]
    case 'quota':
      return [507, 'There is no room left to store these files', ApiErrorCode.QUOTA_EXCEEDED]
    case 'too-many-files':
      return [
        400,
        `A comment can carry at most ${MAX_COMMENT_ATTACHMENTS} files.`,
        ApiErrorCode.VALIDATION_ERROR,
      ]
    case 'body-too-large':
      return [
        413,
        'The post is larger than a comment and its files may be.',
        ApiErrorCode.PAYLOAD_TOO_LARGE,
      ]
    case 'text-too-large':
      return [413, 'The comment is longer than a post may carry.', ApiErrorCode.PAYLOAD_TOO_LARGE]
    case 'refused':
      return stop.refusal === 'spool-full'
        ? [
            503,
            'The server is receiving other uploads. Try again shortly.',
            ApiErrorCode.SERVICE_UNAVAILABLE,
          ]
        : [
            429,
            'Too many uploads are in progress from this address. Try again shortly.',
            ApiErrorCode.RATE_LIMITED,
          ]
  }
}

const refusedResponse = (c: Context, refused: CommentAttachmentRefused): Response => {
  if (refused.reason === 'too-large') {
    return c.json(errorBody({ error: refused.message, code: ApiErrorCode.PAYLOAD_TOO_LARGE }), 413)
  }
  if (refused.reason === 'quota-exceeded') {
    return c.json(errorBody({ error: refused.message, code: ApiErrorCode.QUOTA_EXCEEDED }), 507)
  }
  return badRequest(c, refused.message)
}

/**
 * Judge and store a post's files for `userId`, answering the rows the comment
 * is written with, or the refusal. Nothing is stored for a refused file.
 */
export const storeCommentPostFiles = (
  c: Context,
  userId: string,
  post: { readonly table: { readonly name: string }; readonly files: readonly File[] }
) =>
  Effect.gen(function* () {
    const { table, files } = post
    if (files.length === 0) return [] as readonly NewCommentAttachment[]
    const stored = yield* readCommentFiles(files).pipe(
      Effect.flatMap((incoming) => storeCommentFiles({ userId, files: incoming })),
      // Filed with the organisation the comment is.
      besideRecordsOf(table.name),
      Effect.result
    )
    if (stored._tag === 'Success') return stored.success
    const { failure } = stored
    if (failure._tag === 'CommentAttachmentRefused') return refusedResponse(c, failure)
    if (writeOwnerGoneIn(failure)) return toErrorResponse(c, failure)
    logError('[comments] storing a comment file failed', failure)
    return c.json(
      errorBody({ error: 'The files could not be stored.', code: ApiErrorCode.STORAGE_ERROR }),
      500
    )
  })
