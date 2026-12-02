/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { TableRepository } from '@/application/ports/repositories/tables/table-repository'
import { parseJsonObjectCell } from '@/domain/kernel/sql/sqlite-json-cell'
import { parseBucketFileUrl } from '@/domain/kernel/url/bucket-file-url'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { buildSystemSession } from '../../build-guest-session'
import { runReadAccess } from '../record/caller-gate'
import { isRecord } from './run'
import type { AutomationContext } from '../shared'
import type { App } from '@/domain/models/app'

/**
 * A RECORD'S ATTACHMENT FIELD, as a file reference and `attachTo` read it:
 * which column is one (and whether it holds a list), the storage key each of
 * its cells names, and the record itself — read as the run reads records, so a
 * record or a field its reader may not see is not found.
 */

/** The storage key one attachment cell value names (a key, or a metadata object's URL). */
export const attachmentKey = (value: unknown): string | undefined => {
  const parsed = parseJsonObjectCell(value) ?? value
  if (typeof parsed === 'string' && parsed !== '') return parsed
  if (isRecord(parsed) && typeof parsed['url'] === 'string') {
    return parseBucketFileUrl(parsed['url'])?.key
  }
  if (isRecord(parsed) && typeof parsed['key'] === 'string') return parsed['key']
  return undefined
}

/** The cells of an attachment field: a multiple-attachments field holds a list. */
export const attachmentCells = (value: unknown): readonly unknown[] => {
  const parsed = typeof value === 'string' && value.startsWith('[') ? safeJson(value) : value
  return Array.isArray(parsed) ? parsed : value === null || value === undefined ? [] : [value]
}

const safeJson = (text: string): unknown => {
  try {
    return JSON.parse(text) as unknown
  } catch {
    return text
  }
}

/**
 * The column a reference or an `attachTo` names: `true` for a list of files,
 * `false` for one, or why it is not an attachment field. `subject` names who
 * named it in the message.
 */
export const attachmentColumnKind = (
  app: App,
  table: string,
  field: string,
  subject: string
): boolean | string => {
  const declared = findTableByName(app.tables, table)
  if (declared === undefined) return `${subject} names table "${table}", which is not declared`
  const column = declared.fields.find((f) => f.name === field)
  if (column === undefined)
    return `${subject} names field "${table}.${field}", which is not declared`
  if (column.type === 'single-attachment') return false
  if (column.type === 'multiple-attachments') return true
  return `${subject} field "${table}.${field}" is not an attachment field`
}

/** The record a `{ record }` reference names, as the run's reader may read it, or `null`. */
export const readableRow = Effect.fn('automations.read-attachment-record')(function* (
  table: string,
  id: string,
  field: string,
  scope: { readonly app: App; readonly automation: AutomationContext }
) {
  const access = yield* runReadAccess(scope.app, scope.automation, table)
  if (access.kind === 'refused') return null
  const row = yield* (yield* TableRepository).getRecord(buildSystemSession(), table, id)
  if (row === null || access.kind === 'system') return row
  return access.scope.admits(row) && access.scope.readsColumn(field, row) ? row : null
})
