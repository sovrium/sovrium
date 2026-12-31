/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The table names each recorded migration paired with the tables' ids, read
 * from `system.migration_history` (`recordMigration` writes one snapshot per
 * migration), for the reading of a stored table name a row may never change
 * (`table-name-history-service.ts`).
 *
 * Only each table's `id` and `name` are read out of a snapshot, on the
 * database (`jsonb` on PostgreSQL, JSON text on SQLite). The reading is kept
 * per database client until a migration records another snapshot, so a
 * request reads the history once per migration rather than once per call.
 */

import { sql } from 'drizzle-orm'
import {
  tableNameHistory,
  type HistoryTable,
  type TableNameHistory,
  type TableNameSnapshot,
} from '@/domain/models/app/tables/table-name-history-service'
import { qualifiedSystemTable } from './sql/dialect-ddl'
import { executeRawTypedOn, type RawSqlRunner } from './sql/dialect-execute'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'

type Row = Readonly<Record<string, unknown>>

/** The three reads of the history: its key, its snapshots and their tables. */
export const tableNameHistorySql = (
  dialect: DatabaseDialect
): { readonly key: string; readonly versions: string; readonly tables: string } => {
  const history = qualifiedSystemTable(dialect, 'migration_history')
  const kept = `WHERE h.rolled_back_at IS NULL`
  return dialect === 'postgres'
    ? {
        key: `SELECT COUNT(*) AS n, MAX(version) AS v FROM ${history}`,
        versions: `SELECT h.version, EXTRACT(EPOCH FROM h.applied_at) * 1000 AS applied_ms, CAST(h.schema->'authoredTableIds' AS text) AS authored FROM ${history} AS h ${kept} ORDER BY h.version, h.id`,
        tables: `SELECT h.version, t.value->>'id' AS table_id, t.value->>'name' AS table_name
          FROM ${history} AS h CROSS JOIN LATERAL jsonb_array_elements(
            CASE WHEN jsonb_typeof(h.schema->'tables') = 'array' THEN h.schema->'tables' ELSE '[]'::jsonb END
          ) AS t(value) ${kept}`,
      }
    : {
        key: `SELECT COUNT(*) AS n, MAX(version) AS v FROM ${history}`,
        versions: `SELECT h.version, h.applied_at AS applied_ms, CASE WHEN json_valid(h.schema) THEN json_extract(h.schema, '$.authoredTableIds') END AS authored FROM ${history} AS h ${kept} ORDER BY h.version, h.id`,
        tables: `SELECT h.version, json_extract(t.value, '$.id') AS table_id, json_extract(t.value, '$.name') AS table_name
          FROM ${history} AS h, json_each(
            CASE WHEN json_valid(h.schema) AND json_type(h.schema, '$.tables') = 'array'
              THEN json_extract(h.schema, '$.tables') ELSE '[]' END
          ) AS t ${kept}`,
      }
}

/** A stored instant (a `Date`, epoch milliseconds or a date string) as epoch milliseconds. */
export const epochMsOf = (value: unknown): number | undefined => {
  if (value === null || value === undefined) return undefined
  const ms =
    value instanceof Date
      ? value.getTime()
      : typeof value === 'number' || /^-?\d+(\.\d+)?$/.test(String(value))
        ? Number(value)
        : Date.parse(String(value))
  return Number.isFinite(ms) ? ms : undefined
}

/**
 * The ids a snapshot says its author wrote (a JSON array, as text or parsed);
 * `undefined` for a snapshot recorded before it said, read as all written.
 */
const authoredIdsOf = (value: unknown): readonly (number | string)[] | undefined => {
  if (value === null || value === undefined) return undefined
  const parsed = typeof value === 'string' ? (JSON.parse(value) as unknown) : value
  return Array.isArray(parsed)
    ? parsed.filter((id): id is number | string => ['number', 'string'].includes(typeof id))
    : undefined
}

/** The snapshots, oldest first, from the rows of the two history reads. */
export const snapshotsOf = (
  versions: readonly Row[],
  tables: readonly Row[]
): readonly TableNameSnapshot[] => {
  const byVersion = Map.groupBy(tables, (row) => String(row['version']))
  return versions.map((row) => ({
    appliedAtMs: epochMsOf(row['applied_ms']),
    ...((ids) => (ids === undefined ? {} : { authoredIds: ids }))(authoredIdsOf(row['authored'])),
    tables: (byVersion.get(String(row['version'])) ?? []).flatMap((table): HistoryTable[] => {
      const name = table['table_name']
      const id = table['table_id']
      if (typeof name !== 'string') return []
      return id === null || id === undefined ? [{ name }] : [{ id: String(id), name }]
    }),
  }))
}

/** The reading of `snapshots`, the newest of them being the config the database was migrated to. */
export const historyOfSnapshots = (snapshots: readonly TableNameSnapshot[]): TableNameHistory =>
  tableNameHistory(snapshots, snapshots.at(-1)?.tables ?? [], snapshots.at(-1)?.authoredIds)

/** The history read last per database client, with the key it was read under. */
const readings = new WeakMap<object, { readonly key: string; readonly history: TableNameHistory }>()

/** The rows of one statement of {@link tableNameHistorySql}. */
const rowsOf = (dialect: DatabaseDialect, runner: Readonly<RawSqlRunner>, text: string) =>
  // sql-literal: identifier -- the statements name only the history table and its columns
  executeRawTypedOn<Row>(dialect, runner, sql.raw(text))

/**
 * The table-name history of the database `runner` reaches: read again only
 * when a migration recorded another snapshot. Pass the database client, not a
 * transaction, so the reading is kept between calls.
 */
export const tableNameHistoryOn = async (
  runner: Readonly<RawSqlRunner>,
  dialect: DatabaseDialect
): Promise<TableNameHistory> => {
  const statements = tableNameHistorySql(dialect)
  const [counted] = await rowsOf(dialect, runner, statements.key)
  const key = `${String(counted?.['n'] ?? 0)}:${String(counted?.['v'] ?? '')}`
  const kept = readings.get(runner)
  if (kept?.key === key) return kept.history
  const history = historyOfSnapshots(
    snapshotsOf(
      await rowsOf(dialect, runner, statements.versions),
      await rowsOf(dialect, runner, statements.tables)
    )
  )
  readings.set(runner, { key, history })
  return history
}
