/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { and, eq, isNull, sql, type SQL } from 'drizzle-orm'
import { Effect } from 'effect'
import {
  CommandSearchRepository,
  CommandSearchDatabaseError,
  type TableSearchMatch,
} from '@/application/ports/repositories/command-search-repository'
import { resolveDialectSchema } from '@/infrastructure/database/drizzle/dialect-schema'
import { userFavorites as userFavoritesPg } from '@/infrastructure/database/drizzle/schema/favorites'
import { userFavorites as userFavoritesSqlite } from '@/infrastructure/database/drizzle/schema-sqlite/favorites'
import {
  pgSearchVectorExpression,
  SQLITE_FTS_RECORD_ID_COLUMN,
  sqliteFtsTableName,
  toFtsTokens,
  toPgTsQuery,
  toSqliteFtsMatch,
} from '@/infrastructure/database/schema/command-search-fts-ddl'
import { makeDbWrap, passingFilterRefusal } from '@/infrastructure/database/sql/db-effect'
import { executeRawOn } from '@/infrastructure/database/sql/dialect-execute'
import { columnExists } from '@/infrastructure/database/sql/dialect-introspection'
import { containsInsensitive } from '@/infrastructure/database/sql/dialect-sql-helpers'
import {
  allLanguagesTextSqlOn,
  labelTextSqlOn,
} from '@/infrastructure/database/sql/translatable-value-sql'
import { buildUserFilterConditions } from '@/infrastructure/database/table-queries/query-helpers/aggregation-helpers'
import { ownedOrNobodys } from '@/infrastructure/database/table-queries/statement/owned-rows'
import {
  andWithinReach,
  layerWithinOrganization,
  type MembersWithinBoundary,
  type TenantDialect,
} from '@/infrastructure/database/table-queries/statement/tenant-relation'
import type { QueryFilterNode } from '@/application/ports/repositories/tables/table-repository'

const userFavorites = resolveDialectSchema(userFavoritesPg, userFavoritesSqlite)

/** Wrap a DB promise, adapting failures to CommandSearchDatabaseError. */
const wrap = makeDbWrap((error) => new CommandSearchDatabaseError({ cause: error }))

/**
 * The `__label` expression: the first non-empty searched column for the row.
 *
 * `COALESCE` needs an ARITY GUARD. At two or more columns it is
 * `COALESCE("title", "body")` and both engines accept it; at exactly one it is
 * `COALESCE("title")` — legal in PostgreSQL, and rejected outright by SQLite:
 *
 *     SQLiteError: wrong number of arguments to function COALESCE()
 *
 * So the whole palette answered 500 for any app whose only searchable table had
 * a single text column — on the zero-config DEFAULT engine, while the identical
 * config worked on Postgres. The classic 0/1/many gap: nothing is wrong at
 * "many", which is the only arity the query was ever exercised at. At one column
 * `COALESCE` has nothing to fall back TO, so the bare column is not a workaround
 * — it is what `COALESCE` of one argument means.
 *
 * The empty case is the caller's: `SearchCommandPalette` returns early when a
 * table has no searchable columns, so `searchTable` is never asked to build a
 * label out of nothing.
 */
/** How each column is read: a translatable one in every language, a typed one as text. */
interface ColumnReading {
  readonly languages: Readonly<Record<string, string>>
  readonly castColumns: readonly string[]
}

/** How the request asks each column to be read. */
const readingOf = (input: {
  readonly languageColumns?: Readonly<Record<string, string>>
  readonly castColumns?: readonly string[]
}): ColumnReading => ({
  languages: input.languageColumns ?? {},
  castColumns: input.castColumns ?? [],
})

/** A column as text: cast when a `postgres.columns` entry types it (uuid, citext). */
const columnText = (column: string, castColumns: readonly string[]): SQL =>
  castColumns.includes(column)
    ? sql`${sql.identifier(column)}::text`
    : sql`${sql.identifier(column)}`

const labelExpression = (
  dialect: TenantDialect,
  columns: readonly string[],
  languages: Readonly<Record<string, string>>,
  castColumns: readonly string[] = []
): Readonly<SQL> => {
  // A translatable column is labelled by its default-language value.
  const text = (column: string): Readonly<SQL> =>
    labelTextSqlOn(dialect.kind, column, languages, columnText(column, castColumns))
  const [onlyColumn] = columns
  if (columns.length === 1 && onlyColumn !== undefined) return text(onlyColumn)
  return sql`COALESCE(${sql.join(columns.map(text), sql`, `)})`
}

/**
 * The OR of case-insensitive `LIKE` predicates across the searched columns; a
 * translatable column (`languages`) is matched on the text of every language
 * it holds, never on its language codes.
 */
const likePredicateOf = (
  dialect: TenantDialect,
  columns: readonly string[],
  query: string,
  reading: ColumnReading
): SQL => {
  const { languages, castColumns } = reading
  const searched = (column: string): SQL =>
    languages[column] === undefined
      ? columnText(column, castColumns)
      : allLanguagesTextSqlOn(dialect.kind, column)
  return sql.join(
    columns.map((column) => containsInsensitive(searched(column), query)),
    sql` OR `
  )
}

/**
 * The FTS candidate predicate for `query`, or `undefined` when there is none to
 * apply (the pages command search hardening requirement, [internal ref]).
 *
 * `undefined` is returned for a query that tokenizes to NOTHING — a
 * punctuation-only search such as `%%%`. That case has two natural and opposite
 * wrong answers, and both are silent: an empty `to_tsquery('')` matches nothing,
 * so every punctuation search returns empty; a degenerate match-all candidate
 * set makes the acceleration a no-op. Neither is what the reader asked for. The
 * right answer is to drop the gate and let the escaped `LIKE` — which already
 * matches `%` and `_` literally — answer alone. Such a query is rare and
 * inherently unselective, so paying one scan for it is the correct trade.
 */
const ftsCandidatePredicate = (
  dialect: TenantDialect,
  physicalTable: string,
  search: {
    readonly columns: readonly string[]
    readonly query: string
    readonly reading: ColumnReading
  }
): Readonly<SQL> | undefined => {
  const { columns, query, reading } = search
  const { castColumns } = reading
  const mapColumns = columns.filter((column) => reading.languages[column] !== undefined)
  const tokens = toFtsTokens(query)
  if (tokens.length === 0) return undefined

  return dialect.sql.byEngine({
    sqlite: () => {
      // Expressed as `id IN (SELECT …)` rather than a JOIN on purpose: the FTS5
      // mirror carries columns of the SAME NAMES as the base table, so a joined
      // shape would make every unqualified reference in the label expression
      // ambiguous. A semi-join keeps the outer query — and `labelExpression` —
      // byte-identical to the unaccelerated one.
      //
      // `CAST(id AS TEXT)` because `record_id` is TEXT (a Sovrium primary key may
      // be an integer or a string, and SQLite does not compare across storage
      // classes in `IN`).
      const ftsTable = sqliteFtsTableName(physicalTable)
      return sql`CAST(id AS TEXT) IN (
      SELECT ${sql.identifier(SQLITE_FTS_RECORD_ID_COLUMN)}
      FROM ${sql.identifier(ftsTable)}
      WHERE ${sql.identifier(ftsTable)} MATCH ${toSqliteFtsMatch(tokens)}
    )`
    },
    // Postgres: the expression MUST be byte-identical to the one the GIN index was
    // built over, or the planner silently falls back to a sequential scan — which
    // is the exact cost this predicate exists to remove. Both come from
    // `pgSearchVectorExpression`; do not inline it here.
    postgres: () =>
      // sql-literal: ddl -- must stay byte-identical to the GIN index expression; columns are the table's declared text fields
      sql`${sql.raw(pgSearchVectorExpression(columns, mapColumns, castColumns))} @@ to_tsquery('simple', ${toPgTsQuery(tokens)})`,
  })()
}

/** The reader's row-level read rule as one condition, or `undefined` when none narrows the scan. */
const rulePredicateOf = (
  dialect: TenantDialect,
  rowFilter: QueryFilterNode | undefined
): Readonly<SQL> | undefined =>
  rowFilter === undefined ? undefined : buildUserFilterConditions(dialect, { and: [rowFilter] })[0]

const members: MembersWithinBoundary<typeof CommandSearchRepository> = {
  loadFavoriteIds: (db, dialect) => (userId) =>
    wrap(async () => {
      const rows = await db
        .select({ entityId: userFavorites.entityId })
        .from(userFavorites)
        .where(
          and(
            eq(userFavorites.userId, userId),
            eq(userFavorites.entityType, 'record'),
            isNull(userFavorites.deletedAt),
            ownedOrNobodys(dialect, userFavorites.organizationId)
          )
        )
      return new Set(rows.map((row) => row.entityId))
    }),

  searchTable:
    (db, dialect) =>
    ({ physicalTable, columns, query, excludeDeleted, rowFilter, ...input }) =>
      // Never fails, and now actually so. This was an `Effect.promise`, whose
      // rejection is a DEFECT rather than a typed error — `orElseSucceed` only
      // handles the error channel, so the "any DB failure resolves to []" comment
      // that sat here described a guarantee the code did not have, and a real
      // SQLite arity error escaped it as a 500. `tryPromise` routes both a
      // rejection AND a synchronous throw in the evaluator into the error channel,
      // which `orElseSucceed` then absorbs; an `async` body has no third way to
      // fail. A single bad table is skipped, the rest of the search proceeds.
      Effect.tryPromise({
        try: async (): Promise<readonly TableSearchMatch[]> => {
          // Build an OR of case-insensitive LIKE predicates across each text
          // column. Column names come from the validated schema (not user input),
          // and the query text is bound as a SQL parameter, so this is
          // injection-safe. `containsInsensitive` owns the portable spelling (PG
          // has `ILIKE`, SQLite does not) AND the metacharacter escaping, so a
          // reader searching for `50%` gets the rows containing `50%` rather than
          // every row containing `50`.
          //
          // This stays the SEMANTIC AUTHORITY under the hybrid below. The FTS
          // candidate set only narrows what this predicate is asked to verify, so
          // the literal-metacharacter contract is inherited rather than
          // re-derived.
          const reading = readingOf(input)
          const likePredicate = likePredicateOf(dialect, columns, query, reading)

          // Soft-deleted rows are not search results. `deleted_at` is an
          // INTRINSIC column every `CREATE TABLE` emits, but the probe mirrors
          // `crud-read.ts`: a view-backed relation, or a table created before the
          // column existed, would otherwise turn every search on it into an
          // error. Absent the column there is nothing to exclude, so skipping the
          // predicate is correct rather than permissive.
          const hasDeletedAt = excludeDeleted
            ? await columnExists(dialect.kind, db, physicalTable, 'deleted_at')
            : false
          const livePredicate =
            excludeDeleted && hasDeletedAt
              ? sql`${sql.identifier('deleted_at')} IS NULL`
              : undefined

          // The reader's row-level read rule, rendered by the records list's own
          // WHERE builder so the two cannot disagree on what a rule admits (stored
          // booleans, `IN (NULL)` inside a group, and the rest). It narrows the
          // scan itself, before `LIMIT`: a hidden row is never a candidate.
          const rulePredicate = rulePredicateOf(dialect, rowFilter)

          const conjoin = (...parts: ReadonlyArray<Readonly<SQL> | undefined>): Readonly<SQL> =>
            sql.join(
              parts.filter((part): part is Readonly<SQL> => part !== undefined),
              sql` AND `
            )

          const run = async (
            candidate: Readonly<SQL> | undefined
          ): Promise<ReadonlyArray<Record<string, unknown>>> =>
            executeRawOn(
              dialect.kind,
              db,
              sql`SELECT id, ${labelExpression(dialect, columns, reading.languages, reading.castColumns)} AS __label
                FROM ${sql.identifier(physicalTable)}
                WHERE ${conjoin(livePredicate, rulePredicate, candidate, sql`(${likePredicate})`)}${andWithinReach(dialect, physicalTable)}
                LIMIT 25`
            )

          const candidate = ftsCandidatePredicate(dialect, physicalTable, {
            columns,
            query,
            reading,
          })
          // The index is an ACCELERATOR, so its absence is not a failure: a table
          // created before this feature shipped, one whose reconciliation was
          // skipped, and a view-backed relation the index cannot serve all land in
          // the `catch`. Re-running without the candidate gate returns the SAME
          // rows this table has always returned, just by an unindexed scan.
          //
          // The unaccelerated query is never wrapped, so ITS failure still reaches
          // the error channel for `orElseSucceed` to absorb per-table — a real
          // database problem is not disguised as an empty search.
          const rows =
            candidate === undefined
              ? await run(undefined)
              : await run(candidate).catch(() => run(undefined))

          return rows.map((row) => ({
            id: String(row['id']),
            label: typeof row['__label'] === 'string' ? row['__label'] : String(row['id']),
          }))
        },
        catch: passingFilterRefusal((error) => new CommandSearchDatabaseError({ cause: error })),
      }).pipe(
        // effect-swallow: one table out of many, in a command palette that merges every source it can read. No matches from an unreadable table is the same answer a reader with no access to it gets, and it must not blank the whole palette. A filter operator no compiler knows is not swallowed: it travels up as itself.
        Effect.catchTag('CommandSearchDatabaseError', () =>
          Effect.succeed<readonly TableSearchMatch[]>([])
        )
      ),
}

/**
 * Command Search Repository Implementation
 *
 * Two raw query concerns for the command-palette search:
 *
 *   - `loadFavoriteIds` — Drizzle query-builder select of the caller's
 *     favorited `record` entity ids (soft-deleted excluded).
 *   - `searchTable` — a raw, portable case-insensitive text search across a
 *     table's text columns. A failing/unreadable table search resolves to `[]`
 *     (the error channel is `never`) so a broken table never aborts the search.
 */
export const CommandSearchRepositoryLive = layerWithinOrganization(CommandSearchRepository, members)
