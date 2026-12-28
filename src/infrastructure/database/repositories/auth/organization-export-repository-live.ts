/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, asc, eq, gte, inArray, isNull, notInArray, sql } from 'drizzle-orm'
import {
  OrganizationExportDatabaseError,
  OrganizationExportRepository,
  type ExportedChange,
  type ExportedComment,
  type ExportedRecords,
} from '@/application/ports/repositories/auth/organization-export-repository'
import { activityLogRetentionCutoff } from '@/domain/models/app/admin/activity-log-retention'
import {
  authUsersTable,
  resolveDialectSchema,
} from '@/infrastructure/database/drizzle/dialect-schema'
import {
  layerOverDatabase,
  type MembersOverDatabase,
} from '@/infrastructure/database/drizzle/layer'
import {
  activityLogs as activityLogsPg,
  SHARE_ACTIONS,
} from '@/infrastructure/database/drizzle/schema/activity-log'
import {
  recordCommentAttachments as attachmentsPg,
  recordComments as commentsPg,
} from '@/infrastructure/database/drizzle/schema/record-comments'
import { activityLogs as activityLogsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/activity-log'
import {
  recordCommentAttachments as attachmentsSqlite,
  recordComments as commentsSqlite,
} from '@/infrastructure/database/drizzle/schema-sqlite/record-comments'
import { makeDbWrap } from '@/infrastructure/database/sql/db-effect'
import { resolveOperatorTimezone } from '@/infrastructure/process/operator-timezone'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

const wrap = makeDbWrap((cause: unknown) => new OrganizationExportDatabaseError({ cause }))

const activityLogsTable = () => resolveDialectSchema(activityLogsPg, activityLogsSqlite)
const commentsTable = () => resolveDialectSchema(commentsPg, commentsSqlite)
const attachmentsTable = () => resolveDialectSchema(attachmentsPg, attachmentsSqlite)

/** The files of these comments, in the order each was given them. */
const filesOfComments = async (
  client: PortableDb,
  commentIds: readonly string[]
): Promise<ReadonlyMap<string, ExportedComment['files']>> => {
  if (commentIds.length === 0) return new Map()
  const attachments = attachmentsTable()
  const rows = await client
    .select({
      commentId: attachments.commentId,
      storageKey: attachments.storageKey,
      name: attachments.name,
    })
    .from(attachments)
    .where(inArray(attachments.commentId, [...commentIds]))
    .orderBy(asc(attachments.commentId), asc(attachments.position))
  return Map.groupBy(rows, (row) => row.commentId)
}

const commentsOf = async (
  client: PortableDb,
  { tableKeys, recordIds }: ExportedRecords
): Promise<readonly ExportedComment[]> => {
  if (recordIds.length === 0) return []
  const comments = commentsTable()
  const users = authUsersTable()
  const rows = await client
    .select({
      id: comments.id,
      recordId: comments.recordId,
      parentId: comments.parentId,
      content: comments.content,
      status: comments.status,
      userName: users.name,
      guestName: comments.guestName,
      postedByApp: comments.postedByApp,
      createdAt: comments.createdAt,
    })
    .from(comments)
    .leftJoin(users, eq(comments.userId, users.id))
    .where(
      and(
        inArray(comments.tableId, [...tableKeys]),
        inArray(comments.recordId, [...recordIds]),
        isNull(comments.deletedAt)
      )
    )
    .orderBy(asc(comments.createdAt), asc(comments.id))
  const files = await filesOfComments(
    client,
    rows.map(({ id }) => id)
  )
  return rows.map(({ userName, guestName, ...row }) => ({
    ...row,
    author: userName ?? guestName,
    files: (files.get(row.id) ?? []).map(({ storageKey, name }) => ({ storageKey, name })),
  }))
}

const historyOf = async (
  client: PortableDb,
  { tableName, recordIds }: ExportedRecords
): Promise<readonly ExportedChange[]> => {
  if (recordIds.length === 0) return []
  const activityLogs = activityLogsTable()
  const users = authUsersTable()
  // The bound the record's own history reads by: an entry past it is about to be deleted.
  const kept = activityLogRetentionCutoff(new Date(), resolveOperatorTimezone(process.env))
  return client
    .select({
      recordId: activityLogs.recordId,
      action: activityLogs.action,
      label: activityLogs.label,
      changes: activityLogs.changes,
      author: users.name,
      createdAt: activityLogs.createdAt,
    })
    .from(activityLogs)
    .leftJoin(users, eq(activityLogs.userId, users.id))
    .where(
      and(
        eq(activityLogs.tableName, tableName),
        inArray(activityLogs.recordId, [...recordIds]),
        gte(activityLogs.createdAt, kept),
        notInArray(sql`${activityLogs.action}`, [...SHARE_ACTIONS])
      )
    )
    .orderBy(asc(activityLogs.createdAt), sql`${activityLogs.seq} ASC NULLS FIRST`)
}

const members: MembersOverDatabase<typeof OrganizationExportRepository> = {
  commentsOf: (client) => (records) => wrap(() => commentsOf(client, records)),
  historyOf: (client) => (records) => wrap(() => historyOf(client, records)),
}

/** Drizzle implementation of {@link OrganizationExportRepository}. */
export const OrganizationExportRepositoryLive = layerOverDatabase(
  OrganizationExportRepository,
  members
)
