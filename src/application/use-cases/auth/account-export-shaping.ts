/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  ALL_LANGUAGES,
  localizeStoredValue,
} from '@/domain/models/app/languages/localized-value-service'
import { withoutHiddenEngineColumns } from '@/domain/models/app/tables/hidden-engine-column-service'
import type {
  AccountAiFootprint,
  AccountAuditEntryRow,
  AccountChatAttachmentRow,
  AccountEntityLists,
  AuthoredTableCandidate,
} from '@/application/ports/repositories/auth/account-repository'
import type { EmailSuppressionEntry } from '@/application/ports/repositories/automations/email-deliverability-repository'

/**
 * Pure shaping of the rows the GDPR export reads into the entries of its
 * published contract (`accountExportResponseSchema`): every timestamp becomes
 * ISO 8601, and system columns become dedicated keys. Consumed by the export
 * use case (`use-cases/auth/account.ts`), which assembles and validates the payload.
 */

/**
 * The authored-record shape surfaced in the export payload. `created_at` /
 * `updated_at` / `id` are system columns — they become dedicated payload keys,
 * not part of `fields`.
 */
export interface AuthoredRecord {
  readonly tableSlug: string
  readonly recordId: string
  readonly fields: Record<string, unknown>
  /** The waiting proposals of its reviewed AI fields, as text by field, beside its fields. */
  readonly proposals?: Readonly<Record<string, string>>
  readonly createdAt: string
  readonly updatedAt: string
}

/**
 * A row with each translatable field as its map of the declared languages
 * ([internal ref] D4): the whole value, whatever language its owner reads in, and
 * never a language the app no longer declares. A row of a table with no
 * translatable field is returned as it came.
 */
export function withLanguageMaps(
  row: Readonly<Record<string, unknown>>,
  translatable: AuthoredTableCandidate['translatable']
): Readonly<Record<string, unknown>> {
  if (translatable === undefined || translatable.fields.length === 0) return row
  const { fields, languages } = translatable
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) =>
      fields.includes(key)
        ? [key, localizeStoredValue(value, ALL_LANGUAGES, languages) ?? null]
        : [key, value]
    )
  )
}

/**
 * Shape one raw authored-record row into the export contract entry. Splits the
 * system columns (`id`, `created_at`, `updated_at`) out of `fields` and coerces
 * the two timestamps to ISO 8601 — preserved verbatim from the former route.
 *
 * A table keyed by several fields has no `id`: its record's id is the JSON text
 * of its key values, as strings, in the order `keys` declares them. A key field
 * is a declared field, so its read rules hold here too: one `row` no longer
 * carries (withheld from this reader, or write-only) is `null` at its place, and
 * two records may then share an id. The others are read from `keyRow`, as stored.
 */
export function shapeAuthoredRecord(
  tableName: string,
  row: Readonly<Record<string, unknown>>,
  keys: readonly string[] = [],
  keyRow: Readonly<Record<string, unknown>> = row
): AuthoredRecord {
  const recordId =
    keys.length === 0
      ? row['id']
      : JSON.stringify(keys.map((key) => (key in row ? String(keyRow[key]) : null)))
  const createdAt = row['created_at']
  const updatedAt = row['updated_at']
  // The hand-colour column is formatting the engine keeps, never a field of the record.
  const fields = Object.fromEntries(
    Object.entries(withoutHiddenEngineColumns(row)).filter(
      ([key]) => key !== 'id' && key !== 'created_at' && key !== 'updated_at'
    )
  )
  return {
    tableSlug: tableName,
    recordId: String(recordId),
    fields,
    createdAt: new Date(String(createdAt)).toISOString(),
    updatedAt: new Date(String(updatedAt ?? createdAt)).toISOString(),
  }
}

/** Shape one chat attachment row into its export entry: the upload instant as ISO 8601. */
export const shapeChatAttachment = (row: Readonly<AccountChatAttachmentRow>) => ({
  id: row.id,
  name: row.name,
  size: row.size,
  mimeType: row.mimeType,
  sessionId: row.sessionId,
  uploadedAt: new Date(row.uploadedAt).toISOString(),
})

/**
 * An assistant turn's stored tool calls, by reference: the id and the tool's
 * name only. The arguments were written by the model and routinely name the
 * people and rows being looked up, so they never reach the export. Anything
 * that is not a list of named calls is reported as no call.
 */
const toolCallRefs = (stored: unknown) => {
  if (!Array.isArray(stored)) return null
  return stored.flatMap((call: unknown) => {
    if (typeof call !== 'object' || call === null) return []
    const { id, name } = call as { readonly id?: unknown; readonly name?: unknown }
    return typeof id === 'string' && typeof name === 'string' ? [{ id, name }] : []
  })
}

const iso = (value: Readonly<Date> | string | number) => new Date(value.valueOf()).toISOString()

type AiConversationRow = AccountAiFootprint['conversations'][number]
type AiMessageRow = AccountAiFootprint['messages'][number]

/**
 * One conversation with its messages (already oldest first) and the ids of the
 * chat files sent in it, matched on its session. It is stamped with its last
 * message, or with its own update time when it holds none.
 */
const shapeAiConversation = (
  conversation: Readonly<AiConversationRow>,
  messages: readonly AiMessageRow[],
  uploads: readonly AccountChatAttachmentRow[]
) => ({
  id: conversation.id,
  sessionId: conversation.sessionId,
  agentName: conversation.agentName,
  title: conversation.title,
  startedAt: iso(conversation.createdAt),
  lastActivityAt: iso(messages.at(-1)?.createdAt ?? conversation.updatedAt),
  attachmentIds: uploads
    .filter((u) => u.sessionId !== null && u.sessionId === conversation.sessionId)
    .map((u) => u.id),
  messages: messages.map((m) => ({
    id: m.id,
    role: m.role,
    content: m.content,
    status: m.status,
    model: m.model,
    toolCalls: toolCallRefs(m.toolCalls),
    sentAt: iso(m.createdAt),
  })),
})

/** One tool call: what ran and how it ended, never what it carried. */
const shapeAiToolCall = (c: Readonly<AccountAiFootprint['toolCalls'][number]>) => ({
  id: c.id,
  toolName: c.toolName,
  callerRole: c.callerRole,
  transport: c.transport,
  sessionId: c.sessionId,
  outcome: Number(c.failed) === 1 ? ('error' as const) : ('success' as const),
  errorCode: c.errorCode,
  latencyMs: c.latencyMs,
  calledAt: iso(c.createdAt),
})

/** Shape the caller's AI footprint into the export's four AI sections. */
export const shapeAiSections = (
  footprint: Readonly<AccountAiFootprint>,
  uploads: readonly AccountChatAttachmentRow[]
) => ({
  aiConversations: footprint.conversations.map((conversation) =>
    shapeAiConversation(
      conversation,
      footprint.messages.filter((m) => m.conversationId === conversation.id),
      uploads
    )
  ),
  aiFacts: footprint.facts.map((f) => ({
    id: f.id,
    namespace: f.namespace,
    agentName: f.agentName,
    fact: f.fact,
    learnedAt: iso(f.createdAt),
  })),
  aiMemberUsage: footprint.memberUsage.map((u) => ({
    agentName: u.agentName,
    periodStart: iso(u.periodStart),
    tokens: u.tokens,
  })),
  aiActivity: footprint.activity.map((a) => ({
    action: a.action,
    targetTable: a.targetTable,
    agentName: a.agentName,
    surface: a.surface,
    occurredAt: iso(a.createdAt),
  })),
  aiToolCalls: footprint.toolCalls.map(shapeAiToolCall),
})

/** The entity types a favorite or a recent item names: a record, or a page. */
const isListedEntity = (entityType: string): entityType is 'record' | 'page' =>
  entityType === 'record' || entityType === 'page'

/**
 * Shape the caller's favorites and recent items into the export's two
 * sections: what she kept — the entity type, its table (`null` for a page),
 * its id — and when, never a copy of the entity. Her kept grid arrangements
 * ride beside them, one entry per grid.
 */
export const shapeEntityLists = (lists: Readonly<AccountEntityLists>) => ({
  favorites: lists.favorites.flatMap(({ entityType, tableName, entityId, createdAt }) =>
    isListedEntity(entityType)
      ? [{ entityType, tableName, entityId, createdAt: iso(createdAt) }]
      : []
  ),
  recentItems: lists.recentItems.flatMap(({ entityType, tableName, entityId, viewedAt }) =>
    isListedEntity(entityType) ? [{ entityType, tableName, entityId, viewedAt: iso(viewedAt) }] : []
  ),
  viewStates: lists.viewStates.map(({ key, state, updatedAt }) => ({
    key,
    state,
    updatedAt: iso(updatedAt),
  })),
})

/** One audit-log entry the caller made: the act only, never its metadata. */
export const shapeAuditEntry = (row: Readonly<AccountAuditEntryRow>) => ({
  action: row.action,
  occurredAt: iso(row.createdAt),
  resourceType: row.resourceType,
  resourceId: row.resourceId,
  result: row.result,
})

/** The mailing lists the caller's address left, as the export lists them, newest first. */
export const shapeEmailSuppressions = (entries: readonly EmailSuppressionEntry[]) =>
  entries.map(({ category, reason, createdAt }) => ({
    category,
    reason,
    createdAt: createdAt.toISOString(),
  }))
