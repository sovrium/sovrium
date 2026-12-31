/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The records a table tool's call named or answered, which the ledger lists
 * beside the call: deleting one of them for good clears the call's input and
 * output (`record-activity-values-sql.ts`).
 *
 * A call names a record by its `id` argument (a read, an update, a delete);
 * it answers one as an object carrying an `id` (a creation, a read, an
 * update), or several as a list of them. An answered record's relationship
 * cells name the linked records whose values it shows (a lookup, a rollup):
 * those are listed too, under their own table. Only ids the answer itself
 * carried are listed, so nothing the caller was not shown. A call to any
 * other tool lists none: an admin or internal read keeps no value to clear.
 */

import { isRecord } from '@/domain/kernel/config-parsing/plain-object'
import { parseJsonText } from '@/domain/kernel/format/json-text'
import { resolveTableTool } from './table-tool-reach'
import type { McpToolResult } from './tool-call-helpers'
import type { McpToolCallRecord } from '@/application/ports/repositories/mcp/mcp-audit-repository'
import type { App } from '@/domain/models/app'
import type { Table } from '@/domain/models/app/tables'

/** A record id as the ledger keeps it: a non-empty string or a number, as text. */
const idText = (value: unknown): readonly string[] =>
  (typeof value === 'string' && value !== '') || typeof value === 'number' ? [String(value)] : []

/** A relationship field of a table: its cells name records of `relatedTable`. */
interface LinkField {
  readonly name: string
  readonly relatedTable: string
}

/** The relationship fields of `table`. */
const linkFieldsOf = (table: Table): readonly LinkField[] =>
  table.fields.flatMap((field) => {
    const { relatedTable } = field as { readonly relatedTable?: unknown }
    return field.type === 'relationship' && typeof relatedTable === 'string'
      ? [{ name: field.name, relatedTable }]
      : []
  })

/** The ids one relationship cell names: an id, an object carrying one, or a list of either. */
const linkedIds = (cell: unknown): readonly string[] =>
  (Array.isArray(cell) ? cell : [cell]).flatMap((value) =>
    isRecord(value) ? idText(value['id']) : idText(value)
  )

/** The records a successful answer carries, and the records their relationship cells name. */
const answeredRecords = (table: Table, result: unknown): readonly McpToolCallRecord[] => {
  const content = (result as Partial<McpToolResult> | undefined)?.content ?? []
  const text = content.map((part) => (part.type === 'text' ? part.text : '')).join('')
  if (text === '') return []
  const answered = parseJsonText(text)
  const links = linkFieldsOf(table)
  return (Array.isArray(answered) ? answered : [answered]).flatMap((row) =>
    isRecord(row)
      ? [
          ...idText(row['id']).map((recordId) => ({ tableName: table.name, recordId })),
          ...links.flatMap((link) =>
            linkedIds(row[link.name]).map((recordId) => ({
              tableName: link.relatedTable,
              recordId,
            }))
          ),
        ]
      : []
  )
}

/** The records the call of `toolName` named in `args` or answered in `result`, each once. */
export const ledgerRecordsOf = (
  app: App,
  call: {
    readonly toolName: string
    readonly args: Record<string, unknown>
    readonly result: unknown
  }
): readonly McpToolCallRecord[] => {
  const resolved = resolveTableTool(app, call.toolName)
  if (resolved === undefined) return []
  const named = idText(call.args['id']).map((recordId) => ({
    tableName: resolved.table.name,
    recordId,
  }))
  return [
    ...new Map(
      [...named, ...answeredRecords(resolved.table, call.result)].map((record) => [
        `${record.tableName}\u0000${record.recordId}`,
        record,
      ])
    ).values(),
  ]
}

/**
 * The tables whose listed records the ledger row of a call holds while it is
 * written (`McpToolCallAuditEntry.heldTables`): those of `records`, for a
 * table tool's successful call, except a delete, which removed the record
 * itself.
 */
export const ledgerHeldTablesOf = (
  app: App,
  call: { readonly toolName: string; readonly succeeded: boolean },
  records: readonly McpToolCallRecord[]
): readonly Table[] => {
  if (!call.succeeded) return []
  const resolved = resolveTableTool(app, call.toolName)
  if (resolved === undefined || resolved.operation === 'delete') return []
  const named = new Set(records.map((record) => record.tableName))
  return (app.tables ?? []).filter((table) => named.has(table.name))
}
