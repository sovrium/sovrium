/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import { DatabaseError } from '@/infrastructure/database'
import { listTableColumns } from '@/infrastructure/database/sql/dialect-introspection'
import { databaseTableName } from '../statement/validation'
import type { MaskingRunner } from './lookup-read-mask'

/**
 * The projection a read names once `omitted` columns are left out of it: a
 * sheet's document, which a list replaces by the summary recorded beside it.
 * With no projection (`SELECT *`), every column of the read relation but the
 * omitted ones, as its live catalog lists them (a view's computed columns
 * included); with one, the same list less the omitted names. Nothing to omit
 * leaves the projection as it was.
 */
export const projectionWithout = (
  { runner, dialect }: MaskingRunner,
  tableName: string,
  columns: readonly string[] | undefined,
  omitted: readonly string[] | undefined
): Effect.Effect<readonly string[] | undefined, DatabaseError> => {
  if (omitted === undefined || omitted.length === 0) return Effect.succeed(columns)
  const left = new Set(omitted)
  if (columns !== undefined && columns.length > 0) {
    return Effect.succeed(columns.filter((name) => !left.has(name)))
  }
  return Effect.tryPromise({
    try: async () =>
      (await listTableColumns(dialect.kind, runner, databaseTableName(tableName)))
        .map((column) => column.name)
        .filter((name) => !left.has(name)),
    catch: (error) => new DatabaseError(`Failed to resolve projection for ${tableName}`, error),
  })
}
