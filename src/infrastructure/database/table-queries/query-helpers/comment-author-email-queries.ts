/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * [internal ref] email-resolution queries for the comment-posted trigger.
 *
 * Split from `comment-queries.ts` (which is at the 400-line cap) so the
 * email-addressable `threadParticipants` derivation lives next to the other
 * comment query helpers without breaching the size budget.
 */

import { eq } from 'drizzle-orm'
import { Effect } from 'effect'
import { readableAddress } from '@/domain/models/app/auth/anonymous-sign-in-service'
import {
  authUsersTable,
  resolveDialectSchema,
} from '@/infrastructure/database/drizzle/dialect-schema'
import { recordComments as recordCommentsPg } from '@/infrastructure/database/drizzle/schema/record-comments'
import { recordComments as recordCommentsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/record-comments'
import { wrapDatabaseError } from '../statement/error-handling'
import { activeCommentsByRecordId } from './comment-query-predicates'
import type { TenantDatabase } from '../statement/tenant-relation'
import type { Session } from '@/infrastructure/auth/better-auth/schema'
import type { DatabaseError } from '@/infrastructure/database'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const recordComments = resolveDialectSchema(recordCommentsPg, recordCommentsSqlite)

/**
 * Distinct USER IDS of every comment author on a given record of a given
 * table (excluding soft-deleted comments and guest authors). The user-id twin
 * of {@link listCommentAuthorEmailsForRecord}; lives here rather than in
 * `comment-queries.ts`, which is at its 400-line cap.
 *
 * Scoped to `(table, recordId)`: a record id alone is not an identity —
 * record ids are per-table sequences. See `activeCommentsByRecordId`.
 */
export function listCommentAuthorsForRecord(
  { client: db, dialect }: TenantDatabase,
  config: {
    readonly session: Readonly<Session>
    readonly tableKeys: readonly string[]
    readonly recordId: string
  }
): Effect.Effect<readonly string[], DatabaseError> {
  const { tableKeys, recordId } = config
  return Effect.tryPromise({
    try: async () => {
      const rows = await db
        .selectDistinct({ userId: recordComments.userId })
        .from(recordComments)
        .where(activeCommentsByRecordId(dialect, tableKeys, recordId))
      return rows
        .map((row) => row.userId)
        .filter((userId): userId is string => typeof userId === 'string' && userId.length > 0)
    },
    catch: wrapDatabaseError('Failed to list comment authors'),
  })
}

/**
 * Distinct EMAIL ADDRESSES of every comment author on a given record
 * (excluding soft-deleted comments and guest authors). Powers [internal ref]: the
 * comment-posted trigger's `threadParticipants` must be email-addressable so
 * `{{trigger.threadParticipants}}` is usable directly as an `email.send`
 * `to`. JOINs `recordComments.userId` → `auth.user.email`; the resulting
 * list is filtered to drop the newly-created comment's own author by the
 * trigger so the notification fans out to the OTHER participants only.
 *
 * Scoped to the table's keys as well as `recordId`: record ids are per-table
 * sequences, so keying on the record alone returned the email addresses of
 * every same-numbered record's commenters across the whole app — personal
 * data crossing a table boundary. See {@link activeCommentsByRecordId}.
 */
export function listCommentAuthorEmailsForRecord(
  { client: db, dialect }: TenantDatabase,
  config: {
    readonly session: Readonly<Session>
    readonly tableKeys: readonly string[]
    readonly recordId: string
  }
): Effect.Effect<readonly { readonly userId: string; readonly email: string }[], DatabaseError> {
  const { tableKeys, recordId } = config
  return Effect.tryPromise({
    try: async () => {
      const users = authUsersTable()
      const rows = await db
        .selectDistinct({ userId: recordComments.userId, email: users.email })
        .from(recordComments)
        .innerJoin(users, eq(recordComments.userId, users.id))
        .where(activeCommentsByRecordId(dialect, tableKeys, recordId))
      // An author without an address (a guest, an account made by phone) is mailed nothing.
      return rows.flatMap((row) => {
        const email = readableAddress(row.email)
        return typeof row.userId === 'string' &&
          row.userId.length > 0 &&
          email !== null &&
          email.length > 0
          ? [{ userId: row.userId, email }]
          : []
      })
    },
    catch: wrapDatabaseError('Failed to list comment author emails'),
  })
}

/**
 * Resolve a single user id to their email address ([internal ref] owner fallback).
 * Used when a record's FIRST comment yields no prior-author thread
 * participants — the trigger falls back to the record OWNER's email so a
 * notify-thread automation still has a recipient. Returns `undefined` when
 * the user row is missing.
 */
export function getUserEmailById(
  db: PortableDb,
  config: {
    readonly session: Readonly<Session>
    readonly userId: string
  }
): Effect.Effect<string | undefined, DatabaseError> {
  const { userId } = config
  return Effect.tryPromise({
    try: async () => {
      const users = authUsersTable()
      const rows = await db
        .select({ email: users.email })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1)
      const email = readableAddress(rows[0]?.email)
      return email !== null && email.length > 0 ? email : undefined
    },
    catch: wrapDatabaseError('Failed to resolve user email'),
  })
}

/**
 * Resolve a single user id to `{ id, email, name }` ([internal ref] record-event
 * trigger USER-field hydration). Reuses the same `auth.user` lookup
 * mechanism as `getUserEmailById`, just projecting the display `name`
 * alongside the email so a record-event envelope can hydrate `user`-typed
 * fields — `{{trigger.data.record.<userField>.email}}` / `.name` / `.id`
 * resolve against the returned object instead of the bare id string.
 * Returns `undefined` when the user row is missing or has no email.
 */
export function getUserMetadataById(
  db: PortableDb,
  config: {
    readonly session: Readonly<Session>
    readonly userId: string
  }
): Effect.Effect<
  | {
      readonly id: string
      readonly email: string
      readonly name: string
      readonly language?: string
    }
  | undefined,
  DatabaseError
> {
  const { userId } = config
  return Effect.tryPromise({
    try: async () => {
      const users = authUsersTable()
      const rows = await db
        .select({ id: users.id, email: users.email, name: users.name, language: users.language })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1)
      const row = rows[0]
      if (!row || typeof row.id !== 'string' || typeof row.email !== 'string') return undefined
      return {
        id: row.id,
        // An account without an address reads with an empty one; its name still reads.
        email: readableAddress(row.email) ?? '',
        name: typeof row.name === 'string' ? row.name : '',
        ...(typeof row.language === 'string' && row.language !== ''
          ? { language: row.language }
          : {}),
      }
    },
    catch: wrapDatabaseError('Failed to resolve user metadata'),
  })
}
