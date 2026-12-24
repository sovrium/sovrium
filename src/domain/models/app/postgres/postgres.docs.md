# PostgreSQL Objects

> The `postgres` block declares what only PostgreSQL has: extensions, enum and domain types, column types, database functions, triggers and the secrets they read.

Use when the person asks: "we run on PostgreSQL, can I use its features?", "add a Postgres-only type to my app", "make the app work on SQLite again".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - { id: 1, name: members, fields: [{ id: 1, name: username, type: single-line-text }] }
postgres:
  extensions: [{ name: citext }]
  columns:
    members.username: citext # a field tables already declares
```

The block names the tables and fields `tables` already declares, so removing it lets the app run on SQLite again. Each part has its own page: **PostgreSQL Extensions**, **PostgreSQL Types and Column Types**, **Database Functions & Triggers**, **Database Triggers**, **Database Function Secrets**.

## Constraints

- Any `postgres` block, even an empty one, needs PostgreSQL. `sovrium validate` reads `DATABASE_URL` to learn the engine, without connecting.
- A start stops before migrating anything: `This app declares a postgres block, which needs a PostgreSQL database: set DATABASE_URL to one, or remove the block.`
- Everything is applied in the migration's one transaction, so any failure rolls every change back.
- The operator picks the table access method, not the app: `DATABASE_TABLE_ACCESS_METHOD` on the server places every new table in it, such as `orioledb`. A table created before keeps its method.

## Prove it live

With `DATABASE_URL` set to PostgreSQL, `sovrium start` migrates, and a records filter `equals` `ANA` on `username` also finds `ana`, as `citext` ignores case. On SQLite the start stops with the message above.

<!-- sovrium:options PostgresSchema -->
