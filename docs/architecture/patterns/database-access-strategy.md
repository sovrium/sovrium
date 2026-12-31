# Database Access Strategy - Drizzle ORM vs Manual SQL

## Overview

**Purpose**: Define when to use Drizzle ORM versus manual SQL for database operations in Sovrium

Sovrium uses a hybrid database access strategy that leverages Drizzle ORM for static, known schemas and manual SQL for dynamic, runtime-generated schemas. This document explains the rationale and guidelines for each approach.

## Strategy Summary

| Use Case                                 | Approach                   | Why                                                 |
| ---------------------------------------- | -------------------------- | --------------------------------------------------- |
| **Auth tables** (users, sessions, etc.)  | Drizzle ORM                | Static schema, type safety, Better Auth integration |
| **Migration audit tables** (_sovrium_\*) | Drizzle ORM                | Static schema, type safety                          |
| **Dynamic app tables**                   | Manual SQL                 | Runtime-generated, can't be statically typed        |
| **RLS policies**                         | Manual SQL                 | PostgreSQL DDL, procedural logic                    |
| **PostgreSQL functions**                 | Manual SQL (in migrations) | Drizzle doesn't support function creation           |

## Drizzle ORM Usage (Internal/Static Tables)

### When to Use Drizzle

Use Drizzle ORM for tables with schemas known at compile time:

1. **Better Auth Tables**
   - `users`, `sessions`, `accounts`, `verifications`
   - `organizations`, `members`, `invitations`
   - `api_keys`, `two_factors`

2. **Migration Audit Tables**
   - `_sovrium_migration_history` - Tracks schema migrations
   - `_sovrium_migration_log` - Tracks rollbacks and operations
   - `_sovrium_schema_checksum` - Stores current schema state

3. **Any Future System Tables**
   - Tables defined by the application itself (not user configuration)

### Schema Definitions

Drizzle schemas are defined in:

```
src/infrastructure/database/drizzle/
├── schema.ts                    # Re-exports all schemas
├── schema/
│   └── migration-audit.ts       # _sovrium_* tables
└── migrate.ts                   # Runs Drizzle migrations
```

Better Auth schemas are defined in:

```
src/infrastructure/auth/better-auth/
└── schema.ts                    # users, sessions, accounts, etc.
```

**Never query a system table through the objects those barrels export.** `drizzle/schema`, and
`@/infrastructure/database` which re-exports it, hold the PostgreSQL objects. A query built on them
typechecks, passes on PostgreSQL, and names a table SQLite does not have (`system.x` instead of
`system_x`) on the default engine. Go through the repository port; inside a repository, pick the twin
with `dialect.sql.schemaTable(pg, sqlite)` or `resolveDialectSchema(pg, sqlite)`
(`drizzle/dialect-schema.ts`). When the write is best-effort, so that its failure is only logged, read
the row back in a test that runs on SQLite: nothing else will show the miss.

### Migration Management

Drizzle migrations are stored in the `drizzle/` directory, with a separate
baseline per dialect (PostgreSQL at the root, SQLite under `sqlite/`):

```bash
drizzle/
├── 20260602205447_icy_northstar/       # PostgreSQL baseline
│   ├── migration.sql                   # the ONLY file read at runtime
│   └── snapshot.json                   # drizzle-kit generate input
├── 20260830063526_perpetual_karma/     # …one directory per migration
└── sqlite/                             # SQLite set — nested, independent
    └── 20260602205456_mute_cassandra_nova/
        ├── migration.sql
        └── snapshot.json
```

> Since drizzle v1 a migration **is a directory**, and its name is its identity —
> the `<YYYYMMDDHHMMSS>_<name>` folder is what `__drizzle_migrations.name`
> stores. There is no `meta/_journal.json`: ordering comes from `localeCompare`
> over folder names and the timestamp from the 14-digit prefix (UTC, second
> precision). Committing a journal under `drizzle/` is a guaranteed boot failure,
> because `readMigrationFiles` throws on sight of one.
>
> **Released migrations are frozen.** Renaming one makes the migrator re-run it on
> every existing install. Evolve the schema by APPENDING, on both dialects in the
> same change, via `bun run db:generate` (PostgreSQL) and
> `bun run db:generate:sqlite` (SQLite). Enforced by
> `Released Migration Immutability` in the Global Drift Check gate; contract in
> [`drizzle.md`](../../infrastructure/database/drizzle.md) → "Migration Immutability".

**Commands**:

```bash
bun run db:generate  # Generate migration from schema changes
bun run db:migrate   # Apply migrations to database
bun run db:push      # Push schema directly (dev only)
bun run db:studio    # Launch Drizzle Studio GUI
```

### Runtime Migration Execution

At server startup, Drizzle migrations are applied via:

```typescript
// src/infrastructure/database/drizzle/migrate.ts
import { migrate } from 'drizzle-orm/bun-sql/migrator'

export const runMigrations = (databaseUrl: string): Effect.Effect<void, Error> =>
  Effect.gen(function* () {
    const client = new SQL(databaseUrl)
    const db = drizzle({ client, schema })

    yield* Effect.tryPromise({
      try: () => migrate(db, { migrationsFolder: './drizzle' }),
      catch: (error) => new Error(`Migration failed: ${String(error)}`),
    })

    yield* Effect.promise(() => client.close())
  })
```

This runs **BEFORE** `initializeSchema()` because:

1. User fields (created-by, updated-by) need the `users` table
2. Better Auth tables must exist before app-specific tables
3. Migration audit tables must exist for tracking schema changes

### Type Safety Benefits

Drizzle provides compile-time type inference:

```typescript
// Schema definition
export const sovriumMigrationHistory = pgTable('_sovrium_migration_history', {
  id: serial('id').primaryKey(),
  version: integer('version').notNull(),
  checksum: text('checksum').notNull(),
  schema: jsonb('schema'),
  appliedAt: timestamp('applied_at').defaultNow(),
})

// Type exports
export type SovriumMigrationHistory = typeof sovriumMigrationHistory.$inferSelect
export type NewSovriumMigrationHistory = typeof sovriumMigrationHistory.$inferInsert
```

## Manual SQL Usage (Dynamic Tables)

### When to Use Manual SQL

Use manual SQL for operations that cannot be statically defined:

1. **App-Defined Tables**
   - Tables created from user JSON configuration
   - Fields, constraints, and relationships are runtime-determined

2. **RLS Policies**
   - `CREATE POLICY` statements for row-level security
   - Dynamic conditions based on table permissions

3. **PostgreSQL Functions**
   - `auth.is_authenticated()` and `auth.user_has_role()`
   - These are defined in Drizzle migration files but as raw SQL

4. **Schema Introspection**
   - Queries against `information_schema` and `pg_*` tables
   - Table existence checks, column metadata

5. **Complex DDL Operations**
   - `ALTER TABLE` for schema migrations
   - `DO $$ ... $$` blocks for conditional logic
   - Trigger and index creation

### Implementation Location

Manual SQL operations are in:

```
src/infrastructure/database/
├── schema-initializer.ts        # Orchestrates dynamic schema creation
├── table-operations.ts          # CREATE TABLE, ALTER TABLE
├── sql-generators.ts            # Generates DDL from config
├── rls-policy-generators.ts     # Generates RLS policies
├── sql-execution.ts             # executeSQL() utility
├── sql-utils.ts                 # SQL escaping utilities
└── migration-audit-trail.ts     # Query operations (uses raw SQL)
```

### TransactionLike Interface

All manual SQL uses a common interface for transaction safety:

```typescript
export interface TransactionLike {
  readonly unsafe: (sql: string) => Promise<readonly unknown[]>
}
```

This allows code to work with both `bun:sql` transactions and Drizzle transactions.

### Security Considerations

Manual SQL requires careful security handling:

1. **SQL Escaping**: Use `escapeSqlString()` for user-provided strings
2. **Parameterized DDL**: PostgreSQL doesn't support parameters in DDL, so identifiers must come from validated schemas
3. **Transaction Boundaries**: All DDL operations run in transactions for atomicity

```typescript
// SECURITY NOTE: SQL is generated from validated Effect Schema objects, not user input
const escapedSchema = escapeSqlString(JSON.stringify(schemaSnapshot))
const insertSQL = `
  INSERT INTO _sovrium_migration_history (version, checksum, schema)
  VALUES (${nextVersion}, '${checksum}', '${escapedSchema}')
`
yield * executeSQL(tx, insertSQL)
```

## The dialect seam

**A repository, or a `table-queries/` builder, never branches on the engine.** What differs between SQLite and PostgreSQL is a
method of `DialectSqlStrategy` (`src/infrastructure/database/sql/dialect-sql-strategy.ts`),
which every `Database` service and transaction already carries as `dialect.sql`. For a
repository's own values and tables: `nowTimestamp`, `bindInstant`, `bindInstantIso` (ISO text on
PostgreSQL, epoch milliseconds on SQLite), `bindJsonText`, `jsonColumnValue`, `jsonTextAt`,
`schemaTable` (the PostgreSQL table or its SQLite twin), `singleWriter` and `byEngine` (a value
per engine, for a difference with no method yet). For SQL fragments: `nowExpr`, `authTableRef`,
`systemTableRef`, `bindJsonb`, `jsonExtractPath`, `dateTruncTimeBucket`, `dateIntervalAgo`,
`castToInt`, `castToFloat`, `isInValueSet`. A new difference becomes a new method there, with a
unit test of both engines' SQL, and the repository calls it.

```ts
// ✅ one spelling for both engines, tested once
const { dialect } = yield * Database
const stamp = dialect.sql.nowTimestamp()
const state = dialect.sql.bindJsonb(value)

// ❌ an engine branch inside a repository: a private copy of the difference,
//    and the SQLite arm is the one the @spec suite does not run
const stamp = dialect.kind === 'sqlite' ? sql`${Date.now()}` : sql`now()`
```

**Why**: the audit of 2026-12-05 found 31 repositories each spelling the same few differences
(a timestamp's binding, a JSON value's binding, a schema-qualified table, `now()`), 51 branches in
all. Every copy is a place the engines drift apart, and SQLite is the zero-config default while
the `@spec` suite runs on PostgreSQL. A repository that is PostgreSQL-only by nature (pgvector,
full-text search) still asks the strategy whether the feature exists rather than naming the
engine.

### Differences that return a wrong answer instead of an error

Each of these typechecks, and passes on the engine it was written against.

- **Two "now" values.** `nowExpr()` is ISO text on SQLite: right for the text timestamps of app
  tables, silently wrong in a system table's `timestamp_ms` column, which holds an integer, where it
  breaks sorting and decoding. Use `nowTimestamp()` there.
- **A raw `INSERT` skips `$defaultFn`.** Drizzle computes those defaults in the query builder, so a
  hand-written `INSERT` into a system table must supply the `id` and the timestamps itself. When the
  write swallows its errors, assert the stored row.
- **`LIKE` is not portable.** SQLite ignores ASCII case where PostgreSQL does not, and an escaped
  pattern matches nothing on SQLite unless the statement says `ESCAPE`. Use `startsWithLiteral` for an
  exact-case prefix and `containsInsensitive` for a search (`sql/dialect-sql-helpers.ts`). The lint
  rule reports `ILIKE` only.
- **A stored checkbox is `1` or `0` on SQLite and a boolean on PostgreSQL.** In-memory code that
  compares or prints one reads it with `checkboxLiteralOf`, and a filter's values with
  `filterWithFieldLiterals` (`src/domain/models/app/tables/checkbox-literal-service.ts`); `=== true`
  passes on one engine and never matches on the other. When one operator needs a special reading of a
  cell, as "is empty" does, decode inside that operator: normalising the cell first changes what
  every other operator compares.
- **SQLite creates a view without checking its body.** An unknown function or column boots cleanly
  and fails at the first statement that touches the view, sometimes a write, or an `ALTER TABLE` on
  the table under it. PostgreSQL refuses it at creation. Prove generated view DDL on both engines, and
  query the view.

**Enforcement**: `sovrium/no-inline-dialect-branch` (`eslint/rules/no-inline-dialect-branch.ts`)
reports a comparison or a `case` against `'sqlite'`, `'postgres'` or `'postgresql'` in any
non-test file under `src/infrastructure/database/repositories/` and
`src/infrastructure/database/table-queries/`. On `repositories/` it landed frozen on 2026-12-05
(ADR-072) and the dialect-seam lanes drained it to a ZERO baseline. `table-queries/` (the SQL
builders the table read and write paths compose: read-model queries, filter fragments, mutation
helpers) branches for the same reasons and joined FROZEN on 2026-12-06, its 38 sites in 18 files
in `eslint-suppressions.json`, to be drained the same way. In both trees a new difference is a
strategy method, never a new suppression. Not seen: a
lookup keyed by the engine (`TABLES[dialect.kind]`) and a comparison against a constant holding
the name. `sovrium/no-dialect-specific-sql` (no `ILIKE`) is the older, narrower sibling.

## Architecture Flow

```
Server Startup
    │
    ▼
┌─────────────────────────────────┐
│  1. runMigrations()             │  ← Drizzle ORM
│     - Better Auth tables        │    (static schemas)
│     - _sovrium_* tables         │
│     - auth schema + functions   │
└─────────────────────────────────┘
    │
    ▼
┌─────────────────────────────────┐
│  2. initializeSchema()          │  ← Manual SQL
│     - App-defined tables        │    (dynamic schemas)
│     - Junction tables           │
│     - Views, triggers, indexes  │
│     - RLS policies              │
└─────────────────────────────────┘
    │
    ▼
Server Ready
```

## Best Practices

### Adding New Internal Tables

1. **Create Drizzle schema** in `src/infrastructure/database/drizzle/schema/`
2. **Export from schema.ts**: Add `export * from './schema/new-table'`
3. **Generate migration**: Run `bun run db:generate`
4. **Review and commit** the generated migration SQL

### Modifying Auth Tables

Better Auth tables are defined in `src/infrastructure/auth/better-auth/schema.ts`. Modifications should:

1. Update the Drizzle schema
2. Generate a new migration
3. Test with Better Auth integration

### Adding Dynamic Table Features

For new features in app-defined tables:

1. Update `src/domain/models/app/tables/` schemas
2. Update `src/infrastructure/database/sql/sql-generators.ts` for DDL generation
3. Add tests for the new feature
4. Update RLS generators if permissions are affected

**Use the derived name, not the configured one.** A table's configured name may hold spaces, capitals
or hyphens. Every name built from it takes the derived form, trigger, function and index names
included: `databaseTableName` in the database layer, `sanitizeTableName`
(`src/domain/kernel/sql/table-naming.ts`) elsewhere. An AI or MCP tool name goes through
`toolSafeTableName` (`src/domain/models/app/auth/mcp-tool-name-service.ts`), because a provider can
refuse a whole request over one bad tool name.

**A view's filters are compiled twice.** `generateWhereClause` (`views/view-clauses.ts`) writes them
into the `CREATE VIEW` statement, and `viewFiltersForReader`
(`src/domain/models/app/tables/views/view-read-service.ts`) into the records API's query. Fix and test
both. A view with a numeric id and no `query` creates no SQL view, so give the test's view a string id
to reach the first path, and assert on the rows returned, not on the SQL text.

### Changing How a Table Is Migrated

A fresh database proves nothing about a migration. On both engines, start from a populated database,
migrate it again, write a row, then read the triggers and foreign keys back from the catalogue:

- **A PostgreSQL rebuild ends in `DROP TABLE … CASCADE`**, which also drops the foreign keys other
  tables point at it. They must be recreated.
- **An in-place rename keeps the old companions.** `ALTER TABLE … RENAME` leaves triggers, constraints
  and indexes attached under names built from the old table name, so the next step installs a second
  set beside them. A new kind of companion belongs in
  `schema-migration/renamed-table-companions.ts`, which retires them.
- **A partial unique index cannot be a foreign key's target.** PostgreSQL refuses the reference;
  SQLite accepts it, then fails the first insert into the child with `foreign key mismatch`.

### Claiming Due Rows in a Job

A job that reads a limited batch of due rows and claims them one at a time:

- **Excludes the rows it must skip in the query, never after it.** Filtered afterwards, the same
  skipped rows fill every batch and nothing else ever runs.
- **Settles and releases a claim with a token unique to the writer** (`claimProviderOf(provider, token)`
  in `src/infrastructure/storage/catalog-claim.ts`), so a slow writer cannot settle the claim that
  replaced its own.
- **Leaves rows still pending out of every total** a reader sees (`notClaimed()`).

## Summary

| Aspect          | Drizzle ORM                  | Manual SQL                     |
| --------------- | ---------------------------- | ------------------------------ |
| **When**        | Compile-time known schemas   | Runtime-generated schemas      |
| **Type Safety** | Full TypeScript inference    | Manual type assertions         |
| **Migrations**  | drizzle-kit generate         | Generated SQL strings          |
| **Examples**    | users, sessions, _sovrium_\* | app tables, RLS policies       |
| **Location**    | `drizzle/schema/`            | `database/table-operations.ts` |

This hybrid approach provides the best of both worlds:

- **Type safety and tooling** for internal infrastructure
- **Flexibility and control** for user-defined configurations

---

**Last Updated**: 2025-12-16

**Related Documentation**:

- [ADR 003: Runtime SQL Migrations](../decisions/003-runtime-sql-migrations.md) - Decision rationale for runtime SQL generation
- [Config-Driven Schema Generation](./config-driven-schema-generation.md) - Pattern for generating schemas from JSON config
- [Internal Table Naming Convention](./internal-table-naming-convention.md) - All Drizzle-managed tables use `_sovrium_` prefix
- [Soft Delete by Default](./soft-delete-by-default.md) - Affects schema design for both Drizzle and manual SQL tables
