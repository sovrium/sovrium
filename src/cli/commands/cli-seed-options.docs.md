# Seed Options and Refusals

> Every flag of `sovrium seed`, and the refusals a seed run reports with the file, record and field to fix.

Use when the person asks: "seed only the contacts", "why did the seed refuse my file?", "seed my hosted app".

## Operation

No operation ships for this: the person's AI runs, in the project folder:

```console
$ sovrium seed --dir fixtures --mode upsert --table contacts --dry-run
$ sovrium seed --report seed-result.json
```

## Flags

- `--dir <path>`: the seed directory, by default `seed/` beside the config (or an unpacked bundle's own `seed/`).
- `--mode <mode>`: `if-empty`, `upsert` or `replace` (see **Seeding Data**).
- `--table <name>`: seed only this table, repeatable. Seed files outside it are read only for the keys a reference may name, so a malformed value there refuses nothing. A reference into such a table is looked up by that file's `mergeOn`, else by the table's unique fields.
- `--dry-run`: writes nothing. `upsert` reports `would write N records (mode: upsert)`; `if-empty` reports `would skip (N rows already present)`.
- `--as <email>`, `--today <date>`: the author of the run, the pinned day.
- `--organization <id>`: the customer organisation to write in, required in an app declaring `auth.organizations`, shared tables excepted. Comments and files follow their row. `replace` deletes its rows only, with their comments and the files of those comments; no shared table.
- `--baseline`: seeds nothing; records the sign-in methods, OAuth clients, connected accounts and profile of the accounts an `app/seed` reset keeps, for the next one. See [App actions](/en/docs/automation-app-actions).
- `--report <file>`: also writes the result as JSON, or `{ "error": "…" }`. Invitation links are then withheld; send them with **Resend**.
- `--remove`: seeds nothing; takes the sample records out after one question, or with `--yes`. It goes with `--dry-run`, `--report` and `--organization` only: see **Removing the Sample Data**.
- `--request <file>`: reads mode, tables, day and dry run as JSON (`{ "mode": "if-empty", "tables": ["contacts"], "today": "2026-10-12", "dryRun": true }`), for hosting machines.
- `--app <slug>` or `--remote`: seed a hosted app instead: see [Seeding a hosted app](/en/docs/deploy#seeding-a-hosted-app).

## Constraints

- A rejected record names the file, record, field, value and reason:

```text
companies.yaml (key "northwind"): field "size" — 201 is not one of the declared
options ('1-10', '11-50', '51-200', '201-1000', '1000+') — the submitted value is a
number; quote it in YAML to keep it a string [CHECK constraint failed: check_size_enum]
```

- Quote select values starting with a digit: YAML reads `201-1000` as `201`, `1000+` as `1000`, `07` as `7`, `1e3` as `1000`, `2.0` as `2`. Quote a date: unquoted, `20260924` is a number, which names no day.
- During a run, outside `upsert`, a refused record leaves its table empty, names the file and key, and keeps the tables already written.
- An author field holding anything but `'@user:<email>'` is skipped with a warning. `upsert` ignores a file's `created_at` and `created_by` on matched rows.

## Constraints on a run that refuses before starting

Nothing is written when:

- a table is seeded in both `seed/` and `seed/import/`, naming both files (`--dir` reads one folder only);
- `upsert` has no single unique field and no `mergeOn`, or a record leaves the merge column empty (named, `--dry-run` included);
- an `--as` or `'@user:'` email is unknown, an `invitedBy` still waits on its own invitation, an account has no password available, or a role is not defined by the app;
- a `{{today…}}` token is malformed or a `--today` is not a real date;
- a comment thread names a record no seed file lists, or an author or date nobody can resolve, named by its file, thread and reference;
- `--baseline` runs without `seed/users.yaml`;
- an `@asset:` path holds `..`, is absolute, or has two folder levels;
- `replace` with `--organization` would delete a record that a record of another organisation links to, naming the table and how many (a many-to-many link is not seen: it goes with the record);
- a value the records API would refuse, named by its field: an `email` or `url` that is not one, a fraction in an `integer`, `rating` or `progress` field, a `duration` that is neither whole seconds nor clock text (`1:30`), or a `date` naming no day.

## Prove it live

`sovrium seed --dry-run` exits 0 and names each table's plan; a refusal names the file and key to fix.
