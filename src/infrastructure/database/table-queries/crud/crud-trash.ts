/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { Effect } from 'effect'
import { passingFilterRefusal } from '@/infrastructure/database/sql/db-effect'
import { executeRawTypedOn } from '@/infrastructure/database/sql/dialect-execute'
import {
  checkAuthorshipColumns,
  checkDeletedAtColumn as checkDeletedAtColumnHelper,
  type FilterNode,
} from '../query-helpers/aggregation-helpers'
import { maskedRelation, type LookupReadMaskSpec } from '../query-helpers/lookup-read-mask'
import { projectionWithout } from '../query-helpers/select-list-omission'
import { buildTrashFilters, addTrashSorting } from '../query-helpers/trash-helpers'
import { wrapDatabaseError } from '../statement/error-handling'
import {
  buildAuthorshipJoins,
  buildAuthorshipSelectFields,
  transformRowWithAuthorship,
} from './crud-authorship'
import { tracedRead } from './crud-read'
import type { TenantDialect } from '../statement/tenant-relation'
import type { TableReadError } from '@/application/ports/repositories/tables/table-repository'
import type { Session } from '@/infrastructure/auth/better-auth/schema'
import type { PortableDb } from '@/infrastructure/database/drizzle/db'

/**
 * The trash read's select list: the table's own columns but the omitted ones
 * (`t.*` when none is), then the authorship columns joined in.
 */
const trashSelectClause = (
  db: PortableDb,
  dialect: TenantDialect,
  tableName: string,
  omitColumns: readonly string[] | undefined
) =>
  Effect.gen(function* () {
    const authorship = yield* checkAuthorshipColumns({ runner: db, dialect }, tableName)
    const [, ...joined] = buildAuthorshipSelectFields(authorship)
    const named = yield* projectionWithout(
      { runner: db, dialect },
      tableName,
      undefined,
      omitColumns
    )
    const own =
      named === undefined
        ? [sql.raw('t.*')]
        : named.map((column) => sql`t.${sql.identifier(column)}`)
    // sql-literal: identifier -- fixed authorship column list
    return sql.join([...own, ...joined.map((field) => sql.raw(field))], sql`, `)
  })

/**
 * List soft-deleted records from a table
 *
 * Returns all accessible soft-deleted records (Permissions applied via application layer).
 *
 * @param config - Configuration object
 * @param config.session - Better Auth session
 * @param config.tableName - Name of the table to query
 * @returns Effect resolving to array of soft-deleted records
 */
export function listTrash(
  db: PortableDb,
  dialect: TenantDialect,
  config: {
    readonly session: Readonly<Session>
    readonly tableName: string
    readonly filter?: {
      readonly and?: readonly FilterNode[]
    }
    readonly lookupMasks?: readonly LookupReadMaskSpec[]
    readonly sort?: string
    /** Columns the read never carries (a sheet's document, listed by its recorded summary). */
    readonly omitColumns?: readonly string[]
  }
): Effect.Effect<readonly Record<string, unknown>[], TableReadError> {
  const { tableName, filter, sort, lookupMasks } = config
  const onFailure = wrapDatabaseError(`Failed to list trash from ${tableName}`)
  return tracedRead(
    tableName,
    Effect.gen(function* () {
      const hasDeletedAt = yield* checkDeletedAtColumnHelper({ runner: db, dialect }, tableName)

      if (!hasDeletedAt) {
        return [] as readonly Record<string, unknown>[]
      }

      const selectClause = yield* trashSelectClause(db, dialect, tableName, config.omitColumns)
      // A lookup the reader may not read is evaluated as empty wherever the
      // filter or the sort names it, as the live list does.
      const relation = yield* maskedRelation({ runner: db, dialect }, tableName, lookupMasks, 't')
      const initialQuery = sql`SELECT ${selectClause} FROM ${relation}`

      const authorship = yield* checkAuthorshipColumns({ runner: db, dialect }, tableName)
      const queryWithJoins = buildAuthorshipJoins(dialect, initialQuery, authorship)
      const queryWithWhere = sql`${queryWithJoins} WHERE t.deleted_at IS NOT NULL`
      const queryWithFilters = yield* Effect.try({
        try: () => buildTrashFilters(dialect, queryWithWhere, filter?.and),
        catch: passingFilterRefusal(onFailure),
      })
      const query = addTrashSorting(queryWithFilters, sort)

      const rows = yield* Effect.tryPromise({
        try: () => executeRawTypedOn(dialect.kind, db, query),
        catch: onFailure,
      })

      return rows.map(transformRowWithAuthorship)
    })
  )
}
