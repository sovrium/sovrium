/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * Whether another session is building an index on a PostgreSQL table now.
 *
 * Several servers of one deployment can start together, and each reconciles
 * the indexes it wants. While one builds an index concurrently, the catalogue
 * shows that index as unusable, exactly as after a build a stop cut off. A
 * second server that took it for a cut-off build would drop it (a drop that
 * waits for the build, then removes the finished index) and build it again.
 * So a table some other session is building an index on is left to that
 * session while the server reconciles its other tables.
 *
 * Read from the database's own build progress report, never from a lock this
 * engine takes: it holds a row exactly while a build runs, in any session
 * (another version of the engine, an operator's own statement), and keeps
 * nothing once that session ends, however it ends. Once its other tables are
 * done, a server waits for that build to end ({@link untilIndexBuildsEnd}) and
 * reads the table again: a build that ended usable needs nothing, one cut off
 * is built again.
 */

import { Data, Effect } from 'effect'
import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { logInfo } from '@/infrastructure/logging/logger'

/** A row per index build another session of this database runs on the table named `$1`. */
const INDEX_BUILD_IN_PROGRESS = `SELECT 1 AS building
  FROM pg_stat_progress_create_index p
  JOIN pg_class t ON t.oid = p.relid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE p.pid <> pg_backend_pid() AND n.nspname = current_schema() AND t.relname = $1
  LIMIT 1`

/** One read of the database: a statement and its bound values, answering its rows. */
export type CatalogQuery = (
  statement: string,
  params: readonly unknown[]
) => Promise<readonly unknown[]>

/** Whether another session is building an index on `relation` (see the module header). */
export const isIndexBeingBuilt = async (query: CatalogQuery, relation: string): Promise<boolean> =>
  (await query(INDEX_BUILD_IN_PROGRESS, [relation])).length > 0

/**
 * Wait until every index build on `relation` has ended. A concurrent build
 * holds the table's `SHARE UPDATE EXCLUSIVE` lock for its whole length, and
 * that mode conflicts with itself, so taking it waits for the builder and no
 * longer. The app's reads and writes take modes it does not conflict with, so
 * they never queue behind the wait. The lock is released at once.
 */
export const untilIndexBuildsEnd = async (
  run: (statement: string) => Promise<unknown>,
  quotedRelation: string
): Promise<void> => {
  await run('BEGIN')
  try {
    await run(`LOCK TABLE ${quotedRelation} IN SHARE UPDATE EXCLUSIVE MODE`)
    await run('COMMIT')
  } catch (cause) {
    await run('ROLLBACK').catch(() => undefined)
    throw cause
  }
}

/** A read of the build progress, or a wait for a build, that the database refused. */
class IndexBuildWaitError extends Data.TaggedError('IndexBuildWaitError')<{
  readonly relation: string
  readonly cause: unknown
}> {}

/** One statement on the reconciliation's session, cancelled on the database when `signal` aborts. */
type SessionRun = (
  statement: string,
  params: readonly unknown[],
  signal: AbortSignal
) => Promise<readonly unknown[]>

/**
 * Whether another session builds an index on `relation`, as an Effect: a read
 * the database refuses is logged under `label` and answered `undefined`, and
 * the caller leaves the table as it is.
 */
export const indexBuildInProgress = (
  run: SessionRun,
  relation: string,
  label: string
): Effect.Effect<boolean | undefined> =>
  Effect.tryPromise({
    try: (signal) => isIndexBeingBuilt((sql, params) => run(sql, params, signal), relation),
    catch: (cause) => new IndexBuildWaitError({ relation, cause }),
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.logWarning(
        `${label} the index builds on ${relation} could not be read; its indexes are left as they are until the next start`,
        cause
      )
    ),
    Effect.map((building): boolean | undefined => building),
    // effect-swallow: without knowing whether another server builds on the table, dropping its unusable index could undo that build; the table is left as it is until the next start.
    Effect.orElseSucceed(() => undefined)
  )

/**
 * {@link untilIndexBuildsEnd} as an Effect on the reconciliation's session.
 * The wait is never silent: `say` gets one line under `label` when it starts,
 * naming the table, and one more once the build has ended. A refusal is logged
 * as a warning instead of the second line, and the table read again
 * regardless; a stop interrupts the wait and says nothing more.
 */
export const waitForIndexBuilds = (
  run: SessionRun,
  relation: string,
  label: string,
  say: (message: string) => void = logInfo
): Effect.Effect<void> =>
  Effect.sync(() =>
    say(`${label} the server waits for the index build of another session on "${relation}"`)
  ).pipe(
    Effect.andThen(
      Effect.tryPromise({
        try: (signal) =>
          untilIndexBuildsEnd((sql) => run(sql, [], signal), quoteSqlIdentifier(relation)),
        catch: (cause) => new IndexBuildWaitError({ relation, cause }),
      })
    ),
    Effect.tap(() =>
      Effect.sync(() => say(`${label} the index build of another session on "${relation}" ended`))
    ),
    Effect.tapError((error) =>
      Effect.logWarning(
        `${label} the wait for the index build of another session on "${relation}" ended in an error`,
        error.cause
      )
    ),
    // effect-swallow: the table is read again either way; a build still running is then left to its builder.
    Effect.ignore
  )
