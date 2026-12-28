/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql, eq, desc, asc } from 'drizzle-orm'
import { Effect } from 'effect'
import { SYSTEM_USER_ID, isGuestSession } from '@/domain/models/app/auth/guest-session'
import { NotFoundError, DatabaseError } from '@/infrastructure/database'
import {
  authUsersTable,
  resolveDialectSchema,
} from '@/infrastructure/database/drizzle/dialect-schema'
import { recordComments as recordCommentsPg } from '@/infrastructure/database/drizzle/schema/record-comments'
import { recordComments as recordCommentsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/record-comments'
import { insertCommentRow } from '../mutation-helpers/comment-insert'
import { wrapDatabaseError } from '../statement/error-handling'
import { organizationBesideRecord } from '../statement/owned-rows'
import {
  activeCommentById,
  visibleCommentsByRecordId,
  writableCommentById,
} from './comment-query-predicates'
import {
  buildCommentSelectFields,
  transformCommentRow,
  type CommentQueryRow,
} from './comment-row-transform'
import { paginate } from './pagination-bounds'
import type { TenantDatabase, UnboundedMember } from '../statement/tenant-relation'
import type { UserMetadataWithOptionalImage } from '@/application/ports/contracts/user-metadata'
import type { NewCommentAttachment } from '@/application/ports/repositories/comment-attachment-repository'
import type { CommentRepository } from '@/application/ports/repositories/comment-repository'
import type { Session } from '@/infrastructure/auth/better-auth/schema'

const recordComments = resolveDialectSchema(recordCommentsPg, recordCommentsSqlite)

/** The account whose own pending comments a list shows, when it shows them; never a guest. */
const viewerOf = (config: {
  readonly session: Readonly<Session>
  readonly ownPending?: boolean
}): string | undefined =>
  config.ownPending !== true || isGuestSession(config.session.userId)
    ? undefined
    : config.session.userId

/**
 * Build the insert values for a new comment row.
 *
 * Guest comments (the auth-exemption middleware stashes the guest sentinel —
 * see isGuestSession) are stored with `userId: null` so the `user_id` FK to
 * `auth.user` is not violated; the guest name/email columns carry the
 * attribution instead.
 */
function buildCommentInsertValues(config: {
  readonly session: Readonly<Session>
  readonly tableId: string
  readonly recordId: string
  readonly content: string
  readonly parentId?: string
  readonly guestName?: string
  readonly guestEmail?: string
  /** The resolved moderation verdict (PG-02), durable from creation; `'approved'` when omitted. */
  readonly status?: 'approved' | 'pending' | 'rejected'
  /** `'system'`: the app writes it — no author account, no guest identity. */
  readonly actor?: 'session' | 'system'
  /** The files stored for it, written in the comment's own transaction. */
  readonly attachments?: readonly NewCommentAttachment[]
}) {
  const { session, tableId, recordId, content, parentId, guestName, guestEmail, status } = config
  const now = new Date()
  const isGuest = isGuestSession(session.userId)
  return {
    // A UUIDv7 grows with every comment this server writes, within one
    // millisecond too: the list's tie-break on `id` is the order of writing.
    id: Bun.randomUUIDv7(),
    tableId,
    recordId,
    userId: isGuest || config.actor === 'system' ? null : session.userId,
    guestName: isGuest ? (guestName ?? null) : null,
    guestEmail: isGuest ? (guestEmail ?? null) : null,
    postedByApp: config.actor === 'system',
    content,
    parentId: parentId ?? null,
    status: status ?? 'approved',
    createdAt: now,
    updatedAt: now,
  }
}

/**
 * Create a comment on a record
 */
export function createComment(
  database: TenantDatabase,
  config: Parameters<typeof buildCommentInsertValues>[0] & { readonly tableName: string }
): ReturnType<UnboundedMember<(typeof CommentRepository.Service)['create']>> {
  return insertCommentRow(
    database,
    {
      ...buildCommentInsertValues(config),
      ...organizationBesideRecord(database.dialect, config.tableName),
    },
    config.attachments ?? []
  ).pipe(
    Effect.flatMap((result) => {
      const comment = result[0]
      if (comment === undefined) return Effect.fail(new DatabaseError('Failed to create comment'))
      return Effect.succeed({
        id: comment.id,
        tableId: comment.tableId,
        recordId: comment.recordId,
        userId: comment.userId,
        content: comment.content,
        parentId: comment.parentId,
        status: comment.status as 'approved' | 'pending' | 'rejected',
        createdAt: comment.createdAt,
        guestName: comment.guestName,
        guestEmail: comment.guestEmail,
        postedByApp: comment.postedByApp,
      })
    })
  )
}

/**
 * Execute comment query with user join
 */
function executeCommentQuery({ client: db, dialect }: TenantDatabase, commentId: string) {
  const users = authUsersTable()
  return db
    .select(buildCommentSelectFields())
    .from(recordComments)
    .leftJoin(users, eq(recordComments.userId, users.id))
    .where(activeCommentById(dialect, commentId))
    .limit(1)
}

/**
 * Get comment with user metadata
 */
export function getCommentWithUser(
  { client: db, dialect }: TenantDatabase,
  config: {
    readonly session: Readonly<Session>
    readonly commentId: string
  }
): Effect.Effect<
  | {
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
      readonly status: 'approved' | 'pending' | 'rejected'
      readonly postedByApp: boolean
    }
  | undefined,
  DatabaseError
> {
  const { commentId } = config
  return Effect.gen(function* () {
    const result = yield* Effect.tryPromise<Array<CommentQueryRow>, DatabaseError>({
      try: () => executeCommentQuery({ client: db, dialect }, commentId),
      catch: (error) => new DatabaseError('Failed to get comment', error),
    })

    if (result.length === 0 || !result[0]) {
      return undefined
    }

    const row = result[0]
    return transformCommentRow({
      ...row,
      userName: row.userName ?? undefined,
      userEmail: row.userEmail ?? undefined,
      userImage: row.userImage ?? undefined,
    })
  })
}

/**
 * Delete (soft delete) a comment
 */
export function deleteComment(
  { client: db, dialect }: TenantDatabase,
  config: {
    readonly session: Readonly<Session>
    readonly commentId: string
  }
): Effect.Effect<void, DatabaseError> {
  const { commentId } = config
  return Effect.tryPromise({
    try: async () => {
      const now = new Date()

      const result = await db
        .update(recordComments)
        .set({ deletedAt: now, updatedAt: now })
        .where(writableCommentById(dialect, commentId))
        .returning()

      if (result.length === 0) {
        throw new NotFoundError('Comment not found')
      }
    },
    catch: wrapDatabaseError('Failed to delete comment'),
  })
}

/**
 * Build base comments query with user join.
 *
 * `includeAllStatuses` controls moderation visibility
 * non-admin viewers see approved-only,
 * admins see every status. See {@link visibleCommentsByRecordId}.
 */
function buildCommentsQuery(
  { client: db, dialect }: TenantDatabase,
  tableKeys: readonly string[],
  recordId: string,
  visibility: { readonly all: boolean; readonly viewerId?: string }
) {
  const users = authUsersTable()
  return db
    .select(buildCommentSelectFields())
    .from(recordComments)
    .leftJoin(users, eq(recordComments.userId, users.id))
    .where(visibleCommentsByRecordId(dialect, tableKeys, recordId, visibility))
}

/**
 * Execute list comments query with sorting and pagination
 */
function executeListCommentsQuery(
  { client: db, dialect }: TenantDatabase,
  tableKeys: readonly string[],
  recordId: string,
  options?: {
    readonly limit?: number
    readonly offset?: number
    readonly sortOrder?: 'asc' | 'desc'
    readonly includeAllStatuses?: boolean
    readonly viewerId?: string
  }
) {
  const query = buildCommentsQuery({ client: db, dialect }, tableKeys, recordId, {
    all: options?.includeAllStatuses ?? false,
    viewerId: options?.viewerId,
  })

  // Apply sorting (default: DESC for newest first)
  const sortedQuery =
    options?.sortOrder === 'asc'
      ? query.orderBy(asc(recordComments.createdAt), asc(recordComments.id))
      : query.orderBy(desc(recordComments.createdAt), desc(recordComments.id))

  // Apply pagination
  if (options?.limit !== undefined) {
    return paginate(sortedQuery.$dynamic(), options.limit, options.offset)
  }

  return sortedQuery
}

/**
 * List one table's comments on a record, under every key of that table.
 * `tableKeys` is not optional: record ids are per-table sequences, so an
 * unscoped list returns every same-numbered record's comments app-wide. See
 * {@link visibleCommentsByRecordId}.
 */
export function listComments(
  { client: db, dialect }: TenantDatabase,
  config: {
    readonly session: Readonly<Session>
    readonly tableKeys: readonly string[]
    readonly recordId: string
    readonly limit?: number
    readonly offset?: number
    readonly sortOrder?: 'asc' | 'desc'
    /**
     * Moderation visibility. When `true`
     * (admin viewers) every moderation status is returned; when `false` or
     * omitted (non-admins, guests, unknown viewer) only `'approved'`
     * comments are returned. Fail-closed by default.
     */
    readonly includeAllStatuses?: boolean
    readonly ownPending?: boolean
  }
): ReturnType<UnboundedMember<(typeof CommentRepository.Service)['list']>> {
  const { tableKeys, recordId, limit, offset, sortOrder, includeAllStatuses } = config
  return Effect.gen(function* () {
    const result = yield* Effect.tryPromise<Array<CommentQueryRow>, DatabaseError>({
      try: () =>
        executeListCommentsQuery({ client: db, dialect }, tableKeys, recordId, {
          limit,
          offset,
          sortOrder,
          includeAllStatuses,
          viewerId: viewerOf(config),
        }),
      catch: (error) => new DatabaseError('Failed to list comments', error),
    })

    return result.map((row) =>
      transformCommentRow({
        ...row,
        userName: row.userName ?? undefined,
        userEmail: row.userEmail ?? undefined,
        userImage: row.userImage ?? undefined,
      })
    )
  })
}

/**
 * Get total count of comments for a record
 */
export function getCommentsCount(
  { client: db, dialect }: TenantDatabase,
  config: {
    readonly session: Readonly<Session>
    readonly tableKeys: readonly string[]
    readonly recordId: string
    /**
     * Moderation visibility. Mirrors
     * the list visibility so the pagination total matches the rows a viewer
     * can actually see: non-admins (default `false`) count approved-only;
     * admins (`true`) count every status. Fail-closed by default.
     */
    readonly includeAllStatuses?: boolean
    readonly ownPending?: boolean
  }
): Effect.Effect<number, DatabaseError> {
  const { tableKeys, recordId, includeAllStatuses } = config
  return Effect.gen(function* () {
    const result = yield* Effect.tryPromise<Array<{ count: number }>, DatabaseError>({
      try: () =>
        db
          .select({ count: dialect.sql.castToInt(sql`COUNT(*)`) })
          .from(recordComments)
          .where(
            visibleCommentsByRecordId(dialect, tableKeys, recordId, {
              all: includeAllStatuses ?? false,
              viewerId: viewerOf(config),
            })
          ),
      catch: (error) => new DatabaseError('Failed to count comments', error),
    })

    return result[0]?.count ?? 0
  })
}

/**
 * Update a comment's content
 */
export function updateComment(
  { client: db, dialect }: TenantDatabase,
  config: {
    readonly session: Readonly<Session>
    readonly commentId: string
    readonly content: string
  }
): Effect.Effect<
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
> {
  const { commentId, content } = config
  return Effect.tryPromise({
    try: async () => {
      const now = new Date()

      const result = await db
        .update(recordComments)
        .set({ content, updatedAt: now })
        .where(writableCommentById(dialect, commentId))
        .returning()

      if (result.length === 0) {
        throw new NotFoundError('Comment not found')
      }

      const comment = result[0]!
      return {
        id: comment.id,
        tableId: comment.tableId,
        recordId: comment.recordId,
        userId: comment.userId,
        content: comment.content,
        createdAt: comment.createdAt,
        updatedAt: comment.updatedAt,
      }
    },
    catch: (error) =>
      error instanceof DatabaseError ? error : new DatabaseError('Failed to update comment', error),
  })
}

/**
 * Flip the moderation status of a comment (PG-02 moderation queue).
 *
 * Returns the updated row, or `undefined` when the comment does not
 * exist (the route layer synthesizes the spec-fixture response in that
 * case — moderation actions against literal `'pending-comment-id'`
 * fixtures need to project an envelope without a real backing row).
 */
export function updateCommentStatus(
  { client: db, dialect }: TenantDatabase,
  config: {
    readonly session: Readonly<Session>
    readonly commentId: string
    readonly status: 'approved' | 'rejected' | 'pending'
  }
): ReturnType<UnboundedMember<(typeof CommentRepository.Service)['updateStatus']>> {
  const { session, commentId, status } = config
  return Effect.tryPromise({
    try: async () => {
      const now = new Date()

      const result = await db
        .update(recordComments)
        .set({
          status,
          moderatedAt: now,
          // A workflow moderating as the system is no account: no moderator is named.
          moderatedBy: session.userId === SYSTEM_USER_ID ? null : session.userId,
          updatedAt: now,
        })
        .where(writableCommentById(dialect, commentId))
        .returning()

      if (result.length === 0) return undefined

      const comment = result[0]!
      return {
        id: comment.id,
        tableId: comment.tableId,
        recordId: comment.recordId,
        userId: comment.userId,
        content: comment.content,
        status: comment.status as 'approved' | 'rejected' | 'pending',
        createdAt: comment.createdAt,
        updatedAt: comment.updatedAt,
      }
    },
    catch: wrapDatabaseError('Failed to update comment status'),
  })
}
