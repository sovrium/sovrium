/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The half of the GDPR export drawn from the engine's own tables: her place in
 * the organisation and its groups, the invitations she sent or that were
 * addressed to her, the OAuth clients she registered, the changes she made to
 * records, the comments she wrote and read, the files she uploaded and the
 * access grants she holds — every table erasure deletes her rows from. Each
 * section lists her rows only and names nobody else: never who invited her,
 * who granted her access or who else is in a group; a change lists the names
 * of the fields it wrote, never the values.
 */

import { Effect } from 'effect'
import { AccountRepository } from '@/application/ports/repositories/auth/account-repository'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { unloggedColumnsOf } from '@/domain/models/app/tables/activity-change-service'
import { findTableByIdOrName } from '@/domain/models/app/tables/table-lookup-service'
import type {
  AccountEngineRows,
  FilesLeftBehind,
} from '@/application/ports/repositories/auth/account-engine-rows'
import type {
  AccountExportActivity,
  AccountExportComment,
  AccountExportCommentRead,
  AccountExportFile,
  AccountExportGrant,
  AccountExportGroup,
  AccountExportInvitation,
  AccountExportOAuthClient,
  AccountExportOrganisation,
} from '@/domain/models/api/auth/account/export'
import type { App } from '@/domain/models/app'

/** The tables the export names a stored table id by. */
type ExportTables = App['tables']

/** The engine sections, as the export payload carries them. */
export interface EngineSectionsExport {
  readonly organisation: AccountExportOrganisation | null
  readonly groups: readonly AccountExportGroup[]
  readonly invitations: readonly AccountExportInvitation[]
  readonly oauthClients: readonly AccountExportOAuthClient[]
  readonly activity: readonly AccountExportActivity[]
  readonly commentReadState: readonly AccountExportCommentRead[]
  readonly files: readonly AccountExportFile[]
  readonly comments: readonly AccountExportComment[]
  readonly grants: readonly AccountExportGrant[]
}

/** A table named by its id or name, as the app declares it; the stored key when it is gone. */
const tableNameOf = (tables: ExportTables, key: string): string =>
  findTableByIdOrName(tables, key)?.name ?? key

/**
 * The fields a change wrote. An update keeps the names of the fields it
 * changed; a creation keeps no value at all, so it names the fields a person
 * writes on that table (never the engine's stamps); anything else names none.
 */
const fieldsOfChange = (
  tables: ExportTables,
  change: AccountEngineRows['activity'][number]
): readonly string[] => {
  if (change.changedFields.length > 0 || change.action !== 'create') return change.changedFields
  const fields = findTableByIdOrName(tables, change.tableName)?.fields
  const unlogged = unloggedColumnsOf(fields)
  return (fields ?? []).map((field) => field.name).filter((name) => !unlogged.has(name))
}

/** Redirect addresses as stored: a list, a JSON array, or comma-separated text. */
const redirectUrisOf = (stored: unknown): readonly string[] => {
  if (Array.isArray(stored)) return stored.map(String)
  if (typeof stored !== 'string' || stored === '') return []
  const parsed = parseJsonText(stored)
  return Array.isArray(parsed) ? parsed.map(String) : stored.split(',').map((uri) => uri.trim())
}

const iso = (date: Readonly<Date>): string => date.toISOString()
const isoOrNull = (date: Readonly<Date> | null): string | null =>
  date === null ? null : date.toISOString()

/** An invitation she sent names the address she invited; one to her, nobody. */
const shapeInvitation = (
  row: AccountEngineRows['invitations'][number]
): AccountExportInvitation => {
  const common = {
    role: row.role,
    status: row.status,
    sentAt: iso(row.sentAt),
    expiresAt: isoOrNull(row.expiresAt),
  }
  return row.sent
    ? { direction: 'sent', email: row.email, ...common }
    : { direction: 'received', ...common }
}

/** Shape her engine rows into the export's sections. Pure. */
export const shapeEngineSections = (
  rows: AccountEngineRows,
  tables: ExportTables
): EngineSectionsExport => ({
  organisation:
    rows.membership === undefined
      ? null
      : { role: rows.membership.role, joinedAt: iso(rows.membership.joinedAt) },
  groups: rows.groups.map((group) => ({ name: group.name, joinedAt: isoOrNull(group.joinedAt) })),
  invitations: rows.invitations.map(shapeInvitation),
  oauthClients: rows.oauthClients.map((client) => ({
    name: client.name,
    redirectUris: redirectUrisOf(client.redirectUris),
    registeredAt: iso(client.registeredAt),
  })),
  activity: rows.activity.map((change) => ({
    action: change.action,
    table: change.tableName,
    recordId: change.recordId,
    fields: fieldsOfChange(tables, change),
    at: iso(change.at),
  })),
  commentReadState: rows.commentReads.map((read) => ({
    table: tableNameOf(tables, read.tableId),
    recordId: read.recordId,
    readAt: iso(read.readAt),
  })),
  files: rows.files.map((file) => ({ ...file, uploadedAt: iso(file.uploadedAt) })),
  comments: rows.comments.map((comment) => ({
    table: tableNameOf(tables, comment.tableId),
    recordId: comment.recordId,
    text: comment.text,
    writtenAt: iso(comment.writtenAt),
    editedAt:
      comment.updatedAt.getTime() > comment.writtenAt.getTime() ? iso(comment.updatedAt) : null,
    attachments: comment.attachments.map(({ name, type, size }) => ({ name, type, size })),
  })),
  grants: rows.grants.flatMap((grant) =>
    grant.recordIds.map((recordId) => ({
      table: tableNameOf(tables, grant.table),
      recordId,
      role: grant.role,
      grantedAt: iso(grant.grantedAt),
    }))
  ),
})

/** Gather and shape the caller's engine sections, without the files `leftBehind` tells are not hers. */
export const loadEngineSectionsExport = Effect.fn('account.load-engine-sections-export')(function* (
  userId: string,
  tables: ExportTables,
  leftBehind?: FilesLeftBehind
) {
  const repo = yield* AccountRepository
  // Her stored address matches the invitations sent to her; it is never output here.
  const address = (yield* repo.loadProfile(userId))?.email ?? ''
  const rows = yield* repo.loadEngineRows(userId, address, leftBehind)
  return shapeEngineSections(rows, tables)
})
