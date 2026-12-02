/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The statistics `sovrium advise --database` reads: each table's record count
 * and its indexes, each with its key columns in order. Read-only, always: SQLite is opened
 * `readonly`, PostgreSQL is read inside a transaction declared `READ ONLY`
 * before its first read. No statement writes; `ANALYZE` is never run, so a
 * table PostgreSQL has never analysed counts what its catalogue says.
 */

import {
  withReadOnlySqlite,
  withShortLivedPostgres,
} from '@/infrastructure/filesystem/install-store-clients'
import type { MeasuredIndex, TableStatistics } from '@/domain/models/app/advise-performance-service'
import type { Database } from 'bun:sqlite'

/** The database to read, as `sovrium start` would boot it. */
export type StatisticsSource =
  | { readonly dialect: 'sqlite'; readonly path: string }
  | { readonly dialect: 'postgres'; readonly url: string }

/** A SQL identifier quoted for SQLite: the table names come from the configuration, never a caller. */
const quoted = (identifier: string): string => `"${identifier.replaceAll('"', '""')}"`

const sqliteTable = (database: Database, table: string): TableStatistics | undefined => {
  const exists = database
    .query<{ readonly name: string }, [string]>(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?"
    )
    .get(table)
  if (exists === null) return undefined
  const counted = database
    .query<{ readonly n: number }, []>(`SELECT count(*) AS n FROM ${quoted(table)}`)
    .get()
  const listed = database
    .query<{ readonly name: string; readonly unique: number; readonly partial: number }, []>(
      `PRAGMA index_list(${quoted(table)})`
    )
    .all()
  const indexes = listed.map((index): MeasuredIndex => {
    const columns = database
      .query<{ readonly seqno: number; readonly name: string | null }, []>(
        `PRAGMA index_info(${quoted(index.name)})`
      )
      .all()
      .toSorted((left, right) => left.seqno - right.seqno)
    // An expression column has no name: such an index is listed with no column.
    return {
      name: index.name,
      columns: columns.some((column) => column.name === null)
        ? []
        : columns.map((column) => String(column.name)),
      uniqueOrPartial: Number(index.unique) === 1 || Number(index.partial) === 1,
    }
  })
  return { table, rows: Number(counted?.n ?? 0), indexes }
}

/** Read the statistics of `tables` from a SQLite file opened read-only. */
export const readSqliteStatistics = (
  path: string,
  tables: readonly string[]
): readonly TableStatistics[] =>
  withReadOnlySqlite(path, (database) =>
    tables.flatMap((table) => {
      const measured = sqliteTable(database, table)
      return measured === undefined ? [] : [measured]
    })
  )

/** Runs one statement and answers its rows. */
export type StatementRunner = (statement: string) => Promise<readonly Record<string, unknown>[]>

/** The first statement on PostgreSQL, before any read. */
export const POSTGRES_READ_ONLY_STATEMENT = 'SET TRANSACTION READ ONLY'

const POSTGRES_COUNTS = `SELECT c.relname AS table_name, c.reltuples AS estimate
  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.nspname = current_schema() AND c.relkind IN ('r', 'p')`

const POSTGRES_INDEXES = `SELECT t.relname AS table_name, ic.relname AS index_name,
    (i.indisunique OR i.indpred IS NOT NULL) AS unique_or_partial,
    CASE WHEN i.indexprs IS NULL THEN (SELECT string_agg(a.attname, ',' ORDER BY k.ord)
       FROM unnest(i.indkey::int2[]) WITH ORDINALITY AS k(attnum, ord)
       JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
       WHERE k.ord <= i.indnkeyatts) END AS columns
  FROM pg_index i
  JOIN pg_class ic ON ic.oid = i.indexrelid
  JOIN pg_class t ON t.oid = i.indrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname = current_schema()`

/**
 * Read the statistics of `tables` through `run`, which executes inside an open
 * transaction: the transaction is declared read-only before the first read, the
 * counts are the catalogue's `reltuples` (`-1`, never analysed, reads as 0).
 */
export const readPostgresStatistics = async (
  run: StatementRunner,
  tables: readonly string[]
): Promise<readonly TableStatistics[]> => {
  await run(POSTGRES_READ_ONLY_STATEMENT)
  const counts = await run(POSTGRES_COUNTS)
  const indexes = await run(POSTGRES_INDEXES)
  return tables.flatMap((table) => {
    const counted = counts.find((row) => row['table_name'] === table)
    if (counted === undefined) return []
    const measured = indexes
      .filter((row) => row['table_name'] === table)
      .map((row): MeasuredIndex => ({
        name: String(row['index_name']),
        columns:
          typeof row['columns'] === 'string' && row['columns'] !== ''
            ? row['columns'].split(',')
            : [],
        uniqueOrPartial: row['unique_or_partial'] === true,
      }))
    return [
      { table, rows: Math.max(0, Math.round(Number(counted['estimate']))), indexes: measured },
    ]
  })
}

/** Seconds to wait for a PostgreSQL connection before refusing. */
const CONNECTION_TIMEOUT_SECONDS = 10

/**
 * The statistics of `tables` in the database `source` names. Throws when the
 * database cannot be opened read-only; it is never opened for writing instead.
 */
export const readTableStatistics = async (
  source: StatisticsSource,
  tables: readonly string[]
): Promise<readonly TableStatistics[]> => {
  if (source.dialect === 'sqlite') return readSqliteStatistics(source.path, tables)
  return withShortLivedPostgres(
    source.url,
    (sql) =>
      sql.begin(async (transaction) =>
        readPostgresStatistics(
          async (statement) =>
            (await transaction.unsafe(statement)) as readonly Record<string, unknown>[],
          tables
        )
      ),
    { connectionTimeout: CONNECTION_TIMEOUT_SECONDS }
  )
}
