# Connect Sovrium to PostgreSQL

> Point Sovrium at a PostgreSQL database instead of the SQLite default: a single `DATABASE_URL`, no config change, with automatic schema migration on boot.

Sovrium runs on SQLite by default. For concurrent writers, replication or a managed database, set one variable; the config stays the same.

```bash
export DATABASE_URL="postgres://user:password@db.example.com:5432/mydb"
sovrium start app.yaml
```

Sovrium connects and applies your schema at boot, inside a transaction. Unset the variable to return to SQLite.

## Verify

The startup summary names the engine. If it still says SQLite, `DATABASE_URL` never reached the process. To check from the database, list the tables:

```bash
psql "$DATABASE_URL" -c '\dt'
```

An empty result means the app connected to another database. For a deployed app, the URL lives on the platform, so run this from the host's console.

## Next

- **Database Infrastructure**: how the dual-dialect engine picks SQLite or PostgreSQL.
- **Schema Migrations**: the boot-time migration that runs on connect.
- **Deploy with Docker Compose and PostgreSQL**: run both as one stack.
