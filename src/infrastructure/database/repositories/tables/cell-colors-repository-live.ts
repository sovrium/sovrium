/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { sql } from 'drizzle-orm'
import { Effect } from 'effect'
import {
  CellColorsDatabaseError,
  CellColorsRepository,
  type CellColorsEntry,
} from '@/application/ports/repositories/tables/cell-colors-repository'
import { ValidationError } from '@/domain/errors'
import {
  applyCellPaintWrite,
  CELL_COLORS_COLUMN,
  CELL_COLORS_SIZE_REFUSAL,
  exceedsCellColorsSize,
  parseStoredCellPaint,
  serializeCellPaint,
} from '@/domain/models/app/tables/cell-colors-service'
import { getPhysicalTableName } from '@/infrastructure/database/lookup/lookup-field-kinds'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import {
  andWritableWithinReach,
  layerWithinOrganization,
  tenantRelation,
  tenantTarget,
  type TenantDialect,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'
import { withPromiseTransaction } from '@/infrastructure/database/transaction'
import type { CommittedRowChange } from '@/application/ports/services/record-change-feed'
import type { PortableTx } from '@/infrastructure/database/drizzle/db'

/**
 * The stored colours of one record, merged with its write, written back; the
 * record's row before and after, or `undefined` when no row has that id.
 */
const applyOne = async (
  tx: Readonly<PortableTx>,
  dialect: TenantDialect,
  target: {
    readonly tableName: string
    readonly relation: string
    readonly declared: ReadonlySet<string>
  },
  entry: CellColorsEntry
): Promise<CommittedRowChange | undefined> => {
  const column = sql.identifier(CELL_COLORS_COLUMN)
  const rows = await executeRawOn(
    dialect.kind,
    tx,
    sql`SELECT * FROM ${tenantRelation(dialect, target.relation)} WHERE id = ${entry.id}`
  )
  const previous = rows[0]
  const stored = parseStoredCellPaint(previous?.[CELL_COLORS_COLUMN], target.declared)
  const write = { fills: entry.colors, texts: entry.textColors }
  const next = serializeCellPaint(applyCellPaintWrite(stored, write))
  // Bounded over fills and text colours together. Refused inside the
  // transaction: the whole list is rolled back.
  if (exceedsCellColorsSize(next)) throw new ValidationError(CELL_COLORS_SIZE_REFUSAL)
  const value = next === undefined ? sql`NULL` : dialect.sql.bindJsonText(next)
  const written = await executeRawOn(
    dialect.kind,
    tx,
    sql`UPDATE ${tenantTarget(dialect, target.relation)} SET ${column} = ${value} WHERE id = ${entry.id}${andWritableWithinReach(dialect, target.relation)} RETURNING *`
  )
  const row = written[0]
  return previous === undefined || row === undefined
    ? undefined
    : { tableName: target.tableName, event: 'update', recordId: String(row['id']), row, previous }
}

/**
 * Drizzle implementation of the hand-colour port. It writes the table's
 * physical relation (the base table under a view-backed one), the colour
 * column only, every value bound as a parameter, in one transaction.
 */
export const CellColorsRepositoryLive = layerWithinOrganization(CellColorsRepository, {
  apply:
    (db, dialect) =>
    ({ table, entries }) => {
      if (entries.length === 0) return Effect.succeed([])
      const target = {
        tableName: table.name,
        relation: getPhysicalTableName(table),
        declared: new Set(table.fields.map((field) => field.name)),
      }
      return withPromiseTransaction(
        db,
        // One record after another inside one transaction: all or none.
        (tx) =>
          entries.reduce<Promise<readonly CommittedRowChange[]>>(async (previous, entry) => {
            const written = await previous
            const change = await applyOne(tx, dialect, target, entry)
            return change === undefined ? written : [...written, change]
          }, Promise.resolve([])),
        (cause) =>
          cause instanceof ValidationError ? cause : new CellColorsDatabaseError({ cause })
      ).pipe(Effect.withSpan('tables.apply-cell-colors'))
    },
})
