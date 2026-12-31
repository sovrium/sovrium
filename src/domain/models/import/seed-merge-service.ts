/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Two lists imported one after the other into the same table share one seed
 * file. The second keeps the records the first wrote there: until they are
 * seeded they are nowhere else, so writing over them would lose them.
 */

import { SEED_JSONL_THRESHOLD } from '@/domain/models/seed/seed-jsonl'
import { SOURCE_ID_FIELD } from './field-type-mappings'
import { SEED_IMPORT_DIR, type PlannedSeedFile, type SeedRecordOut } from './seed-emission-service'
import type { Adoption } from './match-adoption-service'

/** Where a table's seed file is, relative to the project. */
export const seedFilePath = (table: string, format: PlannedSeedFile['format']): string =>
  `${SEED_IMPORT_DIR}/${table}.${format}`

/** The records an earlier import left in the seed folder, by table. */
export type EarlierRecords = readonly {
  readonly table: string
  readonly records: readonly SeedRecordOut[]
}[]

const sourceIdOf = ({ fields }: SeedRecordOut): string => String(fields[SOURCE_ID_FIELD] ?? '')

/** A planned seed file with the records already in the table's file that it does not replace. */
export const withEarlierRecords = (
  file: PlannedSeedFile,
  earlier: EarlierRecords
): PlannedSeedFile => {
  const keys = new Set(file.records.map((record) => record.key))
  const kept = earlier
    .filter((one) => one.table === file.table)
    .flatMap((one) => one.records.filter((record) => !keys.has(record.key)))
  if (kept.length === 0) return file
  const records = [...kept, ...file.records]
  const format = records.length > SEED_JSONL_THRESHOLD ? 'jsonl' : 'yaml'
  return { ...file, records, format, path: seedFilePath(file.table, format) }
}

/**
 * The planned files with each record under the key an earlier import wrote it
 * under: the files of the lists not read this time still link to that key,
 * though the record has another id in its source now.
 */
export const withEarlierKeys = (
  files: readonly PlannedSeedFile[],
  earlier: EarlierRecords,
  adoptions: readonly Adoption[]
): readonly PlannedSeedFile[] => {
  const keys = new Map<string, { readonly key: string; readonly link: string }>(
    files.flatMap(({ table, records }) => {
      const before = new Map(
        adoptions.filter((one) => one.table === table).map(({ from, to }) => [to, from] as const)
      )
      const known = new Map(
        earlier
          .filter((one) => one.table === table)
          .flatMap((one) => one.records.map((record) => [sourceIdOf(record), record.key] as const))
      )
      return records.flatMap((record) => {
        const id = sourceIdOf(record)
        const key = known.get(id) ?? known.get(before.get(id) ?? '')
        return key === undefined || key === record.key
          ? []
          : [[`@${table}.${record.key}`, { key, link: `@${table}.${key}` }] as const]
      })
    })
  )
  if (keys.size === 0) return files
  const relinked = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(relinked)
    return typeof value === 'string' ? (keys.get(value)?.link ?? value) : value
  }
  return files.map((file) => ({
    ...file,
    records: file.records.map(({ key, fields }) => ({
      key: keys.get(`@${file.table}.${key}`)?.key ?? key,
      fields: Object.fromEntries(
        Object.entries(fields).map(([name, value]) => [name, relinked(value)] as const)
      ),
    })),
  }))
}
