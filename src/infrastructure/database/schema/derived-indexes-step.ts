/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The derived indexes, brought in line with how the app reads each table, at
 * every start.
 *
 * Runs after the migration and outside its transaction, on the path that
 * migrates nothing too: the checksum hashes `app.tables` alone, so an index a
 * page's data source asks for would otherwise never be built on an unchanged
 * table. For each table it reads the indexes the catalogue holds, then:
 *
 * - **adopts** an existing valid b-tree index (any name, neither partial nor an
 *   expression) over exactly the wanted columns, in order, and builds nothing
 *   beside it;
 * - **creates** each other wanted index, named `sovrium_…`; on PostgreSQL with
 *   `CREATE INDEX CONCURRENTLY`, so a large table stays writable;
 * - **drops** each `sovrium_…` index no longer wanted, one holding a wanted
 *   name over other columns, and one PostgreSQL marked invalid after a failed
 *   build; the same reconciliation builds the wanted ones again;
 * - **leaves** a PostgreSQL table another session is building an index on to
 *   that session (`index-build-in-progress.ts`): another server of the
 *   deployment starting at the same time.
 *
 * It touches no index it did not name. A statement that fails is logged with
 * its cause and never stops the start: the table is read without that index,
 * and the next start tries again.
 *
 * **When it runs.** On SQLite, inside the start, as the last step of the
 * schema: an index is built in one statement holding the database's only
 * write lock, so building it while the server answers would block every write
 * for the same time instead. On PostgreSQL a server starts it once it is
 * listening ({@link derivedIndexesAfterListen}, `derived-index-reconciler-live.ts`):
 * a concurrent build on a large table takes minutes, and a start that waited
 * for it would answer nothing meanwhile. A command that never serves
 * (`sovrium migrate`, a build) reconciles inline, before it exits.
 *
 * **No lock bound.** A concurrent build waits for every transaction open on
 * its table, and nothing waits on the reconciliation any more, so it waits as
 * long as they last and completes once they end. A server that stops during a
 * build cancels its statement on the database (the query is cancelled, then
 * the client closed); the invalid index it leaves is dropped and built again
 * by the next reconciliation.
 */

import { SQL } from 'bun'
import { Data, Effect } from 'effect'
import { quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import {
  DERIVED_INDEX_PREFIX,
  deriveAppIndexes,
  isStructuralIndexName,
  type DerivedIndex,
} from '@/domain/models/app/tables/derived-index-service'
import {
  SQLITE_MEMORY_PATH,
  type DatabaseDialectConfig,
} from '@/domain/models/process-env/database/database-dialect'
import { postgresClientOptions } from '@/infrastructure/database/sql/postgres-client-options'
import { logDebug } from '@/infrastructure/logging/logger'
import { getPhysicalTableName } from '../lookup/lookup-view-generators'
import { openSqliteDdlDatabase } from '../sql/dialect-ddl'
import { indexBuildInProgress, waitForIndexBuilds } from './index-build-in-progress'
import type { App } from '@/domain/models/app'
import type { Table } from '@/domain/models/app/tables'

/** The prefix of every warning this reconciliation logs. */
const LABEL = '[derived-indexes]'

/** One index of a table, as the catalogue lists it. */
export interface CatalogIndex {
  readonly name: string
  /** Its key columns, in order; empty when it indexes an expression. */
  readonly columns: readonly string[]
  /** Whether it carries a `WHERE`, indexes an expression or is not a b-tree: never adopted. */
  readonly partialOrExpression: boolean
  /** PostgreSQL's `indisvalid`: `false` after a failed concurrent build. */
  readonly valid: boolean
}

/** What one table needs: the indexes to drop, then the ones to create. */
export interface DerivedIndexPlan {
  readonly drops: readonly string[]
  readonly creates: readonly DerivedIndex[]
}

const sameColumns = (left: readonly string[], right: readonly string[]): boolean =>
  left.length === right.length && left.every((column, position) => right[position] === column)

/** Whether `existing` serves the reads `index` is wanted for: valid, plain, same columns. */
const serves = (existing: CatalogIndex, index: DerivedIndex): boolean =>
  existing.valid && !existing.partialOrExpression && sameColumns(existing.columns, index.columns)

/**
 * Compare a table's catalogue with the derived indexes it wants: drop each
 * `sovrium_…` index that is not a wanted one as wanted (another name, other
 * columns, or invalid), create each wanted one no remaining index already
 * serves with exactly its columns. An invalid index is never adopted: it is
 * kept up to date by writes but never read. An index `engineMade` names is
 * never dropped: a table the app names `sovrium_…` gives its primary key and
 * its unique indexes the derived prefix.
 */
export const planDerivedIndexes = (
  catalog: readonly CatalogIndex[],
  wanted: readonly DerivedIndex[],
  engineMade: (name: string) => boolean = () => false
): DerivedIndexPlan => {
  const drops = catalog
    .filter(
      (index) =>
        index.name.startsWith(DERIVED_INDEX_PREFIX) &&
        !engineMade(index.name) &&
        !wanted.some((want) => want.name === index.name && serves(index, want))
    )
    .map((index) => index.name)
  const kept = catalog.filter((index) => !drops.includes(index.name))
  const creates = wanted.filter((index) => !kept.some((existing) => serves(existing, index)))
  return { drops, creates }
}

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

const POSTGRES_CATALOG = `SELECT ic.relname AS name, i.indisvalid AS valid,
    (i.indpred IS NOT NULL OR i.indexprs IS NOT NULL OR am.amname <> 'btree') AS partial_or_expression,
    (SELECT string_agg(a.attname, ',' ORDER BY k.ord)
       FROM unnest(i.indkey::int2[]) WITH ORDINALITY AS k(attnum, ord)
       JOIN pg_attribute a ON a.attrelid = i.indrelid AND a.attnum = k.attnum
       WHERE k.ord <= i.indnkeyatts) AS columns
  FROM pg_index i
  JOIN pg_class ic ON ic.oid = i.indexrelid
  JOIN pg_am am ON am.oid = ic.relam
  JOIN pg_class t ON t.oid = i.indrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname = current_schema() AND t.relname = $1`

const SQLITE_CATALOG = `SELECT il.name AS name, il.partial AS partial,
    (SELECT COUNT(*) FROM pragma_index_info(il.name) AS ii WHERE ii.name IS NULL) AS expressions
  FROM pragma_index_list($1) AS il`

const SQLITE_COLUMNS = `SELECT name FROM pragma_index_info($1) ORDER BY seqno`

const truthy = (value: unknown): boolean => value === true || Number(value) === 1

const readPostgresCatalog = async (
  run: Runner,
  relation: string,
  signal: AbortSignal
): Promise<readonly CatalogIndex[]> =>
  (await run(POSTGRES_CATALOG, [relation], signal)).map((row) => ({
    name: String(row['name']),
    columns:
      typeof row['columns'] === 'string' && row['columns'] !== '' ? row['columns'].split(',') : [],
    partialOrExpression: truthy(row['partial_or_expression']),
    valid: truthy(row['valid']),
  }))

const readSqliteCatalog = async (run: Runner, relation: string): Promise<readonly CatalogIndex[]> =>
  // One index after another: SQLite answers synchronously on the one connection.
  (await run(SQLITE_CATALOG, [relation])).reduce<Promise<readonly CatalogIndex[]>>(
    async (previous, row) => {
      const indexes = await previous
      const name = String(row['name'])
      const columns = (await run(SQLITE_COLUMNS, [name])).map((column) => String(column['name']))
      return [
        ...indexes,
        {
          name,
          columns,
          partialOrExpression: truthy(row['partial']) || Number(row['expressions']) > 0,
          valid: true,
        },
      ]
    },
    Promise.resolve([])
  )

/** A statement of the reconciliation that the database refused. */
class DerivedIndexStatementError extends Data.TaggedError('DerivedIndexStatementError')<{
  readonly statement: string
  readonly cause: unknown
}> {}

/** One table's work: its physical relation, its fields and the indexes it wants. */
export interface TableWork {
  readonly relation: string
  readonly wanted: readonly DerivedIndex[]
  /** The table's fields, naming the indexes the engine makes for them. */
  readonly fields?: readonly unknown[]
}

/**
 * Whether `name` is an index the engine makes for the table of `work` whatever
 * the app reads: PostgreSQL's primary key (`<relation>_pkey`) and the families
 * {@link isStructuralIndexName} reads.
 */
const engineMadeFor =
  (work: TableWork) =>
  (name: string): boolean =>
    name === `${work.relation}_pkey` ||
    isStructuralIndexName(name, work.relation, work.fields ?? [])

const createStatement = (index: DerivedIndex, relation: string, postgres: boolean): string =>
  `CREATE INDEX ${postgres ? 'CONCURRENTLY ' : ''}IF NOT EXISTS ${quoteSqlIdentifier(index.name)} ON ${quoteSqlIdentifier(relation)} (${index.columns.map(quoteSqlIdentifier).join(', ')})`

const dropStatement = (name: string, postgres: boolean): string =>
  `DROP INDEX ${postgres ? 'CONCURRENTLY ' : ''}IF EXISTS ${quoteSqlIdentifier(name)}`

/** Run one statement; a refusal is logged with its cause and the start goes on. */
const runLogged = (run: Runner, statement: string, params?: readonly unknown[]) =>
  Effect.tryPromise({
    try: (signal) => run(statement, params, signal),
    catch: (cause) => new DerivedIndexStatementError({ statement, cause }),
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.logWarning(
        `[derived-indexes] a statement was refused; the table is read without that index until the next start tries again: ${statement}`,
        cause
      )
    ),
    Effect.map((rows): readonly Record<string, unknown>[] | undefined => rows),
    // effect-swallow: a derived index is a speed-up, never a condition of the app working; a table whose index could not be read or built is read by a scan until the next start retries, which is better than refusing the start over it.
    Effect.orElseSucceed(() => undefined)
  )

/** Reconcile one table; `true` when another session builds an index on it, left to it. */
const reconcileTable = (run: Runner, work: TableWork, postgres: boolean) =>
  Effect.gen(function* () {
    const catalog = yield* Effect.tryPromise({
      try: (signal) =>
        postgres
          ? readPostgresCatalog(run, work.relation, signal)
          : readSqliteCatalog(run, work.relation),
      catch: (cause) => new DerivedIndexStatementError({ statement: 'catalogue read', cause }),
    }).pipe(
      Effect.tapCause((cause) =>
        Effect.logWarning(
          `[derived-indexes] the indexes of ${work.relation} could not be read; they are reconciled at the next start`,
          cause
        )
      ),
      Effect.map((rows): readonly CatalogIndex[] | undefined => rows),
      // effect-swallow: without the catalogue nothing can be adopted or dropped safely, so the table is left as it is until the next start; the app works without its derived indexes.
      Effect.orElseSucceed(() => undefined)
    )
    if (catalog === undefined) return false
    // A table with nothing to do is never waited on, whoever builds on it.
    const plan = planDerivedIndexes(catalog, work.wanted, engineMadeFor(work))
    const idle = plan.drops.length === 0 && plan.creates.length === 0
    const building =
      postgres && !idle ? yield* indexBuildInProgress(run, work.relation, LABEL) : false
    if (building !== false) return building === true
    yield* Effect.forEach(plan.drops, (name) => runLogged(run, dropStatement(name, postgres)), {
      discard: true,
    })
    yield* Effect.forEach(
      plan.creates,
      (index) => runLogged(run, createStatement(index, work.relation, postgres)),
      { discard: true }
    )
    if (plan.drops.length > 0 || plan.creates.length > 0) {
      logDebug('[derived-indexes] reconciled', {
        table: work.relation,
        dropped: plan.drops.join(', '),
        created: plan.creates.map((index) => index.name).join(', '),
      })
    }
    return false
  })

/**
 * Reconcile every table of `work` on one session, one after another, with no
 * bound on a lock wait (see the module header). Never fails.
 *
 * @public
 */
export const reconcileTables = (
  run: Runner,
  work: readonly TableWork[],
  postgres: boolean
): Effect.Effect<void> =>
  Effect.forEach(work, (table) => reconcileTable(run, table, postgres)).pipe(
    // A table another session was building on is read again once that build ends.
    Effect.flatMap((leftToAnother) =>
      Effect.forEach(
        work.filter((_, position) => leftToAnother[position] === true),
        (table) =>
          waitForIndexBuilds(run, table.relation, LABEL).pipe(
            Effect.andThen(reconcileTable(run, table, postgres))
          ),
        { discard: true }
      )
    )
  )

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
        signal?.addEventListener('abort', () => query.cancel(), { once: true })
        return (await query) as Record<string, unknown>[]
      }),
    // effect-promise: total -- Bun's SQL close resolves once the pool is drained (or the timeout ends it) and never rejects.
    (client) => Effect.promise(() => client.close({ timeout: CLOSE_TIMEOUT_SECONDS }))
  )
}

/**
 * Whether the schema initialization leaves the derived indexes to a server that
 * is listening: on PostgreSQL, when the caller is a server that will start the
 * reconciliation once it listens. SQLite, and every command that never serves,
 * reconcile inline (see the module header).
 */
export const derivedIndexesAfterListen = (
  dialect: DatabaseDialectConfig['dialect'],
  serverStartsThem: boolean | undefined
): boolean => serverStartsThem === true && dialect === 'postgres'

/** What each table of `app` wants, in table order: the work of one reconciliation. */
export const derivedIndexWork = (app: App): readonly TableWork[] => {
  const derived = deriveAppIndexes(app)
  return (app.tables ?? []).map((table: Table): TableWork => ({
    relation: getPhysicalTableName(table),
    wanted: derived.get(table.name)?.wanted ?? [],
    fields: table.fields,
  }))
}

/**
 * Reconcile the derived indexes of every table of `app` (see the module
 * header). Never fails: every refusal is logged and the start goes on.
 */
export const reconcileDerivedIndexes = (
  dialectConfig: Readonly<DatabaseDialectConfig>,
  app: App
): Effect.Effect<void, never> => {
  if (dialectConfig.dialect === 'sqlite' && dialectConfig.path === SQLITE_MEMORY_PATH) {
    return Effect.void
  }
  const work = derivedIndexWork(app)
  const postgres = dialectConfig.dialect === 'postgres'
  return withRunner(dialectConfig, (run) => reconcileTables(run, work, postgres)).pipe(
    Effect.tapCause((cause) =>
      Effect.logWarning(
        '[derived-indexes] the database could not be opened to reconcile the derived indexes; the next start tries again',
        cause
      )
    ),
    // effect-swallow: the derived indexes speed reads up; a database that cannot be opened here is reported by the migration and the app's own reads, and the next start reconciles.
    Effect.ignore,
    Effect.withSpan('schema.reconcileDerivedIndexes')
  )
}
