/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { useMutation } from '@tanstack/react-query'
import { deleteCommentApi, patchComment, postComment } from './comment-thread-api'
import type { GuestIdentity } from './comment-thread-types'

interface CommentMutationsParams {
  readonly tableName: string
  readonly recordId: string
  /** Forget the pages already loaded — a new comment or reply lands on page one. */
  readonly onListReset: () => void
  /** Read the thread again (`use-thread-follow.ts`). */
  readonly reread: () => void
}

/**
 * The thread's four writes — post, edit, delete and reply — each reading the
 * thread again once it lands; the page's write runtime refreshes its counts.
 */
export function useCommentMutations({
  tableName,
  recordId,
  onListReset,
  reread,
}: CommentMutationsParams) {
  // The counts of the record read their figure again through the write runtime (`comment-thread-api.ts`).
  const invalidateAll = reread

  const createMutation = useMutation({
    mutationFn: (input: { readonly content: string; readonly guest?: GuestIdentity }) =>
      postComment({ tableName, recordId, ...input }),
    onSuccess: () => {
      onListReset()
      invalidateAll()
    },
  })

  const editMutation = useMutation({
    mutationFn: (input: { readonly commentId: string; readonly content: string }) =>
      patchComment({ tableName, recordId, commentId: input.commentId, content: input.content }),
    onSuccess: () => invalidateAll(),
  })

  const deleteMutation = useMutation({
    mutationFn: (commentId: string) => deleteCommentApi({ tableName, recordId, commentId }),
    onSuccess: () => invalidateAll(),
  })

  const replyMutation = useMutation({
    mutationFn: (input: { readonly parentCommentId: string; readonly content: string }) =>
      postComment({
        tableName,
        recordId,
        content: input.content,
        parentCommentId: input.parentCommentId,
      }),
    onSuccess: () => {
      onListReset()
      invalidateAll()
    },
  })

  return { createMutation, editMutation, deleteMutation, replyMutation }
}
