/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Context } from 'effect'
import type { NewCommentAttachment } from './comment-attachment-repository'
import type { UserMetadataWithOptionalImage } from '@/application/ports/contracts/user-metadata'
import type { UserSession } from '@/application/ports/contracts/user-session'
import type { WithinOrganization } from '@/application/ports/services/organization-boundary'
import type { DatabaseError } from '@/domain/errors'
import type { Effect } from 'effect'

/**
 * Comment with user metadata
 */
export interface CommentWithUser {
  readonly id: string
  readonly tableId: string
  readonly recordId: string
  readonly userId: string | null
  readonly parentId: string | null
  readonly content: string
  readonly createdAt: Date
  readonly updatedAt: Date
  readonly user: UserMetadataWithOptionalImage | undefined
  readonly guestName: string | null
  readonly guestEmail: string | null
  /** Stored moderation status — the truth every read reports. */
  readonly status: 'approved' | 'pending' | 'rejected'
  /** The app itself wrote it (`actor: 'system'`): drawn under the app's name. */
  readonly postedByApp: boolean
}

/**
 * Comment for authorization check (minimal fields)
 */
export interface CommentForAuth {
  readonly id: string
  readonly userId: string | null
  readonly recordId: string
  readonly tableId: string
  readonly status: 'approved' | 'pending' | 'rejected'
}

/**
 * User record for authorization
 */
export interface CommentUser {
  readonly id: string
  readonly role: string | undefined
}

/**
 * Listed comment with required updatedAt
 */
export interface ListedComment {
  readonly id: string
  readonly tableId: string
  readonly recordId: string
  readonly userId: string | null
  readonly parentId: string | null
  readonly content: string
  readonly createdAt: Date
  readonly updatedAt: Date
  readonly user?: UserMetadataWithOptionalImage | undefined
  readonly guestName?: string | null
  readonly guestEmail?: string | null
  /** Stored moderation status (an admin's list carries every status). */
  readonly status: 'approved' | 'pending' | 'rejected'
  /** The app itself wrote it (`actor: 'system'`): drawn under the app's name. */
  readonly postedByApp?: boolean
}

/**
 * Comment Repository port for comment CRUD operations
 *
 * Defines the contract for comment creation, retrieval, deletion, and listing.
 * A comment is kept for the organisation of its record, and reached within it.
 *
 * @example
 * ```typescript
 * const program = Effect.gen(function* () {
 *   const comments = yield* CommentRepository
 *   const comment = yield* comments.create({ session, tableId, recordId, content })
 * })
 * ```
 */
export class CommentRepository extends Context.Service<
  CommentRepository,
  WithinOrganization<{
    readonly create: (config: {
      readonly session: Readonly<UserSession>
      readonly tableId: string
      /** The table's name, whichever key `tableId` is: the comment is its record's organisation's. */
      readonly tableName: string
      readonly recordId: string
      readonly content: string
      readonly parentId?: string
      /**
       * Guest identity. When supplied, the
       * comment is persisted with `userId: null` (a guest comment) and the
       * guest name/email columns. Omitted for authenticated comments.
       */
      readonly guestName?: string
      readonly guestEmail?: string
      /**
       * Resolved moderation status (PG-02 moderation queue). The create gate
       * combines the spam classification and the table's moderation policy
       * into a single verdict, which is persisted to the row so the comment's
       * moderation status is durable from creation. Defaults to `'approved'`
       * when omitted (column default).
       */
      readonly status?: 'approved' | 'pending' | 'rejected'
      /**
       * Who writes it. `'session'` (the default): the session's user, or the
       * guest identity above. `'system'`: the app itself — the row carries no
       * author account and no guest identity (an automation's comment).
       */
      readonly actor?: 'session' | 'system'
      /** The files stored for it, written with it in one transaction, or neither is. */
      readonly attachments?: readonly NewCommentAttachment[]
    }) => Effect.Effect<
      {
        readonly id: string
        readonly tableId: string
        readonly recordId: string
        readonly userId: string | null
        readonly content: string
        readonly parentId: string | null
        readonly status: 'approved' | 'pending' | 'rejected'
        readonly createdAt: Date
        readonly guestName: string | null
        readonly guestEmail: string | null
        readonly postedByApp: boolean
      },
      DatabaseError
    >

    /**
     * List distinct user IDs of all (non-deleted) comment authors on a given
     * record. Powers the comment-posted trigger's `threadParticipants`
     * derivation — returns prior authors so the caller can exclude the new
     * comment's author from the resulting list.
     *
     * `tableKeys` is REQUIRED: record ids are per-table sequences, so a thread
     * is identified by `(table, record)`, never by the record alone. It names
     * every key of the ONE table (`commentTableKeysOf`): a comment keeps the
     * spelling — id or name — it was posted through.
     */
    readonly listAuthorsForRecord: (config: {
      readonly session: Readonly<UserSession>
      readonly tableKeys: readonly string[]
      readonly recordId: string
    }) => Effect.Effect<readonly string[], DatabaseError>

    /**
     * Distinct EMAIL ADDRESSES of all (non-deleted) comment authors on a
     * record, paired with their user id. Powers [internal ref]: the comment-posted
     * trigger's `threadParticipants` resolves to email addresses so
     * `{{trigger.threadParticipants}}` is usable directly as an `email.send`
     * `to`. The caller drops the new comment's author by user id before
     * surfacing the emails.
     *
     * `tableKeys` is REQUIRED and is a privacy boundary, not a filter: record
     * ids are per-table sequences, so a record-only lookup returns the email
     * addresses of every same-numbered record's commenters across the app.
     */
    readonly listAuthorEmailsForRecord: (config: {
      readonly session: Readonly<UserSession>
      readonly tableKeys: readonly string[]
      readonly recordId: string
    }) => Effect.Effect<
      readonly { readonly userId: string; readonly email: string }[],
      DatabaseError
    >

    /**
     * Resolve a single user id to their email address ([internal ref] owner
     * fallback for first-comment threads). Returns `undefined` when the
     * user row does not exist.
     */
    readonly getUserEmailById: (config: {
      readonly session: Readonly<UserSession>
      readonly userId: string
    }) => Effect.Effect<string | undefined, DatabaseError>

    /**
     * Resolve a single user id to `{ id, email, name }` ([internal ref] record-event
     * trigger USER-field hydration). Reuses the same `auth.user` lookup as
     * `getUserEmailById`, projecting the display `name` alongside the email so
     * a record-event envelope can hydrate `user`-typed fields —
     * `{{trigger.data.record.<userField>.email}}` / `.name` / `.id` resolve
     * against the returned object instead of the bare id string. `language`
     * is the language the account saved, as stored, and absent when it saved
     * none. Returns `undefined` when the user row is missing or has no email.
     */
    readonly getUserMetadataById: (config: {
      readonly session: Readonly<UserSession>
      readonly userId: string
    }) => Effect.Effect<
      | {
          readonly id: string
          readonly email: string
          readonly name: string
          readonly language?: string
        }
      | undefined,
      DatabaseError
    >

    /**
     * `true` when this guest email already has an approved (non-deleted)
     * comment on this table — the precondition behind
     * `comments.autoApprove.previouslyApproved`. `tableKeys` names every key
     * of the one table (`commentTableKeysOf`): a comment keeps the id or name
     * it was posted through, and an approval counts under either.
     *
     * Exists because `resolveCommentModerationStatus` is pure and synchronous
     * by contract: the route layer resolves this boolean and passes it in as
     * `priorApprovedCommentExists`. Scoped per-table on purpose — an approval
     * earned on one table must not auto-approve the address on another.
     */
    readonly hasApprovedGuestComment: (config: {
      readonly session: Readonly<UserSession>
      readonly tableKeys: readonly string[]
      readonly guestEmail: string
    }) => Effect.Effect<boolean, DatabaseError>

    readonly getWithUser: (config: {
      readonly session: Readonly<UserSession>
      readonly commentId: string
    }) => Effect.Effect<CommentWithUser | undefined, DatabaseError>

    readonly checkRecordExists: (config: {
      readonly session: Readonly<UserSession>
      readonly tableName: string
      readonly recordId: string
      readonly isAdmin?: boolean
    }) => Effect.Effect<boolean, DatabaseError>

    readonly getForAuth: (config: {
      readonly session: Readonly<UserSession>
      readonly commentId: string
    }) => Effect.Effect<CommentForAuth | undefined, DatabaseError>

    readonly getUserById: (config: {
      readonly session: Readonly<UserSession>
      readonly userId: string
    }) => Effect.Effect<CommentUser | undefined, DatabaseError>

    readonly remove: (config: {
      readonly session: Readonly<UserSession>
      readonly commentId: string
    }) => Effect.Effect<void, DatabaseError>

    /**
     * List a record's comments. `tableKeys` is REQUIRED — a record id alone
     * is not an identity (per-table sequences), so an unscoped list returns
     * every same-numbered record's comments app-wide. It names every key of
     * the one table, as `listAuthorsForRecord` does.
     */
    readonly list: (config: {
      readonly session: Readonly<UserSession>
      readonly tableKeys: readonly string[]
      readonly recordId: string
      readonly limit?: number
      readonly offset?: number
      readonly sortOrder?: 'asc' | 'desc'
      /**
       * Moderation visibility. `true` for
       * admin viewers (all statuses); `false`/omitted for non-admins and
       * guests (approved-only). Fail-closed default.
       */
      readonly includeAllStatuses?: boolean
      /** Also the session's own pending comments: her thread shows what she posted. */
      readonly ownPending?: boolean
    }) => Effect.Effect<readonly ListedComment[], DatabaseError>

    readonly getCount: (config: {
      readonly session: Readonly<UserSession>
      readonly tableKeys: readonly string[]
      readonly recordId: string
      /**
       * Moderation visibility, mirrors `list` so the pagination total
       * matches what the viewer can see.
       */
      readonly includeAllStatuses?: boolean
      readonly ownPending?: boolean
    }) => Effect.Effect<number, DatabaseError>

    /**
     * A record's PUBLISHED comments: approved and not deleted, under every key
     * of its table. The same number for every reader, whatever she wrote or
     * moderates — unlike `getCount`, which mirrors one reader's list. Read by
     * the same summary read the page draws a comment count with.
     */
    readonly countPublished: (config: {
      readonly tableKeys: readonly string[]
      readonly recordId: string
    }) => Effect.Effect<number, DatabaseError>

    /**
     * Mark every comment on a record read for the current user (the per-user comment read-state design,
     * opt-in `comments.readTracking`). Upserts the per-user high-watermark
     * row for `(user_id, table_id, record_id)` to NOW(). Idempotent. `tableKey`
     * is the one key the table's watermark is written under — the first of
     * `commentTableKeysOf(table)` — whichever spelling the request used.
     */
    readonly markRead: (config: {
      readonly session: Readonly<UserSession>
      readonly tableKey: string
      readonly recordId: string
    }) => Effect.Effect<void, DatabaseError>

    /**
     * Count the comments on a record that are unread for the current user
     * The viewer's own comments never count; a comment is unread
     * when it has no read-state watermark or was created after it. Powers the
     * `unreadCount` projection on the comment read response. `tableKeys` names
     * every key of the one table: the comments and the watermark are read under
     * all of them, the latest watermark counting.
     */
    readonly countUnread: (config: {
      readonly session: Readonly<UserSession>
      readonly tableKeys: readonly string[]
      readonly recordId: string
    }) => Effect.Effect<number, DatabaseError>

    readonly update: (config: {
      readonly session: Readonly<UserSession>
      readonly commentId: string
      readonly content: string
    }) => Effect.Effect<
      {
        readonly id: string
        readonly tableId: string
        readonly recordId: string
        readonly userId: string | null
        readonly content: string
        readonly createdAt: Date
        readonly updatedAt: Date
      },
      DatabaseError
    >

    /**
     * Flip the moderation status of a comment (PG-02 moderation queue).
     * Returns the updated row so the route handler can echo it back as
     * the moderation-action response. Sets `moderated_at` to NOW() and
     * `moderated_by` to the actor's session userId. Returns `undefined`
     * when the comment does not exist (admin route synthesizes a 404
     * fallback / spec-fixture synthesize path).
     */
    readonly updateStatus: (config: {
      readonly session: Readonly<UserSession>
      readonly commentId: string
      readonly status: 'approved' | 'rejected' | 'pending'
    }) => Effect.Effect<
      | {
          readonly id: string
          readonly tableId: string
          readonly recordId: string
          readonly userId: string | null
          readonly content: string
          readonly status: 'approved' | 'rejected' | 'pending'
          readonly createdAt: Date
          readonly updatedAt: Date
        }
      | undefined,
      DatabaseError
    >
  }>
>()('CommentRepository') {}
