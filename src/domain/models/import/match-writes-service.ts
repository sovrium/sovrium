/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * What an import into the app's own tables writes to its database: a new
 * record whole, and of one the app has, the values that change alone, on that
 * very row. A record nothing changes in is not written to at all.
 */

import { SOURCE_ID_FIELD } from './field-type-mappings'
import { writtenValues, type ComparedRecord, type ComparedTable } from './match-compare-service'
import type { Adoption } from './match-adoption-service'

/** One record to write. */
export interface RecordWrite {
  readonly key: string
  /** The row it changes, by its database id; none for a record the app does not have. */
  readonly row?: string | number
  readonly fields: Readonly<Record<string, unknown>>
}

/** The records a run writes, by table. */
export type RecordWrites = ReadonlyMap<string, readonly RecordWrite[]>

const writeOf = (record: ComparedRecord, isAdopted: boolean): readonly RecordWrite[] => {
  const { id, key, kind, row, createdAt } = record
  const values = writtenValues(record)
  if (kind === 'deleted') return []
  if (kind === 'new') {
    const created = createdAt === undefined ? {} : { created_at: createdAt }
    return [{ key, fields: { [SOURCE_ID_FIELD]: id, ...values, ...created } }]
  }
  if (row === undefined || (Object.keys(values).length === 0 && !isAdopted)) return []
  return [{ key, row, fields: { [SOURCE_ID_FIELD]: id, ...values } }]
}

/** What one import writes, table by table; a table with nothing to write is there, empty. */
export const recordWritesOf = (
  compared: readonly ComparedTable[],
  adoptions: readonly Adoption[]
): RecordWrites =>
  new Map(
    compared.map(({ table, records }) => {
      const adopted = new Set(adoptions.filter((one) => one.table === table).map((one) => one.to))
      return [table, records.flatMap((record) => writeOf(record, adopted.has(record.id)))] as const
    })
  )
