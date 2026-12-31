/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The one-engine-per-worker rule of `serverMode: 'inprocess'`, as a pure seam.
 *
 * WHY THE RULE EXISTS
 * -------------------
 * In-process, the `src/` module graph is loaded once per Playwright worker, and
 * the repositories pick their Drizzle table objects once, at module load,
 * through `resolveDialectSchema` (`src/infrastructure/database/drizzle/dialect-schema.ts`,
 * which reads the dialect once and keeps it). `resetDbCache` rebuilds the
 * CONNECTION from the new `DATABASE_URL`, but not the table objects, so the
 * first engine a worker boots stays bound for the worker's life. A later boot on
 * the other engine connects to the right database with the wrong table names and
 * fails far from its cause: `relation "system_schema_checksum" does not exist`
 * on Postgres, `no such table: system.schema_checksum` on SQLite, both wrapped
 * in a `SchemaInitializationError`.
 *
 * The harness cannot undo that binding, so it refuses the second engine up front
 * with a message naming the rule and the escape (`mode: 'spawn'` on that call).
 */

export type DatabaseEngine = 'postgres' | 'sqlite'

/**
 * The engine a `DATABASE_URL` selects — the scheme rule of
 * `parseDatabaseDialectConfig` (`src/domain/models/process-env/database/database-dialect.ts`):
 * a case-insensitive `postgres://` / `postgresql://` is Postgres, anything else
 * (unset, empty, `file:`, `sqlite:`, `:memory:`) is SQLite. A URL the product
 * would REFUSE also maps to SQLite here; the boot then fails with the product's
 * own message, which is the one worth reading.
 */
export const engineOfDatabaseUrl = (databaseUrl: string | undefined): DatabaseEngine =>
  databaseUrl !== undefined && /^postgres(ql)?:\/\//i.test(databaseUrl) ? 'postgres' : 'sqlite'

/**
 * The refusal for a boot whose engine differs from the one this worker already
 * bound, or `undefined` when the boot may proceed (first boot, or same engine).
 */
export const engineBindingRefusal = (
  bound: DatabaseEngine | undefined,
  requested: DatabaseEngine
): string | undefined =>
  bound === undefined || bound === requested
    ? undefined
    : `serverMode: 'inprocess' cannot boot ${requested} in this Playwright worker: it already ` +
      `booted ${bound}, and the first database engine an in-process worker boots stays bound ` +
      `for the worker's life.\n` +
      'The repositories resolve their table objects once, at module load, through ' +
      '`resolveDialectSchema` (src/infrastructure/database/drizzle/dialect-schema.ts), and ' +
      '`resetDbCache` does not rebind them. Booting anyway would fail later with a ' +
      `SchemaInitializationError about a missing \`system_schema_checksum\` / ` +
      '`system.schema_checksum` table.\n' +
      "Boot this call with `startServerWithSchema(schema, { ..., mode: 'spawn' })`, or keep the " +
      "file on `serverMode: 'spawn'` if it boots SQLite at all (`databaseEngine: 'sqlite'`, " +
      '`useDatabase: false`, which boots a private SQLite file, `eachDialect`, `rawDatabaseUrl`, ' +
      'a dialect loop).'
