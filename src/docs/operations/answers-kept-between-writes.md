# Answers Kept Between Writes

> A signed-in page is drawn on every request, but the answers it reads are kept in memory, per reader, until a write changes what they read.

Use when the person asks: "a change I made in SQL does not show", "why is my page stale", "are signed-in pages cached", "can I run two servers on one database".

## Operation

No operation ships for this: the engine decides, and there is nothing to configure.

## See it at work

```bash
curl -sI -H "Cookie: <administrator session cookie>" https://app.example.com/invoices | grep -i server-timing
# the second call lists cache;desc="hit invoices": an answer served from memory
```

A signed-in reader's reads of the app's tables (a list, a record, a view's records) and a table's figures (`GET /api/tables/{table}/aggregate`) are kept. A sort, filter or search she asks of a list is kept exactly as her page's reads are. A request with an API key or a token always reads the database. An administrator sees which answers came from memory in the page's `Server-Timing` header (see **Server Timing in the Browser**).

## Constraints on what is kept

- For one reader: her account, role, groups, assignments and every attribute a rule compares. A role lowered, a group left, an assignment revoked or a ban takes effect on her next request, whoever made the change.
- Until a write touches it: a write to a table, or to a table a lookup, rollup, count or linked label reads, makes every answer that read it be read again, for every reader. A config reload and a restart start from nothing.
- Never kept: visitors' reads, answers that compare with the clock or a date (`$today`, `$now`, a day in a filter), rows of an outside database, a view computed by SQL or refreshed on a schedule, an automation bound to a page as a source, a table showing people or files, and a table that tracks reading, takes comments or shares records. Page HTML is never kept here.
- A server with `DATABASE_READ_REPLICA_URLS` keeps nothing.
- At most 32 MB per server process, least recently used first out; every answer is read again five minutes after it was computed.

## Constraints with several servers and outside writes

- On PostgreSQL a server keeps answers only while it is the only server of its database. Two servers of 0.48 or later are safe together: both read every answer while both run, and each keeps answers again within a second of the other stopping. Never run a server older than 0.48 beside a newer one: kept answers could be up to five minutes old. Stop the old server first.
- A server nobody called for `DATABASE_POOL_IDLE_TIMEOUT_SECONDS` announces itself again before its next write; with another server running, that write waits under a second. A write is refused with `503` and `Retry-After` only when the server could not reach its database for ten seconds.
- `sovrium seed`, `sovrium import --apply`, `sovrium automations test` and `sovrium automations held --release` show their writes once they finish, within a second on PostgreSQL.
- An SQL client, a script or a load with triggers off is seen at once on SQLite and within five minutes on PostgreSQL. Restart the server to show it at once.
- If `sovrium seed` or `sovrium import --apply` was killed, ran out of memory or crashed on PostgreSQL, or an automation run from the shell was interrupted, pages may miss its last write for up to five minutes. Restart the app, or wait.

## Prove it live

Sign in as an administrator, open a page twice, and read its `Server-Timing` header in the browser's Network panel: the second load lists `cache;desc="hit <table>"` entries.
