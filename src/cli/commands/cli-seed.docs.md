# Seeding Data

> Load relational sample data from files, with natural keys for the links, relative dates that stay current, and three replay modes.

`sovrium seed` fills a fresh app from files beside your config, so a new checkout opens on a working app. No server needs to run.

```text
Usage: sovrium seed [config] [options]
```

```bash
sovrium seed --dry-run                       # the plan, nothing written
sovrium seed --table contacts --mode replace # iterate on one file
```

It writes through the same path as the REST API. A `rich-text` value is cleaned as the records API cleans it. Seeding is silent: no table webhook, no record automation, no activity-log entry, in any mode.

## The seed directory

One file per table, named after the table:

```text
my-app/
  app.yaml
  config/tables/companies.yaml
  config/tables/contacts.yaml
  seed/companies.yaml
  seed/contacts.yaml
```

```text
# seed/companies.yaml
records:
  - key: northwind
    fields:
      name: Northwind Trading
      industry: Retail
```

```text
# seed/contacts.yaml
records:
  - key: priya
    fields:
      name: Priya Raman
      email: priya@northwind.example
      company: '@companies.northwind'
      last_contacted: '{{today-3d}}'
```

A large table can be `seed/<table>.jsonl`: a header `{"format":"sovrium.seed","version":1}` (optionally with `mergeOn`), then one record per line. The `seed/import/` folder `sovrium import` writes is read with `seed/` as one set (see [Migrating From Another Tool](/en/docs/cli-import)).

Tables are written parents-first, ordered from your relationship fields; a genuine cycle is refused by name. A many-to-many link never closes a cycle: its junction rows are written once both tables are. A link to the same table is written once the row it names exists, so a row may name one defined later:

```text
# seed/employees.yaml
records:
  - key: ahmed
    fields:
      name: Ahmed Benali
      manager: '@employees.ines'   # defined below
  - key: ines
    fields:
      name: Inès Moreau
```

## Linking records with `key`

`key` names a record inside your seed files only; it never reaches the database. Reference it as `@<table>.<key>`; a many-to-many field takes a list. For one-to-many, seed the children pointing at the parent.

## Dates that stay current

Write dates relative to the run: `{{today}}`, `{{today+21d}}`, `{{today-3d}}`, or with a UTC time, `{{today+6d 14:00}}`. Every replay recomputes them, so a demo stays current. `--today <YYYY-MM-DD>` (or `SOVRIUM_SEED_TODAY`) pins the day; the flag wins.

To seed text holding `{{…}}`, start it with a backslash: `'\{{item.name}}'` is stored as `{{item.name}}`. An empty date, datetime or time seeds as no value.

## Modes

- **`if-empty`** (default): seeds a table only when it has no rows. Soft-deleted rows count as present.
- **`upsert`**: updates rows matching a natural key and creates the rest. Unchanged rows stay unchanged. Many-to-many links become exactly those the file lists; unlisted links are removed, never the linked rows.
- **`replace`**: deletes the table's rows, with their AI-field statuses and translation memory, then inserts.

`upsert` matches on the file's `mergeOn: [email]`, else on the table's single unique field. A translatable field can be the mergeOn key: it matches the row whose value in each language equals the file's. `key` links files; `mergeOn` names real columns.

## Keeping a row's original creation date

```yaml
mergeOn: [code]
records:
  - key: printemps
    fields:
      code: recj8m0SAI0CM8Ha0
      created_at: '2023-03-14T12:00:00Z'
```

`created_at` and `autonumber` values are written on insert only; later rows number after the highest. `created_by: '@user:<email>'` names the row's author on insert, whatever `--as` says. Without `created_at`, a row is created now, or at the `SOVRIUM_DEV_CLOCK` instant.

## Accounts and who wrote the rows

Rows are written by `system`. `--as <email>` writes the run as that account, which must exist or be listed in `seed/users.yaml`. `seed/users.yaml` creates sign-in accounts first, as `sovrium admin create` does, in every run:

```text
# seed/users.yaml
users:
  - email: ines@northwind.example
    name: Inès Moreau
    role: admin
  - email: ahmed@northwind.example
    name: Ahmed Benali
    role: member
```

Each takes `email`, `name`, `role` and `password`, else `SOVRIUM_SEED_PASSWORD`. Existing accounts are left unchanged. `unclaimed: true` creates an account with no credential, claimed later by password reset or invitation. A `user` field takes `'@user:<email>'`. `grants` give access to `auth.scopeTables` records: see [Seeding grants](/en/docs/auth-assignments#seeding-grants).

`invited: true` seeds a pending invitation instead, with `invitedBy` naming an existing, signed-up sender. No email is sent; the run prints the link once, starting with `BASE_URL` when set:

```text
accounts: created 1, invited 1, 0 already present
invitation: chloe@northwind.example → /join?token=…
```

The token is never stored in a file. A replay keeps the invitation; renew a lapsed one with **Resend** in the console.

## Options

- **`--dir <path>`**: the seed directory, by default `seed/` beside the config (or an unpacked bundle's own `seed/`). An explicit path is relative to the working directory.
- **`--mode <mode>`**: `if-empty`, `upsert` or `replace`.
- **`--table <name>`**: seed only this table, repeatable. Seed files outside it are read only for the keys a reference may name, so a malformed value there refuses nothing. A reference into such a table is looked up in the database on that file's `mergeOn`, else on the table's unique fields.
- **`--dry-run`**: writes nothing. `upsert` reports `would write N records (mode: upsert)`; `if-empty` reports `would skip (N rows already present)` for a filled table.
- **`--as <email>`**, **`--today <date>`**: as above.
- **`--baseline`**: seeds nothing; records the sign-in methods, OAuth clients, connected accounts and profile of the accounts an `app/seed` reset keeps, for the next reset to restore. Run it after adding a passkey or second factor. See [App actions](/en/docs/automation-app-actions).
- **`--report <file>`**: also writes the result as JSON, or `{ "error": "…" }`. Invitation links are then withheld; send them with **Resend**.
- **`--request <file>`**: reads mode, tables, day and dry run from JSON (`{ "mode": "if-empty", "tables": ["contacts"], "today": "2026-10-12", "dryRun": true }`), for hosting machines.
- **`--app <slug>`** or **`--remote`**: seed a hosted app instead: see [Seeding a hosted app](/en/docs/deploy#seeding-a-hosted-app).

## Attachments

Put files in `seed/assets/` and reference them as `'@asset:northwind-logo.avif'`. A `multiple-attachments` field takes a list. One folder level is allowed (`'@asset:wall/photo.png'`). Files go into the field's bucket. An unchanged file keeps its stored key on `upsert`.

## When a record is rejected

The message names the file, record, field, value and reason:

```text
companies.yaml (key "northwind"): field "size" — 201 is not one of the declared
options ('1-10', '11-50', '51-200', '201-1000', '1000+') — the submitted value is a
number; quote it in YAML to keep it a string [CHECK constraint failed: check_size_enum]
```

**Quote select values starting with a digit.** YAML reads `201-1000` as `201`, `1000+` as `1000`, `07` as `7`, `1e3` as `1000`, `2.0` as `2`.

:::details Other refusals and limits

Nothing is written when the run refuses before starting:

- **A table seeded in both `seed/` and `seed/import/`**, naming both files. `--dir` reads one folder only.
- **`upsert` with no single unique field and no `mergeOn`**, or a record leaving the merge column empty (named, `--dry-run` included).
- **An unknown `--as` or `'@user:'` email**, an `invitedBy` still waiting on its own invitation, an account with no password available, or a role the app does not define.
- **A malformed `{{today…}}` token** or a `--today` that is not a real date.
- **`--baseline` without `seed/users.yaml`.**
- **An `@asset:` path with `..`, an absolute path, or two folder levels.**

During a run, outside `upsert`, a refused record leaves its table empty, names the file and key, and keeps the tables already written. An author field holding anything but `'@user:<email>'` is skipped with a warning. `upsert` ignores a file's `created_at` and `created_by` on matched rows.

:::

## What seeding does not do

It does not run your automations. If your demo depends on what an automation writes, seed that too. The same folder can feed a design canvas, `sovrium design-system app.yaml --format bundle --pages --seed seed`, with passwords and write-only values drawn as `••••••••`. An app can reseed itself with the `app/seed` action in [App Actions](/en/docs/automation-app-actions).
