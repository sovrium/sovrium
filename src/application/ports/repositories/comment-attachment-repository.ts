/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context } from 'effect'
import type { DatabaseError } from '@/domain/errors'
import type { Effect } from 'effect'

/**
 * A file attached to a comment, as its row records it. The bytes sit in the
 * storage catalogue under `storageKey`, bound to no bucket, with `userId` (the
 * comment's author) as uploader; `type` is the media type the content was
 * judged to be when it was stored, which the file is served as.
 */
export interface CommentAttachmentRecord {
  readonly id: string
  readonly commentId: string
  /** Who sent it; nobody once a sample account went with `sovrium seed --remove`. */
  readonly userId: string | null
  readonly storageKey: string
  readonly name: string
  readonly type: string
  readonly size: number
  readonly position: number
}

/**
 * A file stored for a comment that is not written yet: the row the comment's
 * insert writes beside it, in the same transaction (`CommentRepository.create`).
 */
export type NewCommentAttachment = Omit<
  CommentAttachmentRecord,
  'commentId' | 'position' | 'userId'
> & { readonly userId: string }

/**
 * The files of comments. A comment and its files are written together by
 * `CommentRepository.create`; this port reads them and removes them.
 */
export class CommentAttachmentRepository extends Context.Service<
  CommentAttachmentRepository,
  {
    /** The files of `commentIds`, each comment's in the order attached: one read for a page. */
    readonly listForComments: (
      commentIds: readonly string[]
    ) => Effect.Effect<readonly CommentAttachmentRecord[], DatabaseError>
    /** One file of one comment, or `undefined` when that comment holds no file by that id. */
    readonly find: (input: {
      readonly commentId: string
      readonly attachmentId: string
    }) => Effect.Effect<CommentAttachmentRecord | undefined, DatabaseError>
    /** Delete the rows of a comment's files; answers the rows deleted. */
    readonly deleteForComment: (
      commentId: string
    ) => Effect.Effect<readonly CommentAttachmentRecord[], DatabaseError>
  }
>()('CommentAttachmentRepository') {}
