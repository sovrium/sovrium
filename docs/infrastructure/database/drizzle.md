# Drizzle ORM - Type-Safe Database Operations

## Overview

**Package**: `drizzle-orm`
**Version**: `1.0.0-rc.6` (exact pin — see [ADR-030](../../architecture/decisions/030-drizzle-v1-migration-folders.md))
**drizzle-kit Version**: `1.0.0-rc.6` (exact pin, bumped in lockstep)
**Purpose**: TypeScript-first ORM for PostgreSQL and SQLite with SQL-like syntax and full type inference
**Full Reference**: https://orm.drizzle.team/llms.txt
**Databases served**: SQLite as Bun embeds it, or **PostgreSQL 15 or later** (see "PostgreSQL 15 is the floor")
**Upstream source**: `vendor/drizzle-orm/`, brought by `bun run vendor:fetch --only drizzle-orm` (see below)

## PostgreSQL 15 is the floor

Sovrium runs on PostgreSQL 15 or later, in every app
([ADR-185](../../architecture/decisions/185-customer-organisations-on-better-auth.md) D5). Four unique keys
of the engine's tables hold `organization_id`, which is empty in an app of one organisation, and must
still refuse a second row there: they are declared `NULLS NOT DISTINCT`, which PostgreSQL 14 does not
parse. `sovrium start` refuses an older server before it writes anything there, in one sentence naming the
version found and the version needed (`CLI-START-DEGRADED-005`).

- **SQLite has no such clause.** The same keys fold the empty value in the index instead
  (`dialect-sql.ts`), so write a nullable unique key on both schemas, never on one.
- **The specs run on `postgres:16-alpine`**, so a construct only 17 knows fails here and one 15 lacks does
  not. Before using a clause newer than 15, raise the floor in this section, in the refusal and in the
  README: raising it is the maintainer's decision.

## Vendored Upstream Source

`bun run vendor:fetch --only drizzle-orm` brings the **whole** `drizzle-team/drizzle-orm` monorepo, at the `v<version>`
tag of the version installed, into `vendor/drizzle-orm/`: a gitignored, read-only copy ([ADR-031](../../architecture/decisions/031-vendor-foundational-dependencies-as-squashed-subtrees.md)). One
tag covers both pins, `drizzle-orm` and `drizzle-kit`, because they are one repository.

| Read this                                   | For                                                                     |
| ------------------------------------------- | ----------------------------------------------------------------------- |
| `@vendor/drizzle-orm/drizzle-orm/src/...`   | the ORM: query builders, dialect implementations, the migrators         |
| `@vendor/drizzle-orm/drizzle-kit/src/...`   | generation and `up`: the folder layout, the journal, the apply decision |
| `@vendor/drizzle-orm/drizzle-orm/tests/...` | executable answers to "what does this actually do with X?"              |

- **This document is authoritative** for Sovrium's usage rules: the dual-dialect
  facade, the lazy `getDb()` seam, the repository pattern, and above all
  Migration Immutability (below).
- **The upstream source is for implementation detail only** — reading the real
  migrator when a behaviour is unclear. [ADR-030](../../architecture/decisions/030-drizzle-v1-migration-folders.md)
  is a worked example of why that matters: its v0→v1 apply-model table was read
  off the installed package rather than the migration guide, because the guide
  did not say that v1 decides by folder NAME where v0 decided by timestamp.
- **Never import from it** (`sovrium/no-vendor-import` fails the lint gate) and
  never edit it: the next fetch replaces it.

## Why Drizzle for Sovrium

- **Zero Runtime Overhead**: Types resolved at compile time
- **SQL-Like Syntax**: Familiar API for SQL developers
- **Bun Native**: The ORM path uses `bun:sql` (Postgres) and `bun:sqlite` (SQLite) — no external driver for queries (`LISTEN`/`NOTIFY` too runs on `Bun.SQL#listen`; `pg` is a dev dependency for the specs and `drizzle-kit`, see "Key Differences" below)
- **Dual-Dialect**: SQLite zero-config default; Postgres opt-in via `DATABASE_URL`
- **Effect.ts Ready**: Repository pattern with Effect Context and Layer
- **Better Auth Compatible**: Via `drizzleAdapter` with per-dialect schema mapping

> **Both packages are pinned EXACTLY and must move together.** `drizzle-orm` and
> `drizzle-kit` share the migration-folder format: the kit writes it, the ORM reads it.
> A caret on either one lets the resolver drift them apart, and the failure mode is a
> runtime `readMigrationFiles` throw rather than a type error. npm `latest` is still
> `0.45.x`; `1.0.0-rc.6` is the `rc` channel. Bump procedure:
> [`dependency-bump-checklist.md`](../dependency-bump-checklist.md)
> → "drizzle-orm / drizzle-kit".

> **rc.6 changes Sovrium had to absorb** (2026-11-25):
>
> - **The query cache is gone.** `drizzle-orm/cache/core/types` no longer exists, and
>   `prepareQuery` / `SQLiteAsyncPreparedQuery` lost their cache arguments; the gated
>   SQLite session (`sqlite-serialized-client.ts`) follows the new signatures.
> - **`limit` / `offset` are emitted verbatim.** rc.5 dropped a negative or `NaN` limit
>   and a falsy offset on PostgreSQL; rc.6 emits anything but `undefined`, so a negative
>   limit is a SQL error. The two record routes that forward raw query parameters
>   (comments, record history) go through `paginate` in
>   `table-queries/query-helpers/pagination-bounds.ts`, which keeps the rc.5 reading.
>   Every other call site passes a constant or a schema-bounded integer.
> - **PostgreSQL kit snapshots are format 10** (`drizzle-kit up`: `concurrently` dropped
>   from index entries). Representation only; no migration shipped.
> - **SQLite integers** still decode as `number` through both the gated runtime session
>   and the stock driver (measured on rc.6), so no `sql<number>` field needed `.mapWith()`.

> **`int8` arrives as a string on PostgreSQL, and Sovrium sets nothing to get it.**
> The Bun-SQL client's default (`bigint: false`) is the contract: every `int8` arrives
> as a string (`"3"`), never a **BigInt** (`3n`). The rc.4 and rc.5 drivers broke it:
> `construct()` set `client.options.bigint = true` unconditionally, so Sovrium reset it
> to `false` after `drizzlePg(...)` in `db-bun.ts`, `migrate.ts` and
> `counting-logger.ts`. rc.6 no longer forces it, and on Bun 1.4.4 setting
> `options.bigint` after the client is created changes nothing anyway, so the resets
> were removed on 2026-11-25 with the rc.6 bump. The contract is now held by the
> real-PostgreSQL test `int8 aggregates arrive as strings, never BigInt` in
> `src/infrastructure/database/drizzle/db-query-count.test.ts`.
>
> The wire contract is **`int8` → string**, and it is load-bearing in two places:
> `formattedFieldValueSchema` (`src/domain/models/api/tables/tables.ts`) admits
> `String | Finite | Boolean | Null | Array | Record | Struct` and so rejects a
> BigInt outright, and the count/rollup read paths coerce through `toFiniteCount` /
> `Number()`. The only relations that emit `int8` are the **generated lookup views**
> (`SUM(<integer>)`, `COUNT(*)`, `COUNT(CASE …)`); base tables have none, since
> `serial` is `int4`, and every hand-written raw `COUNT(*)` is already cast. That is
> why a lookup-only view is unaffected while a view carrying a count or sum rollup
> is not.
>
> The failure signature, if a driver ever forces BigInt again, is **not** a SQL error. The
> BigInt reaches `decodeOrThrow(listRecordsResponseSchema)` and the server logs
> `[API Error - error _tag] SchemaError` / `[API Error - error message] Expected
FormattedFieldValue` — verbatim, and only `undefined` and `bigint` produce that
> exact text (a `NaN` produces `Expected a finite number`). The client sees a 500
> with no `records` key on list, a 500 on create, `422 submission_invalid` on a form
> post, and an empty SSR render. Raw `INSERT INTO <view>` still succeeds, because
> nothing decodes an `int8` on that path — which is what makes the defect look like
> anything but a type change.
>
> A future bump re-forcing BigInt is caught by that test in
> `src/infrastructure/database/drizzle/db-query-count.test.ts`. That test must go
> through `getDb()`: `account-issuer-preflight.test.ts` pins string-`COUNT` on a
> **raw** `new SQL()` client, which never passes through `construct()` and so stayed
> green throughout. Consider filing this upstream.

> **`date` and `timestamptz` both decode to a UTC-midnight instant — the day
> shift is a LOCAL getter, not the driver.** Measured 2026-09-24 on Bun 1.4.2 +
> postgres:16: `bun-sql` returned the same UTC-midnight `Date` for a `date` and
> a `timestamptz` column under `TZ=UTC`, `Europe/Paris` and
> `America/Los_Angeles`. A local getter on that instant (`toLocaleDateString`,
> `getDate`, `getMonth`) then reads the previous calendar day west of
> Greenwich. Format a date-only value with a UTC getter (`toISOString().slice(0, 10)`,
> `getUTCDate`). The E2E suite pins `TZ=UTC` in `playwright.config.ts` for
> exactly this reason — for the specs' local getters, not for the driver. An
> earlier comment there claimed `date` came back as LOCAL midnight; it does not.

## Sovrium-Specific Configuration

### Database Connection (dual-dialect, lazy)

The eager `drizzle(...)` call at module-import time crashed boot when `DATABASE_URL`
was unset, so the client is built inside a memoized `getDb()` function and exposed
via a proxy. The first caller resolves the dialect; subsequent callers reuse it.

```typescript
// src/infrastructure/database/drizzle/db-bun.ts
import { drizzle as drizzlePg } from 'drizzle-orm/bun-sql'
import { drizzle as drizzleSqlite } from 'drizzle-orm/bun-sqlite'

// `PortableDb` (`drizzle/portable-db.ts`) is the type of a connection on either
// engine: the portable query-builder subset. `execute` (PostgreSQL) and `all`
// (SQLite) are optional on it, so calling either directly fails the typecheck;
// raw SQL goes through `executeRawOn(dialect, runner, query)` in
// `sql/dialect-execute.ts`.
//
// v1 NOTE: `drizzle()` dropped the `schema:` option — its first type parameter
// is now the RELATIONS config (`defineRelations`), not a table map.
export function getDb(): PortableDb {
  /* memoizes a Postgres or SQLite client based on parseDatabaseDialectConfig() */
}

// `getDb()` is the memo behind the layer below, not a door: code reads the
// `Database` service. There is no module-level `db` and no `isSqliteRuntime()`;
// `Database Proxy Census` holds both at zero (ADR-053).

// Postgres-only escape hatch (throws on SQLite); used when raw .execute() is required.
// Takes the service, or a transaction with its dialect.
export function getPgDb(on: { client: PortableDb; dialect: Dialect }): PgDb {
  /* ... */
}
```

**Engine selection** (`src/domain/models/process-env/database/database-dialect.ts`):

- `postgres` — `drizzle-orm/bun-sql` over `DATABASE_URL` (historical behavior, unchanged)
- `sqlite` — `drizzle-orm/bun-sqlite` over a `bun:sqlite` `Database` with WAL +
  foreign-keys + busy-timeout PRAGMAs. Selected when `DATABASE_URL` is unset
  (zero-config, frugal by default).

#### Three v1 driver changes that bite

**`drizzle()` no longer accepts `schema:`.** v1 replaced the relational-query
table map with `defineRelations`, and the first type parameter of `drizzle()` is
now that relations config. Passing a schema object is a type error, and the
consequence reaches further than the call site: the SQLite schema barrel
(`schema-sqlite.ts`) lost its last TypeScript importer, because nothing in
`src/` uses `db.query.*`. It is still load-bearing — `drizzle.config.ts` hands
drizzle-kit its PATH as a string to generate `drizzle/sqlite/` — so it must not
be deleted for looking unreferenced.

**`drizzle-orm/node-postgres` lost the positional-client overload.** The client
moves into the config object:

```typescript
// v0
const db = drizzle(pool, { schema })
// v1
const db = drizzle({ client: pool })
```

This is the `pg`-`Pool` path used by the E2E fixtures, not the `bun:sql` runtime
path, so it surfaces only in `specs/`.

**Column decoding moved into the dialect's `codecs`.** A dialect or session built by hand, rather
than by `drizzle()`, only decodes when it is given them:
`new SQLiteDialect({ codecs: bunSQLiteCodecs })`, as
`src/infrastructure/database/drizzle/sqlite-serialized-client.ts` does. A bare
`new SQLiteDialect()` hands back what is stored: an integer for a boolean or a timestamp, raw text
for JSON, with no type error. On every Drizzle update, re-check each hand-built dialect and prove it
by reading back a boolean, a date and a JSON value.

### Binding values in a raw `sql` template

The template binds whatever it is given, and two JavaScript values do not survive that:

| Value    | What happens                                                                                                                                                                   | Use                                                                                                                                                                                                |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| An array | It expands to a parenthesised list, `($1, $2)`. Several elements raise an error; a ONE-element array becomes `($1)`, is stored as a bare scalar, and the write reports success | `encodeColumnValue(dialect, value, columnType)` (`table-queries/mutation-helpers/column-value-encoding.ts`), its type read by `resolveArrayColumnTypes`; test the one-element case on both engines |
| A `Date` | PostgreSQL binds it; `bun:sqlite` refuses it with a `TypeError` at run time                                                                                                    | `dialect.sql.bindInstant(date)`                                                                                                                                                                    |

**Read an aggregate back through `toFiniteCount`** (`@/domain/kernel/sql/count-coercion`) before it
enters a response. A missing or renamed count column becomes `NaN`, which `??` does not replace; the
response schema then refuses it and the whole route answers 500.

**Never compare an epoch-millisecond column with `CURRENT_TIMESTAMP` on SQLite.** The column holds
an integer and `CURRENT_TIMESTAMP` is text, and SQLite sorts every integer before every text: `<` is
always true and `>` always false, without an error. Compare with `dialect.sql.nowTimestamp()`, or
with `nowEpochMsSqlLiteralOn(dialect)` (`sql/dialect-ddl.ts`) where the statement is text.

### Keyset pagination names its sort key three times

A keyset-paged read states its key in the `ORDER BY`, in the seek condition, and in the value encoded
into the cursor. All three must be the same expression, or rows are skipped or repeated across pages
and nothing fails. Fold case in SQL, never in JavaScript: SQLite's `lower()` is ASCII-only, so
`'É'.toLowerCase()` and `lower('É')` disagree. `admin-bucket-files-repository-live.ts` is the shape to
copy: one `sortColumnExpression` feeds the order, the condition and the cursor's value.

### Testing a generated SQL fragment

Render it and assert both halves. Whether a value was bound or written into the text is the property
that matters, and neither `toBeDefined()` nor a walk over the template's chunks can tell:

```typescript
import { PgDialect } from 'drizzle-orm/pg-core'

const { sql: text, params } = new PgDialect().sqlToQuery(fragment)
expect(text).toBe('"status" = $1')
expect(params).toEqual(['open'])
```

`new SQLiteDialect().sqlToQuery(fragment)` (`drizzle-orm/sqlite-core`) renders the SQLite form.

### Effect Layer

```typescript
// src/infrastructure/database/drizzle/layer.ts
export class Database extends Context.Service<Database, DatabaseService>()('Database') {}

// A server's runtime provides this, once: acquiring leases the client and resolves
// the dialect; releasing closes the client once no other server holds it.
export const DatabaseLive = Layer.effect(Database /* acquireRelease over a lease */)

// The boot's steps, the CLI and a build, where no server owns the client. Forwards to
// the same memo, closes nothing. `Database Proxy Census` freezes who may use it.
export const DatabaseUnownedLive = Layer.sync(Database, unownedDatabase)
```

### Auth Schema Isolation (Postgres)

Under Postgres, auth tables use `pgSchema('auth')` to isolate from user tables.
Under SQLite, the `auth` schema concept does not exist — Better Auth tables live
in the single SQLite database file (see `src/infrastructure/database/drizzle/schema-sqlite.ts`).

```typescript
// src/infrastructure/auth/better-auth/schema.ts
import { pgSchema } from 'drizzle-orm/pg-core'

export const authSchema = pgSchema('auth')
export const users = authSchema.table('user', {/* ... */})
```

### Better Auth Adapter (dialect-aware)

The provider and schema map are chosen at runtime based on the active dialect:

```typescript
// PostgreSQL
database: drizzleAdapter(db, {
  provider: 'pg',
  usePlural: false,
  schema: drizzleSchemaPg, // pgSchema('auth') tables, model-name keys
})

// SQLite
database: drizzleAdapter(db, {
  provider: 'sqlite',
  usePlural: false,
  schema: drizzleSchemaSqlite, // sqlite-core auth tables, same model-name keys
})
```

Schema-map keys are Better Auth **model names** (`user`, `session`, `account`,
`verification`, `twoFactor`), not table names — required to work around
[GitHub #5879](https://github.com/better-auth/better-auth/issues/5879).

### Repository Pattern with Effect

```typescript
export class UserRepository extends Context.Tag('UserRepository')<
  UserRepository,
  {
    readonly findById: (id: number) => Effect.Effect<User, UserNotFoundError | DatabaseError>
    readonly save: (user: User) => Effect.Effect<void, DatabaseError>
    readonly list: () => Effect.Effect<readonly User[], DatabaseError>
  }
>() {}

export const UserRepositoryLive = Layer.effect(
  UserRepository,
  Effect.gen(function* () {
    const { client } = yield* Database
    return UserRepository.of({
      findById: (id) =>
        Effect.tryPromise({
          try: async () => {
            const result = await client.select().from(users).where(eq(users.id, id))
            return result[0]
          },
          catch: (error) => new DatabaseError(error),
        }).pipe(
          Effect.flatMap((result) =>
            result ? Effect.succeed(result) : Effect.fail(new UserNotFoundError(id))
          )
        ),
      // ...
    })
  })
)
```

### Migration Commands

```bash
bun run db:generate         # Generate migration from schema changes
bun run db:migrate          # Apply migrations to database
bun run db:push             # Push schema changes directly (dev only)
bun run db:studio           # Launch Drizzle Studio (database GUI)
bun run db:check            # Check migration status (drizzle-kit check)
```

**Naming a migration.** Neither `db:generate` nor `db:generate:sqlite` takes `--name`: the first hands
it to the script it chains, the second does not forward it, and both leave drizzle-kit's random name
without a word. Call drizzle-kit itself, once per dialect, and run the chained script after PostgreSQL:

```bash
DATABASE_URL=postgres://localhost/unused bunx drizzle-kit generate --name owed_delete_organization
bun run scripts/dev/postprocess-drizzle-migrations.ts
DATABASE_URL=file:./drizzle/sqlite-gen.db bunx drizzle-kit generate --name owed_delete_organization
```

Generating reads the schema, never the database. A folder generated under a random name may be renamed
as long as no release carries it, keeping its timestamp; a development database that already ran it is
recreated, because the name is what says a migration was applied.

### SQLite `.unique()`: a v1 model change, and one destructive quirk

**Never trust `db:generate` on SQLite to preserve a `.unique()` that shares a column with a
plain `index()`. Read every generated SQLite migration for `DROP INDEX ... _unique` before
committing it.**

Kit v0 realised a column's `.unique()` on SQLite as a separate named unique index —
`CREATE UNIQUE INDEX \`<table>_<col>_unique\``(see`drizzle/sqlite/20260826115525_careful_risque/migration.sql:6`). Kit v1 models it as a
**table-level unique constraint** instead, so it sees a diff on every such column even though
nothing about the schema changed.

That representation change alone is benign — the named unique indexes still exist in every
deployed SQLite database and still enforce uniqueness; they are simply no longer described by
the snapshot. What is NOT benign is how v1 handles a column carrying BOTH `.unique()` and an
`index()` on the same column: **it drops the unique entirely, silently.** Measured against
this schema, 12 columns were affected; 9 were correctly re-expressed as inline `UNIQUE`, and
3 got a bare `DROP INDEX IF EXISTS` with no replacement:

| Table                          | Column            | Same-column index                      |
| ------------------------------ | ----------------- | -------------------------------------- |
| `auth_oauth_client`            | `client_id`       | `oauthClient_clientId_idx`             |
| `system_automation_pauses`     | `automation_name` | `automation_pauses_automationName_idx` |
| `system_file_storage_metadata` | `key`             | `file_storage_metadata_key_idx`        |

Applying that migration would have removed uniqueness from every deployed SQLite database
with no error and no failing test. It was never committed.

The behaviour is an upstream defect, reproduced minimally on a FIRST generate against an empty
output directory — so it is not a diffing artifact, and a fresh install is affected too. An
index on a _different_ column does not trigger it, and **PostgreSQL is unaffected**: the same
schema keeps its `UNIQUE` there, which makes this a cross-dialect inconsistency as well.

**The re-sync used here.** Because this is a representation change rather than a schema change,
it was resolved as generation-state maintenance and **no migration was shipped**: the emitted
folder was deleted, and the `ddl` array of the last converted SQLite snapshot
(`drizzle/sqlite/20260830063505_jazzy_karma/snapshot.json`) was replaced with the one kit v1
derives from the schema — 12 `indexes` entries with `isUnique: true` out, 9 `uniques` entries
in, envelope (`id`, `prevIds`, `version`, `dialect`, `renames`) untouched. Snapshots are
explicitly outside the immutability gate and are never read by the runtime migrator, so
rewriting one cannot affect an upgrade — only the next generated diff, which is exactly what
needed correcting. Both dialects then report `No schema changes`.

The 3 dropped uniques are a **standing divergence**: the constraint still exists in every
deployed database and in the released `0000`-era DDL, but the snapshot no longer describes it.
Re-adding it means an explicit `unique()` in the table's index array (a real migration), not a
regenerate.

### Snapshot chain (one head per dialect)

Each `snapshot.json` names its parent(s) in `prevIds`, and `drizzle-kit generate` diffs the
schema against the **head**: the one snapshot no other names as a parent. Two branches that
were each generated off the same parent and merged in git leave **two heads**. Kit then has to
reconcile them first. PostgreSQL's `diff` snapshots carry footprints, so kit can often prove
the branches commute and stays quiet. SQLite's full-state snapshots are compared against the
fork parent, and a table that both branches' states contain reads as created twice:
`Conflicting migrations detected`, exit 1, and nobody can generate the next migration.

**The 2026-11-25 repair.** On both dialects `record_shares` merged `wallet_address` +
`booking_links`, while `ai_compute_status_proposal` merged the inbound-email chain (which had
carried on from `wallet_address`) with `booking_links` again, so `record_shares` was a
dangling head. The repair re-pointed the `booking_links` parent of `ai_compute_status_proposal`
at `record_shares`, which already descends from it:

1. **Re-link.** Edit only the later head's `prevIds`. Never touch a `migration.sql`; those are
   frozen (next section). The runtime migrator applies folders by name and never reads
   `prevIds`, so the change cannot move what any deployed database runs. Every folder on both
   branches was already applied in folder order, so the linear chain describes what deployed
   databases already have.
2. **Re-sync the state (SQLite only).** A full-state snapshot must now also hold what the other
   branch added (`system_record_shares` here). Run `bun run db:generate:sqlite`, check the
   emitted `migration.sql` is exactly the other branch's DDL, copy the emitted snapshot's
   `ddl` into the re-linked one (envelope untouched), delete the emitted folder. A PostgreSQL
   snapshot is a `diff` and needs no re-sync: its state is replayed through the new parent.
3. **Prove it.** `bun run db:generate:sqlite` and `bun run db:generate` both print
   `No schema changes` and leave `git status --porcelain drizzle/` empty; `bunx drizzle-kit
check` is clean with and without a PostgreSQL `DATABASE_URL`; the upgrade-path test passes
   on both dialects.

**Enforced: `Migration Snapshot Chain`** (`scripts/drift/check-migration-snapshot-chain.ts`,
Global Drift Check, `--skip-migration-snapshot-chain`) fails when a dialect has more or fewer
than one head, a `prevIds` entry resolves to no snapshot, or an id repeats. It runs on every
merge, so the branch that creates the second head is the one that goes red. It cannot tell
whether the head matches the schema; only a generate does.

### Landing a branch that carries migrations

For a branch whose migrations were never released, when `main` gained one of its own meanwhile. `M` is
the newest migration folder of `main`, per dialect. The runtime applies folders by name, so an installed
app runs `M` then the branch's, while a fresh one runs them in name order: the two must be the same
order.

1. **Renumber only if `M` sorts after the branch's first folder** of that dialect. `git mv` every folder
   of the branch to a timestamp after `M`, keeping the suffixes and their order. Never rename a folder of
   `main`, never edit a `migration.sql`. A development database that already ran the old names is
   recreated.
2. **Relink**, renumbered or not. In the `snapshot.json` of the branch's FIRST folder, replace the parent
   in `prevIds` with the `id` of `M`. The later links stay.
3. **Re-sync the SQLite state.** `bun run db:generate:sqlite` must emit exactly what `main` added. Copy the
   emitted snapshot's `ddl` into the branch's LAST snapshot, delete the emitted folder, run it again: it
   prints `No schema changes`.
4. **Check PostgreSQL.** `bun run db:generate` with a `postgres://` `DATABASE_URL` set (unset, the config
   resolves to SQLite) prints `No schema changes`.
5. **Regenerate** `bun run scripts/build/generate-embedded-static-assets.ts`. If the generated file
   conflicted, take either side first.
6. **Prove it**: `bun run scripts/drift/check-migration-snapshot-chain.ts` (one head per dialect),
   `bun run scripts/drift/check-released-migration-immutability.ts` with the new tag fetched, then the
   upgrade path and the branch's own migration tests under `src/infrastructure/database/drizzle/`. A test
   that names a renumbered folder is changed with it.
7. Commit `drizzle/` and the generated file apart from the non-product paths.

### Migration Immutability (Released Migrations Are Frozen) — CRITICAL

**Once a migration ships in a release, it is immutable. Never rename, edit, re-number, squash, or delete an already-released migration.** New schema changes are ALWAYS expressed as brand-new incremental migrations appended after the existing set — for BOTH dialects, in the same change (see the dual-dialect regen rule elsewhere in this doc).

**The on-disk shape.** Since v1 a migration is a DIRECTORY, and the directory name is its identity:

```
drizzle/
  20260602205447_icy_northstar/
    migration.sql      ← the only file the runtime migrator reads
    snapshot.json      ← drizzle-kit generate input; never read at runtime
  20260830063526_perpetual_karma/
  sqlite/              ← the SQLite dialect set, nested but independent
    20260602205456_mute_cassandra_nova/
      migration.sql
      snapshot.json
```

There is no `meta/_journal.json`. The 14-digit prefix is `YYYYMMDDHHMMSS` in **UTC at second precision**, and ordering is `localeCompare` over the folder names.

**Why this is load-bearing.** The runtime migrator (`drizzle-orm/bun-sql/migrator` + `bun-sqlite/migrator`, invoked from `migrate.ts`) identifies an applied migration by **name**:

1. `readMigrationFiles` walks `<dir>/<folder>/migration.sql`, taking `name` from the folder and `folderMillis` by decoding its prefix. It **throws** if it finds a `meta/_journal.json` ("We detected that you have old drizzle-kit migration folders").
2. On the first boot after an upgrade it runs `upgradeIfNeeded` against `__drizzle_migrations`, adding the `name` and `applied_at` columns, then back-fills the existing rows: each row's `created_at` **truncated to seconds** is matched against `folderMillis`, falling back to the content **hash** when a second is ambiguous or the timestamp does not resolve. A row matching nothing **throws** — "migrations in the database that do not match any local migration".
3. Thereafter it applies every local migration whose NAME is not already a row.

Two consequences follow, and they are not equally severe:

- **Renaming a released migration re-runs it.** The new folder name is not in `__drizzle_migrations`, so step 3 applies it again → `CREATE TABLE ... already exists` → **`Sovrium failed to start: MigrationError`**. Invisible on a fresh install, fatal for every existing one.
- **Editing a released migration's bytes breaks the step-2 hash fallback.** Narrower, because the hash is a fallback rather than the primary path — but it is still the difference between an upgrade that completes and one that throws.

> **A correction worth keeping.** Both agents that planned this upgrade asserted that the second-precision folder name makes the timestamp match MISS, leaving the hash as the only thing standing between an upgrade and a boot crash. That is wrong: upstream truncates the stored `created_at` to seconds too, so the timestamps match. Measured on this repository, all 14 pg and all 14 sqlite `when` values fall in **distinct seconds**, so every legacy row matches by timestamp and the hash is a pure fallback. Byte identity still matters — it is the fallback and the immutability contract — but it is not the last line of defence it was described as.

**`created_at` stays mixed-precision after the upgrade.** Rows written before v1 keep their millisecond value; rows written after carry `folderMillis`, which is always `*000`. Anything joining on that column must tolerate both.

**Incident (v0.12.0) — the pre-v1 timestamp model.** Under v0 the apply decision was made by TIMESTAMP rather than name: the migrator compared each journal entry's `when` against the last applied `created_at` and ran the SQL iff `lastApplied.created_at < entry.when`, with the content hash stored but ignored. A commit that squashed the migration history into one fresh baseline rewrote the released `0000` in place — pg `0000_icy_northstar` → `0000_lying_mandrill`, sqlite `0000_mute_cassandra_nova` → `0000_graceful_tombstone`, with a newer `when` — and deleted the real incremental `0001`-`0003`. Its "no deployed database has applied the old migrations" assumption was false: `0000` shipped in **v0.11.0**. Every v0.11.0 → v0.12.0 upgrade crashed at boot (reproduced). Fixed in v0.12.1 by restoring the released `0000` identity (byte-identical) and re-expressing the delta as the original `0001`-`0003` incremental migrations. The mechanism has changed but the lesson has not, and the record is kept because a checkout of any tag at or before v0.24.0 lands on that model. Regression coverage: `src/infrastructure/database/drizzle/migrate-upgrade-path.test.ts` (both dialects; v0.11.0 and v0.22.2 baselines vendored under `__fixtures__/`, deliberately left in the **v0 layout** so the tests exercise `upgradeIfNeeded` rather than the already-upgraded path).

**Rules of thumb:**

- Schema change → `bun run db:generate` (per dialect) → a NEW `<14digits>_<name>/` folder. Never touch older ones.
- Pre-release consolidation/"squash" of migrations is FORBIDDEN once any migration in the chain has shipped — there is no `__drizzle_migrations`-safe way to re-baseline a released set.
- Deleting a table means a new `DROP TABLE` migration, never editing the `CREATE TABLE` out of the baseline.
- Never commit a `meta/_journal.json` under `drizzle/`. v1 throws on sight of one, so a stray journal is a guaranteed boot failure for every mode including the compiled binary.
- After adding/restoring migrations, regenerate the embedded manifest (`bun run scripts/build/generate-embedded-static-assets.ts`) so the compiled binary ships the new files — the `Generated Assets Drift` Tier-1 step enforces this.

**The conversion is ONE-WAY, and that constrains scheduling.** `drizzle-kit up` rewrites the tree and deletes both journals; there is no "down", and a v1 tree cannot be read by a v0 migrator. Rollback is therefore a `git revert` of the entire change-set, and it is only available while **no new migration has been generated on top**. No schema change may land between the conversion commit and the release that ships it.

> **ENFORCED: `Released Migration Immutability`.** The guard lives at
> `scripts/drift/check-released-migration-immutability.ts`, wired into the Global Drift Check
> gate (`scripts/quality/check-drift.ts`) and therefore into `bun run quality` and CI.
>
> It is **dual-mode**, because the released tag and the working tree can legitimately be
> in different layouts during and after the conversion. Each side is normalised,
> independently and per dialect directory, into the record
> `{dialectDir, ordinal, name, suffix, whenMillis, sha256, path}` — read from the journal
> under v0, from the folder names under v1. Three assertions then run per dialect
> directory, pairing by `name` within a mode and by name SUFFIX across the v0→v1
> transition (`0000_icy_northstar` ↔ `20260602205447_icy_northstar`):
>
> 1. every released migration still EXISTS (missing → `deleted`; its bytes found under
>    another identity → `renamed`);
> 2. its bytes are unchanged (matched pair, different sha256 → `edited`);
> 3. its `whenMillis` is preserved — **exactly** within a mode, and at SECOND granularity
>    **only** across the v0→v1 transition, because `drizzle-kit up` truncates `when` when
>    it names the folder and the sub-second remainder is unrecoverable.
>
> A fourth assertion checks that the `localeCompare` order of the current names reproduces
> the released ordinal order. Additions after the released set are never findings.
>
> Six things worth knowing before you touch it:
>
> - **The baseline moves with the tag.** A rewrite that is itself released becomes the new
>   truth on the next run. That is exactly why the guard could not be wired in v0.12.1 —
>   the then-latest tag (`v0.12.0`) _was_ the illegal rewrite.
> - **It needs the tag to be visible.** `git describe` is unusable in a shallow clone, so
>   the check picks the highest semver `v*` tag from `git tag --list`. A depth-1 CI
>   checkout fetches no tags, so `.github/workflows/ci.yml` fetches the newest one
>   immediately before the gate. Locally, `git fetch --tags`.
> - **The v0 reader is kept PERMANENTLY.** A `git bisect` or checkout to any tag at or
>   before v0.24.0 lands on the journal layout, and a check that went inert there would be
>   useless exactly when someone is hunting a migration bug.
> - **It fails loudly rather than vacuously.** Six FLOORs throw rather than passing: no
>   visible tag (1); a dialect directory yielding zero records (2); an undecidable layout,
>   neither journal nor folders (3); a record whose SQL does not resolve, or a 14-char
>   prefix that is not a real UTC instant (4); **a `meta/_journal.json` in a v1 working
>   tree** (5), which is the guaranteed boot failure above; and **a v1 tag against a v0
>   working tree** (6), which is a revert rather than a downgrade path.
> - **Snapshots are out of scope.** They are drizzle-kit generation state and are never
>   read by the runtime migrator, so rewriting one cannot break an upgrade — only the next
>   generated diff.
> - **It narrates its own scope**, so a silent pass is distinguishable from a check that
>   did nothing. On the converted tree it prints:
>
>   ```
>   Released Migration Immutability scope — baseline v0.24.0 (newest of 62 release tag(s));
>   froze 28 migration(s) across 2 dialect dir(s) [drizzle: v0→v3, 14 released — LAYOUT
>   TRANSITION; drizzle/sqlite: v0→v3, 14 released — LAYOUT TRANSITION]; …
>   ```
>
> Skip flag: `--skip-migration-immutability` (forwarded from `bun run quality`).

### Configuration

```typescript
// drizzle.config.ts
import { defineConfig } from 'drizzle-kit'

export default defineConfig({
  schema: './src/infrastructure/database/drizzle/schema.ts',
  out: './drizzle',
  dialect: 'postgresql',
  dbCredentials: { url: process.env.DATABASE_URL! },
  verbose: true,
})
```

`strict` is gone: drizzle-kit v1 removed the `push --strict` confirmation prompt, and the
key is rejected by the config schema. `verbose` is unchanged and still accepted.

The real config is dialect-aware — it branches on `parseDatabaseDialectConfig()` so the
PostgreSQL and SQLite sets are generated into `drizzle/` and `drizzle/sqlite/`
respectively. The SQLite branch's `schema:` value is the ONLY reference to
`schema-sqlite.ts` left in the repository, and it is a string, so no static analysis can
see it.

### Type Inference

```typescript
// Always infer types from schema
export type User = typeof users.$inferSelect // Select type
export type NewUser = typeof users.$inferInsert // Insert type
```

## Key Differences from Generic Drizzle

- **Bun-only drivers on the ORM path**: `drizzle-orm/bun-sql` (Postgres) + `drizzle-orm/bun-sqlite` (SQLite); no `postgres`/`better-sqlite3` packages, and every Drizzle query goes through Bun's built-ins
- **`pg` is a dev dependency, never on the engine's path**: `LISTEN`/`NOTIFY` runs on Bun's own driver (`Bun.SQL#listen`, `src/infrastructure/database/pg-notify-listener.ts`, used by the two AI listeners), so nothing under `src/` imports `pg` and it never reaches the compiled binary. `pg` remains only for the specs (`specs/fixtures/database.ts` and the specs that open their own `Pool`) and for `drizzle-kit`, which uses it as its PostgreSQL driver. **Do not reintroduce it in `src/`**: queries belong to Drizzle, notifications to `Bun.SQL`. See `@docs/infrastructure/dependency-bump-checklist.md` for the pg v9 TLS hazard, which now concerns `drizzle-kit` against a remote database only
- **Lazy + memoized init**: `getDb()` builds the client on first use, and the `Database` service's client forwards to it, so boot paths that never touch the database never trigger init
- **Dual dialect, single service**: `Database` carries `{ client: PortableDb, dialect }`; ask `dialect.kind` or the `dialect.sql` strategy, resolved once. Use `getPgDb()` only when Postgres semantics (raw `.execute()`, materialized views) are required
- **No relational-query API**: `drizzle()` takes no `schema:` under v1 and the repo has zero `db.query.*` callers, so the `defineRelations` surface is unused and the former `relations()` graph was deleted rather than ported. Table objects are imported directly where needed
- **`drizzle-kit drop` no longer exists** (v1 removed it), so there is no `db:drop` script. `db:check` is unaffected. Removing a migration is not a supported operation anyway — see Migration Immutability above
- **Effect DI**: Database accessed via `yield* Database` (a `Context.Service`), never imported directly in Application layer
- **Schema isolation**: Postgres auth tables live in `pgSchema('auth')`; SQLite has no schema concept (single file)
- **Repository pattern**: All database access through Effect-wrapped repositories
- **Transaction type**: `DrizzleTransaction` exported for transaction callback parameters. In SQLite mode the runtime value is a `bun:sqlite` transaction (query-builder subset only — raw `tx.execute()` is Postgres-only)

## Full Documentation

- Official: https://orm.drizzle.team/
- LLM-optimized: https://orm.drizzle.team/llms.txt
- Bun SQL: https://bun.sh/docs/api/sql
