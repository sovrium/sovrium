/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The command palette's PostgreSQL indexes, built by a server once it answers.
 *
 * At a start the palette index is reconciled on every path, migrated or not
 * (`command-search-fts.ts` says why). Built inline, a build that waits (a large
 * table, a transaction holding the table) would keep the server deaf until it
 * ends, and a health check would restart it before it could. So a server on
 * PostgreSQL leaves it to its background reconciliation
 * (`derived-index-reconciler-live.ts`), as it leaves the derived indexes:
 *
 * - each index is built with `CREATE INDEX CONCURRENTLY`, so the table stays
 *   readable and writable, and the build waits for whatever holds the table;
 * - an index another shape named, and one PostgreSQL marked invalid after a
 *   build cut off by a stop, are dropped (concurrently too) and the wanted one
 *   built again, so a cut-off build never passes for a finished one;
 * - a table another session is building an index on (another server of the
 *   deployment starting at the same time) is left to that session until the
 *   other tables are done, then read again once that build ends
 *   (`index-build-in-progress.ts`);
 * - until the index is usable the palette searches with the same expression,
 *   unindexed: complete, slower.
 *
 * SQLite keeps its inline reconciliation: one local file, one writer.
 * Never fails: every refusal is logged with its cause and the next
 * reconciliation tries again.
 */

import { Data, Effect } from 'effect'
import { escapeLikeMetacharacters, quoteSqlIdentifier } from '@/domain/kernel/sql/sql-formatting'
import { stampPostgresColumnTypes } from '../sql/sql-postgres-column-types'
import { resolveTargets, type FtsTarget } from './command-search-fts'
import { pgFtsIndexName, pgFtsIndexPrefixFor, pgFtsIndexStatement } from './command-search-fts-ddl'
import { textCastsAreImmutable } from './command-search-fts-immutability'
import { withRunner, type Runner } from './derived-indexes-step'
import { isIndexBeingBuilt, waitForIndexBuilds } from './index-build-in-progress'
import type { App } from '@/domain/models/app'
import type { Table } from '@/domain/models/app/tables'
import type { DatabaseDialectConfig } from '@/domain/models/process-env/database/database-dialect'

/**
 * The tables the palette searches, as both reconciliations read them: the
 * app's own, a column a `postgres.columns` entry types cast to text.
 */
export const commandSearchTablesOf = (app: App): readonly Table[] =>
  stampPostgresColumnTypes(app.tables ?? [], app.postgres)

/** One palette index of a table, as the catalogue lists it. */
export interface PaletteIndex {
  readonly name: string
  /** PostgreSQL's `indisvalid`: `false` while a concurrent build runs, or after one was cut off. */
  readonly valid: boolean
}

/** What one table needs: the palette indexes to drop, then whether to build the wanted one. */
export interface PaletteIndexPlan {
  readonly drops: readonly string[]
  readonly create: boolean
}

/**
 * Compare a table's palette indexes with the one it wants (`wanted`): drop each
 * other one, and the wanted one when it is not usable; build the wanted one
 * unless a usable one is already there.
 */
export const planPaletteIndex = (
  existing: readonly PaletteIndex[],
  wanted: string
): PaletteIndexPlan => {
  const usable = (index: PaletteIndex): boolean => index.name === wanted && index.valid
  return {
    drops: existing.filter((index) => !usable(index)).map((index) => index.name),
    create: !existing.some(usable),
  }
}

/** The palette indexes of a table, by its physical name and the reserved name prefix. */
const PALETTE_CATALOG = `SELECT c.relname AS name, i.indisvalid AS valid
  FROM pg_index i
  JOIN pg_class c ON c.oid = i.indexrelid
  JOIN pg_class t ON t.oid = i.indrelid
  JOIN pg_namespace n ON n.oid = t.relnamespace
  WHERE n.nspname = current_schema() AND t.relname = $1 AND c.relname LIKE $2 ESCAPE '\\'`

/** A statement of the palette's reconciliation that the database refused. */
class PaletteIndexStatementError extends Data.TaggedError('PaletteIndexStatementError')<{
  readonly statement: string
  readonly cause: unknown
}> {}

/** Run one statement; a refusal is logged with its cause, and answered as `undefined`. */
const statement = <A>(
  label: string,
  target: FtsTarget,
  run: (signal: AbortSignal) => Promise<A>
): Effect.Effect<A | undefined> =>
  Effect.tryPromise({
    try: run,
    catch: (cause) => new PaletteIndexStatementError({ statement: label, cause }),
  }).pipe(
    Effect.tapCause((cause) =>
      Effect.logWarning(
        `[command-search] could not reconcile the search index for "${target.queriedRelation}" (${label}) — the palette will fall back to an unindexed scan for it until the next reconciliation`,
        cause
      )
    ),
    Effect.map((value): A | undefined => value),
    // effect-swallow: the palette index is a speed-up; the palette searches the table with the same expression, unindexed, until the next reconciliation builds it.
    Effect.orElseSucceed(() => undefined)
  )

/** The palette index's statement, built concurrently: the table stays writable meanwhile. */
export const concurrentBuildStatement = (target: FtsTarget): string =>
  pgFtsIndexStatement(target).replace(/^CREATE INDEX /, 'CREATE INDEX CONCURRENTLY ')

/**
 * Reconcile one table's palette index. Answers `true` when another session is
 * building an index on the table, which is then left to it.
 */
const reconcileTarget = (run: Runner, target: FtsTarget): Effect.Effect<boolean> =>
  Effect.gen(function* () {
    const prefix = `${escapeLikeMetacharacters(pgFtsIndexPrefixFor(target.queriedRelation))}%`
    const rows = yield* statement('catalogue read', target, (signal) =>
      run(PALETTE_CATALOG, [target.physicalTable, prefix], signal)
    )
    if (rows === undefined) return false
    const existing = rows.map((row) => ({
      name: String(row['name']),
      valid: row['valid'] === true || row['valid'] === 't',
    }))
    const wanted = pgFtsIndexName(
      target.queriedRelation,
      target.columns,
      target.mapColumns,
      target.castColumns
    )
    // A table with nothing to do is never waited on, whoever builds on it.
    const plan = planPaletteIndex(existing, wanted)
    const idle = plan.drops.length === 0 && !plan.create
    const building = idle
      ? false
      : yield* statement('build progress read', target, (signal) =>
          isIndexBeingBuilt((sql, params) => run(sql, params, signal), target.physicalTable)
        )
    if (building === undefined) return false
    if (building) return true
    yield* Effect.forEach(
      plan.drops,
      (name) =>
        statement(`drop ${name}`, target, (signal) =>
          run(`DROP INDEX CONCURRENTLY IF EXISTS ${quoteSqlIdentifier(name)}`, [], signal)
        ),
      { discard: true }
    )
    if (!plan.create) return false
    // A typed column whose text form is not IMMUTABLE cannot be indexed (`command-search-fts.ts`).
    const indexable = yield* statement('text casts', target, (signal) =>
      textCastsAreImmutable(
        { dialect: 'postgres', unsafe: (sql, params) => run(sql, params, signal) },
        target.physicalTable,
        target.castColumns ?? []
      )
    )
    if (indexable !== true) return false
    yield* statement(`build ${wanted}`, target, (signal) =>
      run(concurrentBuildStatement(target), [], signal)
    )
    return false
  })

/**
 * Once the other tables are done, wait for the build another session runs on
 * `target`, then reconcile it again: an index that build left usable needs
 * nothing, one it left unusable (cut off) is built again.
 */
const afterOtherBuilder = (run: Runner, target: FtsTarget): Effect.Effect<boolean> =>
  waitForIndexBuilds(run, target.physicalTable, '[command-search]').pipe(
    Effect.andThen(reconcileTarget(run, target))
  )

/**
 * Reconcile the palette indexes of every searchable table on PostgreSQL, one
 * table after another on one session, with no bound on a lock wait (see the
 * module header). Interrupted, it cancels its statement on the database.
 */
export const reconcileCommandSearchIndexesConcurrently = (
  dialectConfig: Readonly<DatabaseDialectConfig>,
  tables: readonly Table[]
): Effect.Effect<void> => {
  const targets = resolveTargets(tables)
  if (dialectConfig.dialect !== 'postgres' || targets.length === 0) return Effect.void
  return withRunner(dialectConfig, (run) =>
    Effect.forEach(targets, (target) => reconcileTarget(run, target)).pipe(
      Effect.flatMap((leftToAnother) =>
        Effect.forEach(
          targets.filter((_, position) => leftToAnother[position] === true),
          (target) => afterOtherBuilder(run, target),
          { discard: true }
        )
      )
    )
  ).pipe(
    Effect.tapCause((cause) =>
      Effect.logWarning(
        '[command-search] the database could not be opened to build the search indexes; the palette searches unindexed until the next start',
        cause
      )
    ),
    // effect-swallow: the palette works without its indexes; a database that cannot be opened here is reported by the app's own reads, and the next start reconciles.
    Effect.ignore,
    Effect.withSpan('schema.reconcileCommandSearchIndexesConcurrently')
  )
}
