/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import {
  belongsToOrganizations,
  ORGANIZATION_RECORD_KEY,
} from '@/domain/models/app/auth/organizations-service'
import type { RunReadAccess } from './caller-gate'
import type { App } from '@/domain/models/app'

/** The top-level keys of a shaped record that are not a field of the table. */
const ENVELOPE_KEYS = new Set([
  'id',
  'fields',
  'createdAt',
  'updatedAt',
  'createdBy',
  'updatedBy',
  'deletedBy',
  '_display',
  '_aiCompute',
])

/**
 * A hand-started run's envelope: also its `_writeOnly` presence flags, so a
 * step tests whether a value is stored beside the mask its row holds.
 */
const STARTER_ENVELOPE_KEYS = new Set([...ENVELOPE_KEYS, '_writeOnly'])

/**
 * Narrow a shaped record to the fields a `record/list` asked for, keeping its
 * envelope — the id, the timestamps and the display block — as the records
 * API's `?fields=` keeps them.
 */
const selectFields = (
  record: Readonly<Record<string, unknown>>,
  selected: ReadonlySet<string>,
  envelope: ReadonlySet<string> = ENVELOPE_KEYS
): Readonly<Record<string, unknown>> => {
  const keep = (key: string): boolean => envelope.has(key) || selected.has(key)
  const fields = (record['fields'] ?? {}) as Readonly<Record<string, unknown>>
  return {
    ...Object.fromEntries(Object.entries(record).filter(([key]) => keep(key))),
    fields: Object.fromEntries(Object.entries(fields).filter(([key]) => selected.has(key))),
  }
}

export type ShapedRecord = Readonly<Record<string, unknown>>

/**
 * The records narrowed to a `record/list`'s `fields` ({@link selectFields}); a
 * hand-started run's keep their presence flags too. All of them when it lists none.
 */
export const selectedRecords = (
  records: readonly ShapedRecord[],
  context: {
    readonly app: App
    readonly tableName: string
    readonly fields: readonly string[] | undefined
    readonly access: RunReadAccess
  }
): readonly ShapedRecord[] => {
  const { fields, access } = context
  // A record of a customer names its organisation, which no selection leaves out.
  const named = belongsToOrganizations(context.app, context.tableName)
  if (fields === undefined) return records
  const selected = new Set([...fields, ...(named ? [ORGANIZATION_RECORD_KEY] : [])])
  const envelope = access.kind === 'scoped' ? STARTER_ENVELOPE_KEYS : ENVELOPE_KEYS
  return records.map((record) => selectFields(record, selected, envelope))
}
