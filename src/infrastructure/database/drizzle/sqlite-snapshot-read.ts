/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { queuedStatementRefusal } from '@/infrastructure/database/sql/statement-abandonment'
import { readBatchOnReader } from './sqlite-reader-routing'
import type { SqliteReaderPool } from './sqlite-reader-pool'
import type { Database as BunSqlite } from 'bun:sqlite'
import type { Logger, SQL } from 'drizzle-orm'
import type { SQLiteDialect } from 'drizzle-orm/sqlite-core'

/** Each statement's rows, in the order the statements were given. */
export type SnapshotRows = readonly (readonly Record<string, unknown>[])[]

/**
 * Several reads on ONE committed snapshot ([internal ref] D6), as the SQLite client
 * runs them for `readInOneSnapshot` (`../read-in-one-snapshot.ts`).
 *
 * With readers, the statements go to ONE reader as one batch, which runs them
 * inside `BEGIN DEFERRED` … `ROLLBACK` beside the server: the server's thread
 * is never held, and the batch is watched, given up and set aside as one read.
 * Without readers (`:memory:`), they run on the writer's connection while it
 * is held alone, inside `BEGIN DEFERRED` … `ROLLBACK`, as a transaction did.
 *
 * Either way each statement is counted as the request's own (the logger tap),
 * as it was inside the transaction this replaces, and the batch is timed as
 * the request's database work.
 *
 * @param caller - the signal of the Effect awaiting the rows: aborted, the
 *   batch on a reader is given up
 */
export type SnapshotRead = (
  statements: readonly Readonly<SQL>[],
  caller?: AbortSignal
) => Promise<SnapshotRows>

/** What a {@link SnapshotRead} runs on: the client's connection, gate and readers. */
export interface SnapshotReadOn {
  readonly client: BunSqlite
  readonly dialect: SQLiteDialect
  readonly logger: Logger
  /** Run `body` while holding the writer's connection alone (the client's gate). */
  readonly exclusive: <A>(body: () => Promise<A>) => Promise<A>
  readonly readers: SqliteReaderPool | undefined
}

/** bun:sqlite's binders take a mutable rest list. */
const bind = (params: readonly unknown[]): never[] => params as never[]

/** Every statement on the writer's connection, held alone, in a read transaction that rolls back. */
const onWriter = (
  on: SnapshotReadOn,
  queries: readonly { readonly sql: string; readonly params: readonly unknown[] }[],
  refusal: (() => Error | undefined) | undefined
): Promise<SnapshotRows> =>
  on.exclusive(async () => {
    const refused = refusal?.()
    if (refused !== undefined) throw refused
    on.client.run('BEGIN DEFERRED')
    try {
      return queries.map(
        (query) =>
          on.client.query(query.sql).all(...bind(query.params)) as Record<string, unknown>[]
      )
    } finally {
      if (on.client.inTransaction) on.client.run('ROLLBACK')
    }
  })

/** The {@link SnapshotRead} of one SQLite client. */
export const snapshotReadOn =
  (on: SnapshotReadOn): SnapshotRead =>
  (statements, caller) => {
    // The client compiles what its session would: drizzle's `SQL`, typed read-only by callers
    const queries = statements.map((statement) => on.dialect.sqlToQuery(statement as SQL))
    queries.forEach((query) => on.logger.logQuery(query.sql, [...query.params]))
    if (on.readers === undefined) {
      return onWriter(on, queries, queuedStatementRefusal(queries[0]?.sql ?? ''))
    }
    const batch = queries.map((query) => ({
      sql: query.sql,
      params: [...query.params],
      shape: 'all' as const,
    }))
    return readBatchOnReader(on.readers, batch, caller) as Promise<SnapshotRows>
  }
