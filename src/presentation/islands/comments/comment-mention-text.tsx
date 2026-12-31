/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { lazy, Suspense, type ReactElement, type ReactNode } from 'react'
import { computeCommentTextClasses } from '@/presentation/design/comments-default-classes'
import type { CommentRecord } from './comment-thread-types'

/** A comment's files, drawn by a chunk of their own: a thread without files loads none of it. */
const CommentAttachments = lazy(() => import('./comment-attachments'))

/**
 * A comment's text: the formatted text the server rendered from its Markdown,
 * mentions named for this reader, through the one sanitizer (`contentHtml`).
 * The thread parses no markup of its own; where no formatted text came, the
 * content is drawn as plain text. `after` follows the text (the edited mark),
 * then come the comment's files.
 */
export function CommentBodyText({
  comment,
  after,
}: {
  readonly comment: CommentRecord
  readonly after?: ReactNode
}): ReactElement {
  return (
    <div className={computeCommentTextClasses()}>
      {comment.contentHtml === undefined ? (
        <p>{comment.content}</p>
      ) : (
        <div
          // eslint-disable-next-line sovrium/require-sanitized-html, react-perf/jsx-no-new-object-as-prop -- markup is the server's `sanitizeRichTextHTML` output (the comment profile), carried as `contentHtml`; the browser does not ship the sanitizer
          dangerouslySetInnerHTML={{ __html: comment.contentHtml }}
        />
      )}
      {after}
      {comment.attachments?.length ? (
        <Suspense>
          <CommentAttachments files={comment.attachments} />
        </Suspense>
      ) : undefined}
    </div>
  )
}
