# Migrating a Database

> Bring a database's schema forward without booting the app, with `--dry-run` to preview and `--check` as a pre-flight.

Use when the person asks: "update the database before I start the new version", "the deploy won't boot, fix the database", "run the migrations", "encrypt the tokens already stored".

## Operation

No operation ships for this: the person's AI runs, in the project folder:

```console
$ sovrium migrate app.yaml && sovrium start app.yaml
  Dialect: sqlite
  Migrations: /srv/app/drizzle/sqlite

  ✓ Applied 14 pending migrations. The journal is at 14 of 14.
  ✓ Config tables reconciled: notes.
```

`Usage: sovrium migrate [config] [options]`. It brings the schema forward and exits, with no server and no port: run it as a release phase, or to reach a database whose deploy will not boot. It needs only `DATABASE_URL` for PostgreSQL, or nothing for the embedded SQLite. The config is found as `start` finds it.

## Three modes

- `sovrium migrate [config]`: bring this database forward. Exit `0` applied, `1` failed.
- `sovrium migrate --dry-run`: what _would_ change? Exit `0` unless the plan would be refused.
- `sovrium migrate --check`: is this database safe to upgrade? Exit `0` safe, `1` unsafe.

`--dry-run` and `--check` write nothing and cannot be combined. Both are in **Previewing a Migration**; dropping and renaming tables are in **Dropping and Renaming Tables**.

## What it migrates

1. The shipped migrations for authentication, system and internal tables, tracked by the journal in your database. They always run first.
2. The config tables: your own tables, views and indexes, tracked by a checksum of their definitions. Lookup, rollup and count views are also rebuilt when the engine would now write them differently.

From the compiled binary, the second line reads `Migrations: embedded in this binary`. On a current database it applies nothing and exits 0, so every deploy can call it.

## Constraints

- PostgreSQL without the `TEMP` privilege cannot compare views, so every start runs the full migration and logs a warning.
- On SQLite, a table whose stored CHECK rules (select options, length or range limits) differ from its definition is rebuilt with its rows.
- A field added with the current moment as its default (`$now`, `$today`) gives the rows already there the moment of the edit. On SQLite, the table is rebuilt with its rows for it.
- After an upgrade that computes formulas differently, each stored formula is recomputed once. No automation runs and modification times stay.
- It does not roll back: migrations only go forward; restore a backup to recover.
- It writes no data, except what `--encrypt-fields` and `--decrypt-fields` rewrite, and skips boot's other work.
- It does not replace the boot: `sovrium start` still migrates on its own.

## Encrypting write-only fields

Values stored before a write-only `long-text` field declared `encrypted` stay plain text (**Encrypted Text**). Declare `encrypted: migrating`, migrate, then run `sovrium migrate app.yaml --encrypt-fields`.

- It encrypts every non-empty plain value in batches and prints counts per field, never values. A second run rewrites nothing. When it reports nothing left, set `encrypted: true`, which refuses plain values.
- To stop encrypting, remove `encrypted`, then run `sovrium migrate app.yaml --decrypt-fields`.
- A value that looks encrypted but cannot be read, written under another key or altered, stops the run, naming the table, field and record. Check `SOVRIUM_ENCRYPTION_KEY`, then run again.
- No key in reach, neither `SOVRIUM_ENCRYPTION_KEY` nor a key file: run it with the server's key.
- Neither pass combines with `--dry-run` or `--check`, which migrate no schema; starting the app never runs either pass.

## Prove it live

Run `sovrium migrate app.yaml` a second time: it applies nothing and exits 0.
