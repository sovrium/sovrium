# Seeding Data

> Load relational sample data from files, with natural keys for the links, relative dates that stay current, and three replay modes.

Use when the person asks: "fill my app with sample data", "add demo clients and their contacts", "make the demo dates stay current", "reload the sample data from scratch", "remove the sample data".

## Operation

No operation ships for this: the person's AI writes one file per table under `seed/`, then runs, with no server needed:

```console
$ sovrium seed --dry-run                       # the plan, nothing written
$ sovrium seed --table contacts --mode replace # iterate on one file
```

`Usage: sovrium seed [config] [options]`. It writes as the REST API does, each value under the same rules. A `rich-text` value is stored without its scripts and event handlers. Seeding is silent: no table webhook, no record automation, no activity-log entry, in any mode. `--table <name>` seeds one table; other files are read only for the keys a reference may name. Every flag: **Seed Options and Refusals**; accounts, comments and files: **Seeding Accounts, Comments and Files**.

## Config

One file per table, named after the table: `seed/companies.yaml`, `seed/contacts.yaml`. `key` names a record inside the seed files only and never reaches the database; reference it as `@<table>.<key>`:

```yaml
# seed/contacts.yaml
records:
  - key: priya
    fields:
      name: Priya Raman
      email: priya@northwind.example
      company: '@companies.northwind' # key: northwind in seed/companies.yaml
      manager: '@contacts.ines' # a same-table link may name a row defined later
      last_contacted: '{{today-3d}}'
```

## Links and order

- A many-to-many field takes a list of references. For one-to-many, seed the children pointing at the parent.
- Tables are written parents-first, ordered from your relationship fields; a genuine cycle is refused by name.
- A many-to-many link never closes a cycle: its junction rows are written once both tables are.
- A link to the same table is written once the row it names exists, so a row may name one defined later.
- A large table can be `seed/<table>.jsonl`: a header `{"format":"sovrium.seed","version":1}` (optionally with `mergeOn` and `sample`), then one record per line.
- The `seed/import/` folder `sovrium import` writes is read with `seed/` as one set (see [Migrating From Another Tool](/en/docs/cli-import)).

## Dates that stay current

- Write dates relative to the run: `{{today}}`, `{{today+21d}}`, `{{today-3d}}`, or with a UTC time, `{{today+6d 14:00}}`. Every replay recomputes them, so a demo stays current.
- `--today <YYYY-MM-DD>` (or `SOVRIUM_SEED_TODAY`) pins the day; the flag wins.
- To seed text holding `{{…}}`, start it with a backslash: `'\{{item.name}}'` is stored as `{{item.name}}`.
- An empty date, datetime or time seeds as no value.

## Modes

- `if-empty` (default): seeds a table only when it has no rows. Soft-deleted rows count as present.
- `upsert`: updates rows matching a natural key and creates the rest. Unchanged rows stay unchanged. Many-to-many links become exactly those the file lists; unlisted links are removed, never the linked rows.
- `replace`: deletes the table's rows, with their AI-field statuses and translation memory, then inserts.
- `upsert` matches on the file's `mergeOn: [email]`, else on the table's single unique field. A translatable field can be the mergeOn key: it matches the row whose value in each language equals the file's. `key` links files; `mergeOn` names real columns.

## Constraints

- `sample: false` at the top of a file (tax rates, opening hours) keeps its records when `sovrium seed --remove` takes the samples out: see **Removing the Sample Data**. Default: `true`.
- It does not run your automations: if the demo depends on what an automation writes, seed that too.
- The same folder can feed a design canvas, `sovrium design-system app.yaml --format bundle --pages --seed seed`, with passwords and write-only values drawn as `••••••••`.
- An app can reseed itself with the `app/seed` action in [App Actions](/en/docs/automation-app-actions).

## Prove it live

`sovrium seed --dry-run` reports what each table would get; after `sovrium seed`, the app lists Priya Raman under Northwind Trading.
