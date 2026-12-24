/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { Effect } from 'effect'
import {
  recordDbRowsReturned,
  recordDbTransactionOpened,
} from '@/infrastructure/telemetry/db-query-counter'
import { InTransactionBody } from './drizzle/transaction-body-guard'
import { executeRawOn } from './sql/dialect-execute'
import { withTransaction } from './transaction'
import type { PortableDb } from './drizzle/db'
import type { SnapshotRead, SnapshotRows } from './drizzle/sqlite-snapshot-read'
import type { DatabaseDialect } from '@/domain/models/process-env/database/database-dialect'
import type { SQL } from 'drizzle-orm'

/** The message a read on one snapshot fails with when asked inside a transaction body. */
export const SNAPSHOT_READ_IN_TRANSACTION_BODY =
  'A read on one snapshot was asked inside a transaction body: ' +
  'a body reads through the `tx` it was given, which already holds one.'

/** What a client offers for several reads on one snapshot (the SQLite client does). */
interface SnapshotReader {
  readonly $readInOneSnapshot?: SnapshotRead
}

/**
 * Run several READS that must see ONE snapshot of the database: every
 * statement answers as of the same moment, so figures read by one agree with
 * rows read by another (the depths of a grouping, a calendar's records and its
 * day counts). The statements are built before, from catalog answers read on
 * the shared client; none may be built from another's rows.
 *
 * Declared, never inferred from SQL text ([internal ref] D6), and never a transaction
 * opened for a read (`server-capacity.md` SC3.4):
 *
 * - **SQLite**: the client's batch (`drizzle/sqlite-snapshot-read.ts`): one
 *   reader runs every statement inside `BEGIN DEFERRED` … `ROLLBACK`, beside
 *   the server, watched by the request as one read, its rows all or none.
 * - **PostgreSQL**: today's transaction, each statement on its `tx`. Under
 *   `READ COMMITTED` each statement takes its own snapshot there; whether to
 *   ask for `REPEATABLE READ, READ ONLY` is an open question, measured first.
 *
 * Either way it records one transaction opened and each statement and its rows
 * as the request's own, as the transaction it replaces did. Inside a
 * transaction body it is refused: that body reads through its `tx`.
 *
 * @param database - the shared client of the `Database` service
 * @param dialect - the engine it speaks
 * @param statements - the reads, in the order their rows are answered
 * @param onFailure - maps a driver failure or a refusal onto the caller's error
 * @returns each statement's rows, in order
 */
export const readInOneSnapshot = <E>(
  database: Readonly<PortableDb>,
  dialect: DatabaseDialect,
  statements: readonly Readonly<SQL>[],
  onFailure: (error: unknown) => E
): Effect.Effect<SnapshotRows, E> =>
  Effect.gen(function* () {
    if (yield* InTransactionBody) {
      return yield* Effect.fail(onFailure(new Error(SNAPSHOT_READ_IN_TRANSACTION_BODY)))
    }
    const batch = (database as Readonly<PortableDb> & SnapshotReader).$readInOneSnapshot
    if (batch === undefined) {
      return yield* withTransaction(
        database,
        (tx) =>
          Effect.forEach(statements, (statement) =>
            Effect.tryPromise({
              try: () => executeRawOn(dialect, tx, statement),
              catch: onFailure,
            })
          ),
        onFailure
      )
    }
    recordDbTransactionOpened()
    const rows = yield* Effect.tryPromise({
      try: (signal) => batch(statements, signal),
      catch: onFailure,
    })
    rows.forEach((read) => recordDbRowsReturned(read.length))
    return rows
  })
