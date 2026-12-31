/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, eq, inArray, isNull } from 'drizzle-orm'
import { Option } from 'effect'
import {
  ChatAttachmentDatabaseError,
  ChatAttachmentRepository,
  type ChatAttachmentRecord,
} from '@/application/ports/repositories/ai/chat-attachment-repository'
import { writeWhileOrganizationOpen } from '@/infrastructure/database/account-hold'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { aiChatAttachments as attachmentsPg } from '@/infrastructure/database/drizzle/schema/ai'
import { aiChatAttachments as attachmentsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/ai'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import {
  organizationOfOwnedRow,
  ownedOrNobodys,
} from '@/infrastructure/database/table-queries/statement/owned-rows'
import {
  layerWithinOrganization,
  type MembersWithinBoundary,
  type TenantDialect,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'

const attachments = resolveDialectSchema(attachmentsPg, attachmentsSqlite)

const failed = (cause: unknown) => new ChatAttachmentDatabaseError({ cause })

const wrap = makeDbWrap(failed)

/** The row as Drizzle returns it, on either dialect. */
type AttachmentRow = typeof attachments.$inferSelect

const toRecord = (row: Readonly<AttachmentRow>): ChatAttachmentRecord => ({
  id: row.id,
  userId: row.userId,
  chatId: row.chatId,
  sessionId: row.sessionId ?? undefined,
  bucket: row.bucket,
  storageKey: row.storageKey,
  name: row.name,
  size: row.size,
  mimeType: row.mimeType,
  createdAt: new Date(row.createdAt),
})

/** Her own attachments, given in the organisation she works in. */
const hers = (dialect: TenantDialect, userId: string) =>
  and(eq(attachments.userId, userId), ownedOrNobodys(dialect, attachments.organizationId))

const ownedAmong = (dialect: TenantDialect, ids: readonly string[], userId: string) =>
  and(inArray(attachments.id, [...ids]), hers(dialect, userId))

const members: MembersWithinBoundary<typeof ChatAttachmentRepository> = {
  insert: (db, dialect) => (row) =>
    writeWhileOrganizationOpen(
      { client: db, dialect },
      async (held): Promise<void> => {
        await held
          .insert(attachments)
          .values({ ...row, ...organizationOfOwnedRow(dialect), createdAt: new Date() })
      },
      failed
    ),

  findOwned:
    (db, dialect) =>
    ({ id, userId }) =>
      wrap(async () => {
        const rows = await db
          .select()
          .from(attachments)
          .where(and(eq(attachments.id, id), hers(dialect, userId)))
          .limit(1)
        const [row] = rows
        return row === undefined ? Option.none() : Option.some(toRecord(row))
      }),

  findManyOwned:
    (db, dialect) =>
    ({ ids, userId }) =>
      wrap(async (): Promise<readonly ChatAttachmentRecord[]> => {
        if (ids.length === 0) return []
        const rows = await db
          .select()
          .from(attachments)
          .where(ownedAmong(dialect, ids, userId))
        return rows.map(toRecord)
      }),

  bindToSession:
    (db, dialect) =>
    ({ ids, userId, sessionId }) =>
      wrap(async (): Promise<void> => {
        if (ids.length === 0) return
        await db
          .update(attachments)
          .set({ sessionId })
          .where(and(ownedAmong(dialect, ids, userId), isNull(attachments.sessionId)))
      }),

  listForSession:
    (db, dialect) =>
    ({ userId, sessionId }) =>
      wrap(async (): Promise<readonly ChatAttachmentRecord[]> => {
        const rows = await db
          .select()
          .from(attachments)
          .where(and(hers(dialect, userId), eq(attachments.sessionId, sessionId)))
        return rows.map(toRecord)
      }),

  deleteOwned:
    (db, dialect) =>
    ({ ids, userId }) =>
      wrap(async (): Promise<void> => {
        if (ids.length === 0) return
        await db.delete(attachments).where(ownedAmong(dialect, ids, userId))
      }),
}

/**
 * Chat attachments repository (Drizzle), on `system.ai_chat_attachments`.
 * Every statement carries the caller's `user_id`.
 */
export const ChatAttachmentRepositoryLive = layerWithinOrganization(
  ChatAttachmentRepository,
  members
)
