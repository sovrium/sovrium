/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  computeCommentActionClasses,
  computeCommentEmptyClasses,
  computeCommentPagerClasses,
  computeCommentSignedOutClasses,
} from '@/presentation/design/comments-default-classes'
import { CommentGuestForm } from './comment-guest-form'
import { NumberedPagination } from './comment-thread-controls'
import { CommentThreadForm } from './comment-thread-form'
import { CommentList } from './comment-thread-list'
import type { CommentThreadIslandProps } from './comment-thread-types'
import type { CommentThreadState } from './use-comment-thread'
import type { ReactElement } from 'react'

/**
 * The three regions of a comment thread below its sort bar: the comments (or
 * the empty note), the pager, and the composer (or the sign-in prompt). Each
 * draws one state of {@link CommentThreadState} and owns none.
 */

/** The comments, or the empty note when there are none to show. */
export function CommentThreadBody({
  thread,
  props,
}: {
  readonly thread: CommentThreadState
  readonly props: CommentThreadIslandProps
}): ReactElement | undefined {
  const { editMutation, deleteMutation, replyMutation } = thread.mutations
  if (thread.visible.length === 0) {
    if (props.hideEmptyText === true) return undefined
    return (
      <p
        data-comments-empty-state=""
        className={computeCommentEmptyClasses()}
      >
        {props.emptyText}
      </p>
    )
  }
  return (
    <>
      {thread.hasOlder && <ScrollSentinel thread={thread} />}
      <CommentList
        comments={thread.visible}
        currentUserId={props.currentUserId}
        mayWrite={props.canComment !== false}
        currentUserIsAdmin={props.currentUserIsAdmin}
        threading={props.threading === true}
        isSaving={editMutation.isPending}
        isDeleting={deleteMutation.isPending}
        isReplying={replyMutation.isPending}
        onSaveEdit={(commentId, content) =>
          editMutation.mutateAsync({ commentId, content }).then(() => undefined)
        }
        onConfirmDelete={(commentId) => deleteMutation.mutateAsync(commentId).then(() => undefined)}
        onSubmitReply={(parentCommentId, content) =>
          replyMutation.mutateAsync({ parentCommentId, content }).then(() => undefined)
        }
      />
    </>
  )
}

/**
 * The mark whose arrival in view asks for the next page: below the list for a
 * newest-first thread, above it for an upward one, where the older comments are.
 */
function ScrollSentinel({ thread }: { readonly thread: CommentThreadState }): ReactElement {
  return (
    <div
      ref={thread.sentinelRef}
      data-comments-sentinel=""
      aria-hidden="true"
      className={computeCommentPagerClasses()}
    />
  )
}

/**
 * The pager. For `loadMore` it is THE SENTINEL alone: reaching the last row is
 * the reader's request for the next page, so there is no button, because
 * pressing one to continue reading is the interruption the scroll removes.
 * Rendered ONLY while there is more to fetch, so an exhausted thread has
 * nothing left to observe — "the end of the list" and "stop asking" are one
 * state rather than two that could disagree. It sits after the list and before
 * the form, which is where the older end of the thread is.
 */
export function CommentThreadPager({
  thread,
  paginationStyle,
}: {
  readonly thread: CommentThreadState
  readonly paginationStyle: CommentThreadIslandProps['paginationStyle']
}): ReactElement | undefined {
  const { pagination } = thread
  if (paginationStyle === 'loadMore' && !thread.upward && pagination?.hasMore === true) {
    return <ScrollSentinel thread={thread} />
  }
  if (paginationStyle !== 'numbered' || pagination === undefined) return undefined
  return (
    <div className={computeCommentPagerClasses()}>
      <NumberedPagination
        total={pagination.total}
        limit={pagination.limit}
        offset={pagination.offset}
        onSelect={thread.goToOffset}
      />
    </div>
  )
}

/**
 * The composer for a signed-in reader who may write; nothing for one who may
 * not; the guest form for a signed-out reader where the table takes guest
 * comments; a link to the app's sign-in page for any other signed-out reader.
 */
export function CommentThreadComposer({
  thread,
  props,
}: {
  readonly thread: CommentThreadState
  readonly props: CommentThreadIslandProps
}): ReactElement | undefined {
  const { createMutation } = thread.mutations
  const signedIn = Boolean(props.currentUserId) || props.signedIn === true
  if (signedIn && props.canComment === false) return undefined
  if (signedIn) {
    return (
      <CommentThreadForm
        placeholder={props.placeholder}
        initialText={props.initialValues?.['content']}
        isSubmitting={createMutation.isPending}
        onSubmit={(content) => createMutation.mutateAsync({ content }).then(() => undefined)}
      />
    )
  }
  if (props.guestForm !== undefined) {
    return (
      <CommentGuestForm
        form={props.guestForm}
        placeholder={props.placeholder}
        values={props.initialValues}
        isSubmitting={createMutation.isPending}
        onSubmit={(content, guest) => createMutation.mutateAsync({ content, guest })}
      />
    )
  }
  const { signIn } = props
  return signIn === undefined ? undefined : (
    <p className={computeCommentSignedOutClasses()}>
      <a
        href={signIn.href}
        className={computeCommentActionClasses()}
      >
        {signIn.label}
      </a>
    </p>
  )
}
