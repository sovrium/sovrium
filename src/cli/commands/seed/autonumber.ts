/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * A seed that writes an autonumber's values: a row it gives no number, and the
 * next new row, continue after the highest.
 *
 * The rows of the load itself are numbered before they are written
 * (`seed-number-service.ts`), so both engines give the same numbers. A load in
 * which no added row carries a number leaves them to the database.
 *
 * The next new row needs nothing on SQLite: its autonumber trigger numbers it
 * after the largest number in the column. PostgreSQL numbers it from the
 * column's sequence, which a row inserted with its own number does not move, so
 * it would be given a number a seeded row already holds. After a table
 * whose seed wrote autonumber values, its sequence is moved to the highest
 * number the column holds.
 */

import { sql } from 'drizzle-orm'
import { findSeedTable, type SeedTableConfig } from '@/application/use-cases/seed/seed-config'
import {
  isMissingNumber,
  numberMissingRows,
  partlyNumberedFields,
  withoutMissingNumbers,
} from '@/domain/models/seed/seed-number-service'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { tableIdentifier } from '@/infrastructure/database/table-queries/statement/validation'
import type { PlannedSeedTable } from '@/application/use-cases/seed/seed-plan'
import type { SeedValue } from '@/application/use-cases/seed/seed-values'
import type { DatabaseService } from '@/infrastructure/database/drizzle/layer'

type Row = Readonly<Record<string, unknown>>

/** The autonumber fields of the table named `name`. */
const autonumberFieldsOf = (tables: readonly SeedTableConfig[], name: string): readonly string[] =>
  (findSeedTable(tables, name)?.fields ?? [])
    .filter((field) => field.type === 'autonumber')
    .map((field) => field.name)

/** `rows` of `table`, none carrying a number left empty in its file. */
export const withoutEmptyNumbers = (
  tables: readonly SeedTableConfig[],
  table: Pick<PlannedSeedTable, 'name'>,
  rows: readonly Row[]
): readonly Row[] => {
  const fields = autonumberFieldsOf(tables, table.name)
  return fields.length === 0 ? rows : rows.map((row) => withoutMissingNumbers(row, fields))
}

/**
 * The rows a run adds to `table`, in the same order, each one without a number
 * given its own when others carry theirs. The highest number held is read over
 * the whole table, the bin and every organisation included, as its unique
 * index is; a text an older load left there counts for nothing.
 */
export const numberAddedRows = (
  { client, dialect }: Pick<DatabaseService, 'client' | 'dialect'>,
  table: Pick<PlannedSeedTable, 'name'>,
  tables: readonly SeedTableConfig[],
  rows: readonly Row[]
): Promise<readonly Row[]> =>
  partlyNumberedFields(rows, autonumberFieldsOf(tables, table.name)).reduce(
    (previous, field) =>
      previous.then(async (numbered) => {
        const [held] = await executeRawOn(
          dialect.kind,
          client,
          sql`SELECT MAX(CAST(${sql.identifier(field)} AS INTEGER)) AS highest FROM ${tableIdentifier(table.name)}`
        )
        return numberMissingRows(numbered, field, Number(held?.['highest'] ?? 0))
      }),
    Promise.resolve(rows)
  )

/** Whether a planned value carries a number. */
const carriesNumber = (value: SeedValue | undefined): boolean =>
  value !== undefined && !(value.kind === 'literal' && isMissingNumber(value.value))

/** Move the sequence of every autonumber field `table`'s seed wrote to its column's highest number. */
export const alignSeededAutonumbers = async (
  { client, dialect }: DatabaseService,
  table: Pick<PlannedSeedTable, 'name' | 'records'>,
  tables: readonly SeedTableConfig[]
): Promise<void> => {
  if (dialect.kind === 'sqlite') return
  const written = autonumberFieldsOf(tables, table.name).filter((name) =>
    table.records.some((record) => carriesNumber(record.fields[name]))
  )
  // A table served through a view keeps its rows, and the sequence, in `<name>_base`.
  const base = `${table.name}_base`
  await written.reduce<Promise<unknown>>(
    (previous, column) =>
      previous.then(() =>
        executeRawOn(
          dialect.kind,
          client,
          sql`SELECT setval(pg_get_serial_sequence(CASE WHEN to_regclass(${base}) IS NULL THEN ${table.name} ELSE ${base} END, ${column}), highest) FROM (SELECT MAX(${sql.identifier(column)}) AS highest FROM ${tableIdentifier(table.name)}) AS numbered WHERE highest IS NOT NULL`
        )
      ),
    Promise.resolve()
  )
}
