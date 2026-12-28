# Connect Sovrium to PostgreSQL

> Point Sovrium at a PostgreSQL database instead of the SQLite default: a single `DATABASE_URL`, no config change, with automatic schema migration on boot.

Use when the person asks: "move my app to PostgreSQL", "use my managed database", "several people write at once and SQLite is not enough".

## Operation

No operation ships for this yet: set the variable below where the server runs.

## Set the variable

```bash
export DATABASE_URL="postgres://user:password@db.example.com:5432/mydb"
sovrium start app.yaml
```

Sovrium connects and applies your schema at boot, inside a transaction. The config stays the same.

## Constraints

- Sovrium runs on SQLite by default. PostgreSQL is for concurrent writers, replication or a managed database.
- Sovrium needs PostgreSQL 15 or later. On an older version it does not start: it names the version found, writes nothing and exits 1. Upgrade the database first.
- Every app on PostgreSQL needs the `vector` extension (pgvector 0.5.0 or later) available on the server, whatever the app declares. Without it the start stops with `extension "vector" is not available`. Sovrium enables it at the first start; when the role in `DATABASE_URL` may not create extensions, an administrator runs `CREATE EXTENSION vector;` in that database first.
- Unset `DATABASE_URL` to return to SQLite.
- For a deployed app, the URL lives on the platform, not in your shell: set it there.
- Every accepted scheme, and the refusals, are in **Database Infrastructure**.

## Prove it live

The startup summary names the engine. If it still says SQLite, `DATABASE_URL` never reached the process. From the database, list the tables:

```bash
psql "$DATABASE_URL" -c '\dt'
```

An empty result means the app connected to another database. For a deployed app, run this from the host's console.

## Next

- **Database Infrastructure**: how the dual-dialect engine picks SQLite or PostgreSQL.
- **Schema Migrations**: the boot-time migration that runs on connect.
- **Deploy Sovrium with Docker Compose and PostgreSQL**: run both as one stack.
