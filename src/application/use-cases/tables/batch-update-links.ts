/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { getManyToManyFieldSpecs } from './many-to-many-fields'
import { removedLinksOf, splitManyToManyFields } from './record-link-enrichment'
import type { LinkReader } from './linked-row-visibility'
import type { BatchRecordLinkWrites } from '@/application/ports/repositories/tables/record-links'
import type { App } from '@/domain/models/app'

/** One record of a batch update, as asked. */
interface BatchUpdateRecord {
  readonly id: string
  readonly fields?: Record<string, unknown>
}

/**
 * A batch update's records without their many-to-many lists, and the links
 * each list adds and removes: what a single update does for its one record,
 * for every record of the batch. A many-to-many field has no column, so its
 * list is taken out of the row and written beside it; a list sent empty
 * removes the links its writer may read. A table with no such field is
 * answered as it is, at no read.
 */
export const splitBatchUpdateLinks = Effect.fn('tables.split-batch-update-links')(function* <
  R extends BatchUpdateRecord,
>(
  table: {
    readonly app: App
    readonly tableName: string
    /** Whose read rules decide which links a cleared list removes. */
    readonly linkReader: LinkReader | undefined
  },
  records: readonly R[]
) {
  const { app, tableName, linkReader: reader } = table
  const m2mSpecs = getManyToManyFieldSpecs(app.tables, tableName)
  const noLinks: Readonly<Record<string, BatchRecordLinkWrites>> = {}
  if (m2mSpecs.length === 0) return { rows: records, links: noLinks }
  const names = new Set(m2mSpecs.map((spec) => spec.fieldName))
  const naming = records.filter((record) =>
    Object.keys(record.fields ?? {}).some((field) => names.has(field))
  )
  const entries = yield* Effect.forEach(naming, (record) => {
    const fields = record.fields ?? {}
    const { links } = splitManyToManyFields(fields, m2mSpecs)
    return Effect.map(
      removedLinksOf({ app, tableName, recordId: record.id, reader, m2mSpecs, fields }),
      (unlinks) => [String(record.id), { links, unlinks }] as const
    )
  })
  const rows = records.map((record) =>
    record.fields === undefined
      ? record
      : { ...record, fields: splitManyToManyFields(record.fields, m2mSpecs).baseFields }
  )
  return { rows, links: Object.fromEntries(entries) }
})
