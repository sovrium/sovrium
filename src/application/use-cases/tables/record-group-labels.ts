/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The title of each group of a grouped read whose field stores a key a person
 * reads by another name: over a relationship, the linked record's label; over a
 * user field, the account's name. A board's column, or a timeline's lane, is
 * titled as its records print the field, whether it holds items or not.
 *
 * Resolved exactly as a page of records is labelled
 * ({@link enrichRecordsWithRelatedLabels}): as the reader, so a linked record
 * she may not read, or a label field she may not read, gives no label and the
 * group keeps its stored key, as her records do. One statement per related
 * table over the groups answered, never one per group.
 */

import { Effect } from 'effect'
import { isUserReferenceFieldType } from '@/domain/models/app/tables/field-type-classifier-service'
import { findTableByName } from '@/domain/models/app/tables/table-lookup-service'
import { enrichRecordsWithRelatedLabels } from './record-link-enrichment'
import type { GroupPartition } from './aggregation-helpers'
import type { App } from '@/domain/models/app'
import type { TransformedRecord } from '@/domain/models/app/tables/record-transformer-service'

/** The grouping fields whose value is a key: a relationship, or a user field. */
const keyedFieldsOf = (app: App, tableName: string, levels: readonly string[]) => {
  const fields = findTableByName(app.tables, tableName)?.fields ?? []
  return new Set(
    levels.filter((name) => {
      const type = fields.find((field) => field.name === name)?.type
      return type === 'relationship' || (type !== undefined && isUserReferenceFieldType(type))
    })
  )
}

/** Who the labels are resolved for: the reader of the records, as their page is labelled. */
type LabelAudience = Parameters<typeof enrichRecordsWithRelatedLabels>[3]

/**
 * `groups` with a `label` on each group over a keyed field that resolves for
 * this reader. A group with no value, over any other field, or whose key
 * resolves to no other text for her (a record she may not read, one deleted
 * since), is unchanged: no `label`.
 */
export const labelRecordGroups = Effect.fn('tables.label-record-groups')(function* (input: {
  readonly app: App
  readonly tableName: string
  readonly levels: readonly string[]
  readonly groups: readonly GroupPartition[]
  readonly audience: LabelAudience
}) {
  const { app, tableName, levels, groups } = input
  const keyed = keyedFieldsOf(app, tableName, levels)
  // Each keyed group as a record holding its own value, labelled as a record of the page is.
  const asRecords = groups.flatMap((group, index) => {
    const field = levels[group.path.length - 1]
    if (field === undefined || !keyed.has(field) || group.name === '') return []
    const record = { id: String(index), fields: { [field]: group.name } }
    return [{ index, field, record: { ...record, createdAt: null, updatedAt: null } }]
  })
  if (asRecords.length === 0) return groups
  const labelled = yield* enrichRecordsWithRelatedLabels(
    app,
    tableName,
    asRecords.map((entry): TransformedRecord => entry.record),
    input.audience
  )
  const labels = new Map(
    asRecords.flatMap((entry, position) => {
      const shown = (labelled[position] as { readonly _display?: Record<string, unknown> })
        ._display?.[entry.field]
      // A key printed as itself (a record hidden from her, or deleted): no title.
      return typeof shown === 'string' && shown !== entry.record.fields[entry.field]
        ? [[entry.index, shown] as const]
        : []
    })
  )
  return groups.map((group, index) => {
    const label = labels.get(index)
    return label === undefined ? group : { ...group, label }
  })
})
