# Environment Variables: Read Replicas

> Send page reads to PostgreSQL read replicas, so the primary keeps its connections for writes.

Use when the person asks: "add a read replica", "spread the load over two databases", "a record I just saved does not show", "the replica is lagging".

## Operation

No operation ships for this: set the variables below in a `.env` beside the config, or in the host's environment, then restart the server.

## Config

```bash
DATABASE_URL=postgresql://app:secret@primary:5432/app
DATABASE_READ_REPLICA_URLS=postgresql://app:secret@replica-1:5432/app,postgresql://app:secret@replica-2:5432/app
DATABASE_REPLICA_MAX_LAG_SECONDS=5
DATABASE_READ_YOUR_WRITES_SECONDS=10
```

## Constraints

- `DATABASE_READ_REPLICA_URLS`: comma-separated PostgreSQL replicas, eight at most. Replicas are standbys or logical subscribers holding the primary's data. `GET` and `HEAD` requests read the app's own tables from a healthy replica, so a page may be up to `DATABASE_REPLICA_MAX_LAG_SECONDS` (default `5`, 1 to 60) old.
- Everything else stays on the primary: writes, sign-in and sessions, `/api/auth/` and `/api/admin/`, automation starts, and every read of roles, grants, API keys, invitations and the engine's own tables. Permissions are always current.
- After a successful write, the caller reads the primary for `DATABASE_READ_YOUR_WRITES_SECONDS` (default `10`, 1 to 300, at least the lag ceiling). A signed marker carries this, as a cookie (`__Host-sovrium_read_after`, or `sovrium_read_after` on loopback) and a `Sovrium-Read-After` header, honoured on every instance sharing the auth secret. A marker issued to a session is honoured only with that session; a forged, expired or foreign one is ignored.
- With replicas, the primary keeps half of `DATABASE_POOL_MAX`, rounded up; each replica gets at least two connections.
- Row rules on the record's own fields are read with the record; a rule reading another table is read on the primary.
- Refused at start: a replica URL that is not `postgres://` or `postgresql://` (named by position, never printed), more than eight replicas, a pool setting that is not a whole number above zero, or replicas on SQLite.

## Constraints on health and failover

- At start, each replica is probed within 3 seconds; one that does not answer is named by position and left out until it does.
- Lag: a standby is current when it has replayed what it received and is streaming; otherwise it is left out once its last replay is older than the ceiling. A standby reporting neither is left out. A logical subscriber counts as current.
- Failures that are the replica's (connection lost or refused, shutdown, missing schema, not read-only, a recovery conflict, an idle timeout) send the read to the primary. Other errors (data errors, timeouts, permissions) answer the caller.
- A read slower than 3 seconds triggers a health check: if the replica answers, the read waits, up to `DATABASE_STATEMENT_TIMEOUT_MS`; if not, it is left out and waiting reads go to the primary.
- Replicas open read-only, on the `public` search path, with `standard_conforming_strings` on. A replica whose pooler or role cannot use those is left out, with a warning naming the setting.

## Prove it live

After saving a record, the same person's next page shows it at once, and the response carries a `Sovrium-Read-After` marker.
