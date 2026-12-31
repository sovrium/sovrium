/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The database session a reconciliation of the engine's own indexes runs on
 * (`derived-indexes-step.ts`, `command-search-fts-concurrent.ts`): one
 * short-lived connection, one statement at a time, each one cancelled on the
 * database when the reconciliation is interrupted.
 */

import { SQL } from 'bun'
import { Data, Effect } from 'effect'
import { postgresClientOptions } from '@/infrastructure/database/sql/postgres-client-options'
import { logDebug } from '@/infrastructure/logging/logger'
import { openSqliteDdlDatabase } from '../sql/dialect-ddl'
import type { DatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'

/**
 * Runs one statement and answers its rows. The signal, when given, aborts once
 * the reconciliation is interrupted: the PostgreSQL runner then cancels the
 * statement on the database rather than leaving it to run unawaited.
 */
export type Runner = (
  statement: string,
  params?: readonly unknown[],
  signal?: AbortSignal
) => Promise<readonly Record<string, unknown>[]>

/** A statement of the reconciliation that the database refused. */
export class DerivedIndexStatementError extends Data.TaggedError('DerivedIndexStatementError')<{
  readonly statement: string
  readonly cause: unknown
}> {}

/**
 * Seconds a stopping reconciliation gives its PostgreSQL client to close once
 * its statement is cancelled. A stop does not wait for a build: past this, the
 * connection is closed with whatever it still holds.
 */
const CLOSE_TIMEOUT_SECONDS = 5

/** A short-lived connection to the database, closed once the work is done. */
export const withRunner = <A, E>(
  dialectConfig: Readonly<DatabaseDialectConfig>,
  use: (run: Runner) => Effect.Effect<A, E>
) => {
  if (dialectConfig.dialect === 'sqlite') {
    return Effect.acquireUseRelease(
      Effect.try({
        try: () => openSqliteDdlDatabase(dialectConfig.path),
        catch: (cause) => new DerivedIndexStatementError({ statement: 'open', cause }),
      }),
      (database) =>
        use(
          async (statement, params = []) =>
            database.query(statement).all(...(params as never[])) as Record<string, unknown>[]
        ),
      (database) => Effect.sync(() => database.close())
    )
  }
  return Effect.acquireUseRelease(
    Effect.sync(() => new SQL(postgresClientOptions(dialectConfig.databaseUrl, { max: 1 }))),
    (client) =>
      use(async (statement, params = [], signal) => {
        const query = client.unsafe(statement, [...params])
        // Interrupted: Bun sends PostgreSQL a CancelRequest for this backend, so a
        // build waiting on a lock stops on the database, not only in this process.
        // `void`: `cancel()` answers the query itself, and an event target raises
        // the rejection of a promise its listener returns as an uncaught error,
        // which ends the process.
        signal?.addEventListener('abort', () => void query.cancel(), { once: true })
        try {
          return (await query) as Record<string, unknown>[]
        } catch (cause) {
          // Nobody waits for an interrupted statement: this line is all that says
          // how it ended. The next reconciliation starts from the catalogue again.
          if (signal?.aborted === true) {
            logDebug(
              `[derived-indexes] a statement ended with the reconciliation that was interrupted`,
              {
                statement,
                cause: String(cause),
              }
            )
          }
          throw cause
        }
      }),
    // effect-promise: total -- Bun's SQL close resolves once the pool is drained (or the timeout ends it) and never rejects.
    (client) => Effect.promise(() => client.close({ timeout: CLOSE_TIMEOUT_SECONDS }))
  )
}
