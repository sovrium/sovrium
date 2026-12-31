/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The rows an import into the app's own tables changes: it has read them
 * already, so each is written by its id, with the fields that change alone. The
 * other records of the run are matched as any seed's are, and inserted.
 */

import type { WriteRowLinks } from './links'
import type { PlannedSeedTable } from '@/application/use-cases/seed/seed-plan'

type Fields = Readonly<Record<string, unknown>>

/** The rows to update, by table and record key. */
export type RowsToUpdate = ReadonlyMap<string, ReadonlyMap<string, string | number>>

/** One row to update, and the values it is given. */
interface KnownRow {
  readonly key: string
  readonly id: string | number
  readonly fields: Fields
}

/** The records whose row is known, apart from the ones to match. */
export const splitKnownRows = <A extends Fields>(
  rows: RowsToUpdate | undefined,
  table: Pick<PlannedSeedTable, 'name' | 'records'>,
  resolved: readonly A[]
): { readonly matched: readonly A[]; readonly updates: readonly (KnownRow & { fields: A })[] } => {
  const known = rows?.get(table.name)
  const all = resolved.map((fields, position) => {
    const key = table.records[position]?.key ?? ''
    return { key, id: known?.get(key), fields }
  })
  return {
    matched: all.flatMap(({ id, fields }) => (id === undefined ? [fields] : [])),
    updates: all.flatMap(({ key, id, fields }) => (id === undefined ? [] : [{ key, id, fields }])),
  }
}

/** Update each row, one after the other. */
export const updateKnownRows = (
  updates: readonly KnownRow[],
  write: WriteRowLinks
): Promise<void> =>
  updates.reduce<Promise<void>>(
    (previous, { key, id, fields }) => previous.then(() => write({ key, id }, fields)),
    Promise.resolve()
  )
