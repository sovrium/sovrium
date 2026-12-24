/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  attachCommentMentions,
  attachSingleCommentMentions,
  type CommentMention,
  type MentionAudienceScope,
} from '@/application/use-cases/tables/comment-mention-programs'
import {
  DEFAULT_INTERPRETER_LANG,
  INTERPRETER_UI_STRINGS,
} from '@/domain/models/app/languages/interpreter-ui-strings'
import { commentContentHtml } from '@/presentation/render/markdown/comment-markdown'
import { withCommentAttachments } from './comment-attachment-responses'
import type { App } from '@/domain/models/app'

/**
 * Every answer carrying a comment serves its formatted text (`contentHtml`),
 * rendered at read time with its mentions resolved for this reader
 * (`render/markdown/comment-markdown.ts`), and the files it holds.
 */

/** The word a mention nobody may be named by reads as, in the app's default language. */
const unknownUserWord = (app: App): string => {
  const words = INTERPRETER_UI_STRINGS['comments.mention.unknownUser'] ?? {}
  return (
    words[app.languages?.default ?? DEFAULT_INTERPRETER_LANG] ??
    words[DEFAULT_INTERPRETER_LANG] ??
    '@unknown user'
  )
}

/** `comment` with its formatted text. */
const withContentHtml =
  (app: App) =>
  <C extends { readonly content: string; readonly mentions: readonly CommentMention[] }>(
    comment: C
  ): C & { readonly contentHtml: string } => ({
    ...comment,
    contentHtml: commentContentHtml(comment.content, comment.mentions, unknownUserWord(app)),
  })

/** The thread a scope reads: its table's name and its record. */
const threadOf = (scope: MentionAudienceScope) => ({
  tableName: scope.table.name,
  recordId: scope.recordId,
})

/**
 * A page of comments with their mentions resolved for the reader, their
 * formatted text, and their files.
 */
export const attachCommentBodies = <C extends { readonly id: string; readonly content: string }>(
  scope: MentionAudienceScope,
  comments: readonly C[]
) =>
  attachCommentMentions(scope, comments).pipe(
    Effect.map((resolved) => resolved.map(withContentHtml(scope.app))),
    Effect.flatMap((bodies) => withCommentAttachments(threadOf(scope), bodies))
  )

/** One comment, in its `{ comment }` envelope, as {@link attachCommentBodies} serves a page of them. */
export const attachSingleCommentBody = <
  C extends { readonly id: string; readonly content: string },
>(
  scope: MentionAudienceScope,
  envelope: { readonly comment: C }
) =>
  attachSingleCommentMentions(scope, envelope).pipe(
    Effect.flatMap(({ comment }) =>
      withCommentAttachments(threadOf(scope), [withContentHtml(scope.app)(comment)])
    ),
    Effect.map(([comment]) => ({ comment: comment! }))
  )

/** A freshly posted comment, with the mentions its create resolved, and its formatted text. */
export const createdCommentBody = <C extends { readonly content: string }>(
  app: App,
  comment: C,
  mentions: readonly CommentMention[]
) => withContentHtml(app)({ ...comment, mentions })
