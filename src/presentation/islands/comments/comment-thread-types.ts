/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Wire types shared by the comment-thread island and its helper files.
 *
 * These mirror the `comment-programs.ts` `formatCommentsList` response shape
 * (see `src/application/use-cases/tables/comment-programs.ts`); duplication is
 * acceptable here because the presentation layer cannot import application
 * types directly (layer boundary).
 */

import type { CommentGuestFieldsWords } from '@/presentation/design/comment-guest-fields'

export interface CommentUser {
  readonly id: string
  readonly name?: string
  readonly email?: string
  readonly image?: string | null
}

export interface CommentRecord {
  readonly id: string
  readonly tableId: string
  readonly recordId: string
  readonly userId: string | null
  /**
   * `null` for top-level comments, otherwise the id of the parent comment
   * (single-level threading per US-PAGES-SOCIAL-PUBLIC-COMMENTS-002).
   */
  readonly parentCommentId: string | null
  readonly content: string
  /** The content as the server's sanitised formatted text, mentions named for this reader. */
  readonly contentHtml?: string
  readonly createdAt: string
  readonly updatedAt: string
  readonly user?: CommentUser
  /**
   * Guest display name (APP-PAGES-PUBLIC-COMMENTS-006). Present only for
   * unauthenticated guest comments (`userId: null`); the author label falls
   * back to this before `user?.name`. `guestEmail` is intentionally NOT part
   * of the wire type — it is reader-private (APP-PAGES-PUBLIC-COMMENTS-007).
   */
  readonly guestName?: string | null
  /** Its moderation status: `approved`, or `pending` / `rejected` for its author and moderators. */
  readonly status?: string
  /**
   * The people the body's `@[<user id>]` markup names, resolved server-side
   * among the record's readers. A token absent from this list renders as the
   * unknown-user placeholder.
   */
  readonly mentions?: ReadonlyArray<{ readonly id: string; readonly name: string }>
  /** `true` on a comment the app itself wrote: it is signed with the app's name. */
  readonly postedByApp?: boolean
  /** The files attached to it, in the order attached; absent when it has none. */
  readonly attachments?: ReadonlyArray<CommentAttachment>
}

/** A file attached to a comment, as the server lists it. */
export interface CommentAttachment {
  readonly id: string
  readonly name: string
  readonly type: string
  readonly size: number
  readonly url: string
}

export interface CommentsListResponse {
  readonly comments: ReadonlyArray<CommentRecord>
  readonly pagination?: {
    readonly total: number
    readonly limit: number
    readonly offset: number
    readonly hasMore: boolean
  }
  /** Comments the reader has not read; present only on a read-tracked table. */
  readonly unreadCount?: number
}

export interface CommentCreateResponse {
  readonly comment: CommentRecord
  /** `pending` when the comment waits for review before it is listed. */
  readonly status?: string
}

export interface CommentThreadIslandProps {
  readonly tableName: string
  readonly recordId: string
  readonly limit: number
  readonly sort: 'newest' | 'oldest'
  readonly paginationStyle: 'loadMore' | 'numbered'
  readonly placeholder: string
  readonly emptyText: string
  /**
   * What the reader typed into the server-drawn form before the thread
   * mounted, by field name (`islands/runtime/pre-mount-input.ts`): the mount
   * hands it back so nothing typed is lost.
   */
  readonly initialValues?: Readonly<Record<string, string>>
  /** The thread's heading, redrawn with the server's id so it still names the host section. */
  readonly title?: string
  readonly titleId?: string
  /** `hideWhenEmpty`: an empty thread draws no empty-state sentence. */
  readonly hideEmptyText?: boolean
  readonly currentUserId?: string
  readonly currentUserIsAdmin?: boolean
  readonly currentUserName?: string
  /**
   * The reader is signed in though the page names no user — a mounted
   * operator console, which renders without a session. She may write to the
   * thread; the comments API decides as her cookie says.
   */
  readonly signedIn?: boolean
  /**
   * Whether the reader may write in the thread, as the server judged it: with
   * `false` the thread draws no comment box, no Reply and so no mention
   * picker. Absent where the server did not judge it.
   */
  readonly canComment?: boolean
  /**
   * When `true` (table.comments.threading === true), top-level comments
   * gain a "Reply" affordance and replies render nested below their
   * parent. Single-level only — replies themselves never expose Reply.
   */
  readonly threading?: boolean
  /**
   * The thread's interface strings (`comments.*`), resolved server-side and
   * sent only where they differ from English — absent on an English page.
   */
  readonly uiStrings?: Readonly<Record<string, string>>
  /**
   * The sign-in link, as the server wrote it: the app's sign-in page
   * (`auth.loginPage`) with the page's path as `callbackURL`, and its words.
   */
  readonly signIn?: { readonly href: string; readonly label: string }
  /**
   * The guest form a signed-out reader keeps where the table takes guest
   * comments: its words in the page language, and whether email is asked.
   */
  readonly guestForm?: CommentGuestFieldsWords & {
    readonly submit: string
    readonly failed: string
    readonly pending: string
  }
  /** The app's name (`$app.label`), which a comment the app wrote is signed with. */
  readonly appName?: string
  readonly 'data-testid'?: string
}

/** A guest's name and email, sent with her comment. */
export interface GuestIdentity {
  readonly guestName: string
  readonly guestEmail: string
}

export function isEdited(comment: CommentRecord): boolean {
  // The DB sets createdAt + updatedAt together on insert; later edits push
  // updatedAt forward. A small skew (<2s) covers clock jitter.
  return new Date(comment.updatedAt).getTime() - new Date(comment.createdAt).getTime() > 2000
}

/**
 * Resolve the displayed author name for a comment (APP-PAGES-PUBLIC-COMMENTS-006).
 *
 * Single source of truth for the attribution precedence: a guest comment
 * carries `guestName` (with `userId: null`); otherwise fall back to the
 * authenticated user's name, then the supplied floor (the visible
 * `'Anonymous'` label in the thread, or a softer phrase like `'this author'`
 * in confirmation copy). A comment the app wrote reads the app's name.
 */
export function resolveCommentAuthorName(
  comment: CommentRecord,
  fallback: string,
  appName?: string
): string {
  if (comment.postedByApp === true && appName) return appName
  return comment.guestName ?? comment.user?.name ?? fallback
}
