/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, asc, desc, eq, isNull, notInArray, or, sql } from 'drizzle-orm'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { isHiddenEngineColumn } from '@/domain/models/app/tables/hidden-engine-column-service'
import { invitations as invitationsPg } from '@/infrastructure/auth/better-auth/schema'
import { filesRecordsName } from '@/infrastructure/database/account-purge-objects'
import {
  authMembersTable,
  authOauthClientsTable,
  authTeamMembersTable,
  authTeamsTable,
  fileStorageMetadataTable,
  resolveDialectSchema,
} from '@/infrastructure/database/drizzle/dialect-schema'
import { activityLogs as activityPg } from '@/infrastructure/database/drizzle/schema/activity-log'
import { commentReadState as readStatePg } from '@/infrastructure/database/drizzle/schema/comment-read-state'
import {
  recordCommentAttachments as attachmentsPg,
  recordComments as commentsPg,
} from '@/infrastructure/database/drizzle/schema/record-comments'
import { userAccess as userAccessPg } from '@/infrastructure/database/drizzle/schema/user-access'
import { activityLogs as activitySqlite } from '@/infrastructure/database/drizzle/schema-sqlite/activity-log'
import { invitations as invitationsSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/auth-tables'
import { commentReadState as readStateSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/comment-read-state'
import {
  recordCommentAttachments as attachmentsSqlite,
  recordComments as commentsSqlite,
} from '@/infrastructure/database/drizzle/schema-sqlite/record-comments'
import { userAccess as userAccessSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/user-access'
import { systemTableExists } from '@/infrastructure/database/sql/dialect-introspection'
import type {
  AccountEngineRows,
  FilesLeftBehind,
} from '@/application/ports/repositories/auth/account-engine-rows'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'
import type { PortableDb } from '@/infrastructure/database'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

/**
 * The export's reads of the engine's own tables (`AccountEngineRows`): each by
 * her id, or by her account's address (handed in) for the invitations sent to her, and
 * each naming its columns, so a token, a secret, an inviter, a grantor or a
 * value a change wrote is never selected. Values are bound by Drizzle on
 * SQLite and PostgreSQL alike.
 */

const dateOf = (value: unknown): Date =>
  value instanceof Date ? value : new Date(value as string | number)

const dateOrNull = (value: unknown): Date | null =>
  value === null || value === undefined ? null : dateOf(value)

/** Her membership of the organisation, the first when several are stored. */
const membershipOf = async (db: PortableDb, userId: string) => {
  const members = authMembersTable()
  const [row] = await db
    .select({ role: members.role, joinedAt: members.createdAt })
    .from(members)
    .where(eq(members.userId, userId))
    .orderBy(asc(members.createdAt))
    .limit(1)
  return row === undefined ? undefined : { role: row.role, joinedAt: dateOf(row.joinedAt) }
}

/** Her groups by name, the order she joined them. */
const groupsOf = async (db: PortableDb, userId: string) => {
  const teams = authTeamsTable()
  const teamMembers = authTeamMembersTable()
  const rows = await db
    .select({ name: teams.name, joinedAt: teamMembers.createdAt })
    .from(teamMembers)
    .innerJoin(teams, eq(teams.id, teamMembers.teamId))
    .where(eq(teamMembers.userId, userId))
    .orderBy(asc(teams.name))
  return rows.map((row) => ({ name: row.name, joinedAt: dateOrNull(row.joinedAt) }))
}

/** The invitations she sent, and those addressed to her account's address, newest first. */
const invitationsOf = async (db: PortableDb, userId: string, address: string) => {
  const invitations = resolveDialectSchema(invitationsPg, invitationsSqlite)
  const rows = await db
    .select({
      inviterId: invitations.inviterId,
      email: invitations.email,
      role: invitations.role,
      status: invitations.status,
      sentAt: invitations.createdAt,
      expiresAt: invitations.expiresAt,
    })
    .from(invitations)
    .where(
      sql`${invitations.inviterId} = ${userId} OR lower(${invitations.email}) = ${address.toLowerCase()}`
    )
    .orderBy(desc(invitations.createdAt), desc(invitations.id))
  return rows.map((row) => ({
    sent: row.inviterId === userId,
    email: row.email,
    role: row.role ?? '',
    status: row.status,
    sentAt: dateOf(row.sentAt),
    expiresAt: dateOrNull(row.expiresAt),
  }))
}

/** The OAuth clients she registered, newest first. */
const oauthClientsOf = async (db: PortableDb, userId: string) => {
  const clients = authOauthClientsTable()
  const rows = await db
    .select({
      name: clients.name,
      redirectUris: clients.redirectUris,
      registeredAt: clients.createdAt,
    })
    .from(clients)
    .where(eq(clients.userId, userId))
    .orderBy(desc(clients.createdAt))
  return rows.map((row) => ({
    name: row.name ?? null,
    redirectUris: row.redirectUris as unknown,
    registeredAt: dateOf(row.registeredAt),
  }))
}

/** The keys of one side of a stored change. */
const keysOf = (side: unknown): readonly string[] =>
  side !== null && typeof side === 'object' ? Object.keys(side) : []

/** A stored change, by the names of the fields it wrote; its values are never read out. */
const changedFieldsOf = (changes: unknown): readonly string[] => {
  const stored = (typeof changes === 'string' ? parseJsonText(changes) : changes) as {
    readonly before?: unknown
    readonly after?: unknown
  } | null
  return [...new Set([...keysOf(stored?.before), ...keysOf(stored?.after)])].filter(
    (name) => !isHiddenEngineColumn(name)
  )
}

/** Every change she made to a record, newest first. */
const activityOf = async (db: PortableDb, userId: string) => {
  const activity = resolveDialectSchema(activityPg, activitySqlite)
  const rows = await db
    .select({
      action: activity.action,
      tableName: activity.tableName,
      recordId: activity.recordId,
      changes: activity.changes,
      at: activity.createdAt,
    })
    .from(activity)
    .where(eq(activity.userId, userId))
    .orderBy(desc(activity.createdAt), desc(activity.id))
  return rows.map((row) => ({
    action: row.action,
    tableName: row.tableName,
    recordId: row.recordId,
    changedFields: changedFieldsOf(row.changes),
    at: dateOf(row.at),
  }))
}

/** The comment threads she read. */
const commentReadsOf = async (db: PortableDb, userId: string) => {
  const reads = resolveDialectSchema(readStatePg, readStateSqlite)
  const rows = await db
    .select({ tableId: reads.tableId, recordId: reads.recordId, readAt: reads.lastReadAt })
    .from(reads)
    .where(eq(reads.userId, userId))
    .orderBy(desc(reads.lastReadAt), asc(reads.recordId))
  return rows.map((row) => ({ ...row, readAt: dateOf(row.readAt) }))
}

/** The keys of the files she uploaded that a record names in an organisation she is not in. */
const keysLeftBehind = (
  database: DatabaseService,
  userId: string,
  { organizations, tables }: FilesLeftBehind
): Promise<ReadonlySet<string>> => {
  const { uploadedById, organizationId } = fileStorageMetadataTable()
  const filedElsewhere =
    organizations.length === 0
      ? undefined
      : or(isNull(organizationId), notInArray(organizationId, [...organizations]))
  const candidates = and(eq(uploadedById, userId), filedElsewhere)
  return filesRecordsName(database, tables, candidates, organizations)
}

/** The files she uploaded, newest first: what describes them, never their bytes or key. */
const filesOf = async (
  database: DatabaseService,
  userId: string,
  leftBehind: FilesLeftBehind | undefined
) => {
  const files = fileStorageMetadataTable()
  const rows = await database.client
    .select({
      key: files.key,
      bucket: files.bucket,
      name: files.filename,
      type: files.mimeType,
      size: files.size,
      uploadedAt: files.createdAt,
    })
    .from(files)
    .where(eq(files.uploadedById, userId))
    .orderBy(desc(files.createdAt), desc(files.id))
  const theirs =
    leftBehind === undefined ? undefined : await keysLeftBehind(database, userId, leftBehind)
  return rows
    .filter(({ key }) => theirs?.has(key) !== true)
    .map(({ key: _key, ...row }) => ({ ...row, uploadedAt: dateOf(row.uploadedAt) }))
}

/**
 * The files she attached to her comments, each comment's in the order
 * attached: what describes them, never their bytes or key. One statement for
 * all her comments.
 */
const commentFilesOf = async (db: PortableDb, userId: string) => {
  const attachments = resolveDialectSchema(attachmentsPg, attachmentsSqlite)
  return db
    .select({
      commentId: attachments.commentId,
      name: attachments.name,
      type: attachments.type,
      size: attachments.size,
    })
    .from(attachments)
    .where(eq(attachments.userId, userId))
    .orderBy(asc(attachments.commentId), asc(attachments.position))
}

/** The comments she wrote, oldest first, each with the files she attached to it. */
const commentsOf = async (db: PortableDb, userId: string) => {
  const comments = resolveDialectSchema(commentsPg, commentsSqlite)
  const rows = await db
    .select({
      id: comments.id,
      tableId: comments.tableId,
      recordId: comments.recordId,
      text: comments.content,
      writtenAt: comments.createdAt,
      updatedAt: comments.updatedAt,
    })
    .from(comments)
    .where(eq(comments.userId, userId))
    .orderBy(asc(comments.createdAt), asc(comments.id))
  const files = rows.length === 0 ? [] : await commentFilesOf(db, userId)
  return rows.map(({ id, ...row }) => ({
    ...row,
    writtenAt: dateOf(row.writtenAt),
    updatedAt: dateOf(row.updatedAt),
    attachments: files
      .filter((file) => file.commentId === id)
      .map(({ name, type, size }) => ({ name, type, size })),
  }))
}

/** The access grants she holds, oldest first; never who granted them. */
const grantsOf = async (db: PortableDb, userId: string) => {
  const grants = resolveDialectSchema(userAccessPg, userAccessSqlite)
  const rows = await db
    .select({
      table: grants.tableSlug,
      recordIds: grants.recordIds,
      role: grants.role,
      grantedAt: grants.createdAt,
    })
    .from(grants)
    .where(eq(grants.userId, userId))
    .orderBy(asc(grants.createdAt))
  return rows.map((row) => ({
    ...row,
    recordIds: (Array.isArray(row.recordIds) ? row.recordIds : []).map(String),
    grantedAt: dateOf(row.grantedAt),
  }))
}

/** `read` of `table`, or nothing when the config never created the table. */
const whenCreated = async <T>(
  db: PortableDb,
  dialect: DatabaseDialect,
  table: string,
  read: () => Promise<readonly T[]>
): Promise<readonly T[]> => ((await systemTableExists(dialect, db, table)) ? read() : [])

/**
 * Every row of hers the export reads from the engine's own tables. The comment
 * read state and the access grants exist only once the config asks for them.
 */
export const readEngineRows = async (
  database: DatabaseService,
  userId: string,
  address: string,
  leftBehind?: FilesLeftBehind
): Promise<AccountEngineRows> => {
  const { client: db } = database
  const dialect = database.dialect.kind
  return {
    membership: await membershipOf(db, userId),
    groups: await groupsOf(db, userId),
    invitations: await invitationsOf(db, userId, address),
    oauthClients: await oauthClientsOf(db, userId),
    activity: await activityOf(db, userId),
    commentReads: await whenCreated(db, dialect, 'comment_read_state', () =>
      commentReadsOf(db, userId)
    ),
    files: await filesOf(database, userId, leftBehind),
    comments: await commentsOf(db, userId),
    grants: await whenCreated(db, dialect, 'user_access', () => grantsOf(db, userId)),
  }
}
