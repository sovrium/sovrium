/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Read the database an app runs on (SQLite or PostgreSQL) from outside the
 * app, through the engine's read-only adapter, which never creates a database
 * nor writes. On PostgreSQL the reads run in one read-only transaction whose
 * statements stop after three seconds, on a connection that gives up after
 * five; one that gives no answer is waited for once per change
 * (`unanswered-database.ts`).
 */

import { statSync } from 'node:fs'
import { SQL } from 'bun'
import { Cause, Data, Effect } from 'effect'
import { logWarning } from '@/infrastructure/logging/logger'
import { withReadOnlyTx } from './schema/schema-dry-run'
import { postgresClientOptions } from './sql/postgres-client-options'
import { postgresTransactionLike, type TransactionLike } from './sql/sql-execution'
import { answersOf } from './unanswered-database'
import type { DatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'

/** How long one PostgreSQL statement may run, and how long a connection may take. */
const STATEMENT_TIMEOUT_MS = 3000
const CONNECT_TIMEOUT_SECONDS = 5

/** The database could not be opened or read. */
class LiveDatabaseUnread extends Data.TaggedError('LiveDatabaseUnread')<{
  readonly cause: unknown
}> {}

/** What kind of failure this is, by its tag or its class: never the driver's words. */
export const kindOfFailure = (failure: unknown): string => {
  if (typeof failure !== 'object' || failure === null) return typeof failure
  const tagged = failure as { readonly _tag?: unknown; readonly cause?: unknown }
  if (typeof tagged._tag !== 'string') return failure.constructor.name
  return tagged.cause === undefined ? tagged._tag : `${tagged._tag}: ${kindOfFailure(tagged.cause)}`
}

/** Whether nothing is at `path`; a folder that cannot be entered may hold it. */
const isAbsent = (path: string): boolean => {
  try {
    return statSync(path, { throwIfNoEntry: false }) === undefined
  } catch {
    return false
  }
}

/** Whether the app has no SQLite file yet: it holds nothing, and opening it is not needed to know. */
export const hasNoFileYet = (config: DatabaseDialectConfig): boolean =>
  config.dialect === 'sqlite' && config.path !== ':memory:' && isAbsent(config.path)

/** `began` is told once PostgreSQL has opened the transaction, before anything is read. */
const readPostgres = <A>(
  url: string,
  read: (tx: TransactionLike) => Promise<A>,
  began: () => void
) =>
  Effect.acquireUseRelease(
    Effect.sync(
      () =>
        new SQL({
          ...postgresClientOptions(url, { max: 1 }),
          connectionTimeout: CONNECT_TIMEOUT_SECONDS,
        })
    ),
    (client) =>
      Effect.tryPromise({
        try: async () =>
          client.begin('read only', async (session) => {
            began()
            await session.unsafe(`SET LOCAL statement_timeout = ${STATEMENT_TIMEOUT_MS}`)
            return read(postgresTransactionLike(session))
          }),
        catch: (cause) => new LiveDatabaseUnread({ cause }),
      }),
    // effect-promise: total -- `SQL.close()` resolves once the pool is drained and has no rejection path; as the release arm it must stay infallible.
    (client) => Effect.promise(() => client.close())
  )

/**
 * What `read` answers on the database `config` names; `unread`, the kind of
 * failure logged under `failure`, when it cannot be opened, and at once when it
 * gave no answer earlier in the same change. A reading that began and then
 * failed says nothing of the next one: the database answers. `read` answers for
 * its own failures: it never rejects.
 */
export const readLiveDatabase = <A>(
  config: DatabaseDialectConfig,
  read: (tx: TransactionLike) => Promise<A>,
  { unread, failure }: { readonly unread: A; readonly failure: string }
): Effect.Effect<A> => {
  const answers = config.dialect === 'postgres' ? answersOf(config.databaseUrl) : undefined
  if (answers?.isUnanswered() === true) return Effect.succeed(unread)
  const reading = { began: false }
  const answered: Effect.Effect<A, LiveDatabaseUnread> =
    config.dialect === 'postgres'
      ? readPostgres(config.databaseUrl, read, () => {
          reading.began = true
        })
      : // effect-promise: total -- every reader answers for its own failure, so `read` never rejects.
        withReadOnlyTx(config, (tx) => Effect.promise(() => read(tx)))
  return answered.pipe(
    Effect.tapCause((cause) =>
      Effect.sync(() => {
        if (!reading.began) answers?.noAnswer()
        logWarning(failure, { error: kindOfFailure(Cause.squash(cause)) })
      })
    ),
    // effect-swallow: logged above; a database that cannot be opened answers `unread`, never nothing held.
    Effect.catchCause(() => Effect.succeed(unread))
  )
}
