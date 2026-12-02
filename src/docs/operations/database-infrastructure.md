# Database Infrastructure

> SQLite as the zero-config default, PostgreSQL through `DATABASE_URL`, the embedded data directory, the static page-render cache, and the standalone binary that bundles it all.

Sovrium stores data in an embedded SQLite file with no setup. Set one variable to switch to PostgreSQL:

```bash
export DATABASE_URL="postgresql://user:password@db.example.com:5432/crm"
```

Everything else ships in one binary, and a page cache serves static pages from memory.

## SQLite by default

With no `DATABASE_URL`, Sovrium creates `./.sovrium/database.db` on first start and runs every core feature on it: tables, sign-in, records, migrations and forms. The startup banner prints `Database: SQLite (<absolute path>)`.

Only the service account can read the data directory and the database files. Like local file storage and a local AI model, SQLite is the default because you opt into a managed service, never out of one.

## PostgreSQL when configured

A `postgresql://` URL makes Sovrium connect to PostgreSQL and print `Database: PostgreSQL`. No SQLite file is created. The scheme decides:

| `DATABASE_URL` value                      | Resolves to                                                         |
| ----------------------------------------- | ------------------------------------------------------------------- |
| `postgres://…` or `postgresql://…`        | PostgreSQL at that URL.                                             |
| _unset or empty_                          | SQLite at `./.sovrium/database.db`: the zero-config default.        |
| `file:./x.db` or `file:/abs.db`           | SQLite at the resolved path.                                        |
| `sqlite:./x.db` or `sqlite:///abs.db`     | SQLite alias for the same on-disk file.                             |
| `:memory:`                                | Ephemeral SQLite: dialect-level only, not a full deployment target. |
| anything else (a bare path, `mysql://` …) | Throws `Unsupported DATABASE_URL scheme: …` at boot.                |

A bare file path is refused at boot. Prefix it with `file:`.

A few features need PostgreSQL, such as vector-backed semantic search. On SQLite they answer `501` with `requires-postgres`. Switch to PostgreSQL to use them, with no config change.

:::details A managed PostgreSQL ran out of disk

The provider keeps the database reachable but makes every transaction read-only, so writes fail with `cannot execute INSERT in a read-only transaction` while reads go on. Sovrium's scheduled clean-ups (activity-log retention, table `retention`, run history, form drafts, the webhook outbox) still run and free space. Each logs what it deleted, and one the server still refuses is logged and retried at its next tick. Growing the volume is up to you.

:::

## The data directory

All local state lives under one directory you can move:

| Variable           | Default            | Description                                                                 |
| ------------------ | ------------------ | --------------------------------------------------------------------------- |
| `DATABASE_URL`     | _unset, so SQLite_ | Database engine and location selector.                                      |
| `SOVRIUM_DATA_DIR` | `./.sovrium`       | Root for the SQLite file, lock files, the encryption key and local storage. |

## Static page cache

A page whose HTML is the same for every visitor, such as a pricing or about page, renders once and is served from memory to anonymous visitors. It is on by default.

| Variable                | Default | Options      | Description                                                                       |
| ----------------------- | ------- | ------------ | --------------------------------------------------------------------------------- |
| `ECO_PAGE_CACHE`        | `on`    | `on`, `off`  | In-memory cache of page HTML. Operators opt out; they never opt in.               |
| `ECO_PAGE_CACHE_MAX_MB` | `64`    | integer (MB) | Byte budget for the cached pages; past it, the least recently served are evicted. |

You declare nothing: Sovrium decides which pages are cacheable. Signed-in and preview requests, and any request carrying a session cookie, an API key or an `Authorization` header, never use the cache. A config change empties it, and a page built from a `contentDir` refreshes when you edit, add or remove an article.

:::details Which pages are cached

- **Cached**: a public page whose HTML cannot vary by request, and a page whose only outside input is its `contentDir` of markdown files.
- **Never cached**: a page with non-public access, a collection, a data source or file source, a code block built from rows (`contentFrom`), a form field whose choices come from a source (`optionsSource`), presence, an invitation page, a data-bound sidebar, a form prefilled from `$query.<name>` or `$now`, a `$app.origin` reference, or a parameterised route with no `contentDir`.
- Components placed with `$ref` or `component`, and every breakpoint's `responsive.<breakpoint>.children`, count as part of the page.
- A page larger than the whole `ECO_PAGE_CACHE_MAX_MB` budget is not cached.

:::

:::details The cache headers a CDN sees

Every page carries `X-Render-Cache: hit | miss | bypass` and a `Cache-Control` header:

- `public, max-age=300` with a weak `ETag`: a cached page.
- `public, no-cache` with a weak `ETag`: an anonymous page that reads table data, or one that differs by reader (a component shown only to signed-in readers, some roles, a capability or a `$user` condition, and the `auth.landingPath` page). A browser asks again on every visit and gets `304 Not Modified` while nothing changed.
- `public, max-age=60, stale-while-revalidate=300`: other anonymous pages that cannot be cached.
- `private, no-store`: an invitation page, always.
- `private, no-cache`: a signed-in or preview render, and any request that carried a credential.

:::

**Ecoconception** documents the full `ECO_*` contract.

## Answers kept between writes

A signed-in page is drawn on every request, but the answers it reads are kept in memory until a write changes what they read. That covers a signed-in reader's reads of the app's tables (a list, a record, a view's records) and a table's figures (`GET /api/tables/{table}/aggregate`). There is nothing to configure.

An administrator sees which answers came from memory in the page's `Server-Timing` header (see **Metrics scraping**).

:::details What is kept, for whom, and for how long

- **For one reader.** An answer is kept for the person it was computed for: her account, role, groups, assignments and every attribute a rule compares. A role lowered, a group left, an assignment revoked or a ban takes effect on her next request, whoever made the change.
- **Until a write touches it.** A write to a table, or to a table a lookup, rollup, count or linked label reads, makes every answer that read it be read again, for every reader. A config reload and a restart start from nothing.
- **Never kept.** Visitors' reads, answers that compare with the clock or a date (`$today`, `$now`, a day in a filter), rows of an outside database, a view computed by SQL or refreshed on a schedule, an automation bound to a page as a source, a table showing people or files, and a table that tracks reading, takes comments or shares records. Page HTML is never kept here.
- **Not with read replicas.** A server with `DATABASE_READ_REPLICA_URLS` keeps nothing.
- **Bounded.** At most 32 MB per server process, least recently used first out, and every answer is read again five minutes after it was computed.
- **Several servers on one database.** On PostgreSQL a server keeps answers only while it is the only server of its database. Two servers of 0.48 or later are safe together: both read every answer while both run, and each keeps answers again within a second of the other stopping. Never run a server older than 0.48 beside a newer one: kept answers could be up to five minutes old. Stop the old server first.
- **After an idle spell.** A server nobody called for `DATABASE_POOL_IDLE_TIMEOUT_SECONDS` announces itself again before its next write; with another server running, that write waits under a second. A write is refused with `503` and `Retry-After` only when the server could not reach its database for ten seconds.
- **Writes from Sovrium commands.** `sovrium seed`, `sovrium import --apply`, `sovrium automations test` and `sovrium automations held --release` show their writes once they finish, within a second on PostgreSQL.
- **Writes from elsewhere.** An SQL client, a script or a load with triggers off is seen at once on SQLite and within five minutes on PostgreSQL. Restart the server to show it at once.
- **A command killed on PostgreSQL.** If `sovrium seed` or `sovrium import --apply` was killed, ran out of memory or crashed, or an automation run from the shell was interrupted, pages may miss its last write for up to five minutes. Restart the app, or wait.

:::

## Running in a small container

On Linux the heap is sized against the container's memory limit, but the database, upload buffers and the page cache count against that limit too. On a small container, shrink the cache and leave headroom:

| Variable                | Example     | Effect                                                                        |
| ----------------------- | ----------- | ----------------------------------------------------------------------------- |
| `ECO_PAGE_CACHE_MAX_MB` | `16`        | Byte budget of the page cache, in megabytes.                                  |
| `BUN_JSC_forceRAMSize`  | `402653184` | The memory size, in bytes, the heap is sized against. Set it below the limit. |

Under a 512 MiB limit, a cache of `16` or `32` and a `BUN_JSC_forceRAMSize` of about three quarters of the limit (`402653184`) keep the instance inside it.

## One binary

Sovrium ships as one executable that needs no Bun or Node.js on the host. It carries the CLI, the migrations for both databases, the browser scripts, the templates and example configs, the CSS engine and this manual. It behaves the same from any working directory.

## Related reading

- **Installation**: getting the binary and running it.
- **Environment Variables**: the full reference, including `DATABASE_URL` and `SOVRIUM_DATA_DIR`.
- **Schema Migrations**: the migration sets each dialect applies.
- **Buckets Overview**: local and S3 storage, the `STORAGE_PROVIDER` twin.
- **Ecoconception**: the `ECO_PAGE_CACHE` contract and the wider posture.
