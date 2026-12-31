/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * `sovrium seed --mode upsert` — which rows of a replay would change.
 *
 * A row already holding every value its seed record writes is left alone, not
 * rewritten, so replaying the same seed changes no row; the run counts it as
 * unchanged. Only the other rows reach the batch upsert (`write.ts`).
 *
 * Each row is compared in the form the upsert would store it — a lone account
 * id in a multi-person field is a list of one — and without the columns an
 * update never rewrites. Its files are worked out as storage keys first and
 * stored only for the rows the upsert writes, so an unchanged row stores none.
 */

import { sql } from 'drizzle-orm'
import { insertOnlyColumnsOf } from '@/domain/models/app/tables/insert-only-field-service'
import { storedValuesIn } from '@/domain/models/app/tables/user-list-field-service'
import { isUnchangedSeedRow, matchesMergeKey } from '@/domain/models/seed/seed-replay-service'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { tenantRelation } from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { emptyKeyIndex, resolveSeedFields, withKey } from './resolve'
import type { SeedKeyIndex, SeedResolveContext } from './resolve'
import type { PlannedSeedTable } from '@/application/use-cases/seed/seed-plan'
import type { App } from '@/domain/models/app'
import type { TenantDatabase } from '@/infrastructure/database/table-queries/statement/tenant-relation'

/** The rows a replay of `table` would change, those it would insert, and how many it leaves. */
export const partitionReplay = async (
  { client, dialect }: TenantDatabase,
  table: Pick<PlannedSeedTable, 'name' | 'mergeOn'>,
  rows: readonly Readonly<Record<string, unknown>>[],
  app: Readonly<App>
): Promise<{
  readonly changed: readonly Record<string, unknown>[]
  readonly unchanged: number
  /** The changed rows matching no row the table holds: the ones the upsert inserts. */
  readonly fresh: ReadonlySet<Readonly<Record<string, unknown>>>
  /** The rows the upsert adds, in order: `fresh`, and those whose only match is in the bin. */
  readonly added: readonly Readonly<Record<string, unknown>>[]
}> => {
  const held = await executeRawOn(
    dialect.kind,
    client,
    sql`SELECT * FROM ${tenantRelation(dialect, table.name)}`
  )
  const insertOnly = insertOnlyColumnsOf(app.tables, table.name)
  const changed = rows.filter((fields) => {
    const stored = storedValuesIn(app.tables, table.name, fields)
    return !isUnchangedSeedRow(held, table.mergeOn, stored, insertOnly)
  })
  const fresh = new Set(
    changed.filter((fields) => !held.some((row) => matchesMergeKey(row, table.mergeOn, fields)))
  )
  const live = held.filter((row) => (row['deleted_at'] ?? null) === null)
  const added = changed.filter(
    (fields) => !live.some((row) => matchesMergeKey(row, table.mergeOn, fields))
  )
  return { changed, fresh, added, unchanged: rows.length - changed.length }
}

/**
 * Store the files of the rows a replay writes: each seed record whose
 * resolved row is in `changed`, its `@asset:` fields only, under the key the
 * comparison already worked out.
 */
export const storeChangedAssets = async (
  context: SeedResolveContext,
  table: PlannedSeedTable,
  rows: readonly Readonly<Record<string, unknown>>[],
  changed: readonly Readonly<Record<string, unknown>>[]
): Promise<void> => {
  const written = table.records.filter((_, position) => changed.includes(rows[position] ?? {}))
  await written.reduce<Promise<unknown>>(
    (previous, record) =>
      previous.then(() => {
        const assets = Object.entries(record.fields).filter(
          ([, value]) => value.kind === 'asset' || value.kind === 'assets'
        )
        if (assets.length === 0) return undefined
        const target = { table: table.name, key: record.key }
        return resolveSeedFields(context, emptyKeyIndex, Object.fromEntries(assets), target)
      }),
    Promise.resolve()
  )
}

/** Match every seeded key back to the row `upsert` merged it onto. */
export const indexUpsertedKeys = (
  { client, dialect }: TenantDatabase,
  index: SeedKeyIndex,
  table: PlannedSeedTable,
  resolved: readonly Record<string, unknown>[]
): Promise<SeedKeyIndex> => {
  const matches = (
    row: Readonly<Record<string, unknown>>,
    fields: Readonly<Record<string, unknown>>
  ): boolean => matchesMergeKey(row, table.mergeOn, fields)
  return executeRawOn(
    dialect.kind,
    client,
    sql`SELECT * FROM ${tenantRelation(dialect, table.name)}`
  ).then((rows) =>
    table.records.reduce<SeedKeyIndex>((carried, record, position) => {
      const fields = resolved[position]
      const row = fields === undefined ? undefined : rows.find((one) => matches(one, fields))
      const id = row?.id
      return typeof id === 'string' || typeof id === 'number'
        ? withKey(carried, table.name, record.key, id)
        : carried
    }, index)
  )
}
