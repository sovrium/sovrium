# Seeding an Import and Reading Its Report

> Seed what an import wrote, add a starter page per table, and read the report of what did not translate, as text, JSON or a stream of events.

Use when the person asks: "load the imported records", "give me a page for each imported table", "what didn't come across?", "run the import from a script".

## Operation

```bash
sovrium import ./contacts.csv --config app.yaml --write --apply --pages
sovrium seed --dir seed/import --mode upsert      # what --apply runs after writing
sovrium import ./contacts.csv --config app.yaml --json --report import-report.json
```

## Seeding

- Every table merges on `source_id`, so re-running changes no row and stores no file twice.
- A plain `sovrium seed` reads `seed/` and `seed/import/` as one set, and refuses a table seeded in both.
- A `.jsonl` file starts with `{"format":"sovrium.seed","version":1,"mergeOn":["source_id"]}`.
- `sovrium bundle` never packs `seed/import/`.

## A page per table

`--pages` adds a starter page at `/<table>` for each imported table: a heading, a records grid, and a sheet that opens a record. `--prefix crm_` makes it `/crm_contacts`. The page asks for sign-in, its sheet saves edits, and no table's read access widens. It joins your shell partial and frame when your table pages share them. To publish records, set `permissions: { read: all }` and write your own page.

- Refused: `--pages` in an app with no `auth` block. Add one, or import without `--pages`.
- Refused: `--pages` with an `--only` leaving out `tables`.
- A path or page name already taken keeps your page; the starter page is listed under "Simplified or left out".

## The report

- **Tables, Records, Automations, Forms and Starter pages**: what is created, losses, seed counts, variables to set.
- **Your records**, in an app with an `import.yaml`: which table took them, what was added to it, what was kept apart, and how to settle it.
- **Simplified or left out**: values kept simpler, and parts dropped as meaningless here.
- **TODO**: each step, expression, formula or rule that did not translate, quoted, with where it landed. Hand the list to your AI, or work through it yourself.

`--json` prints it as `sovrium.import-report` version 1, with `starterPages` as `{ table, path }`. `--report <file>` saves it.

## Constraints on `--ci`

- `--ci` is for a program following the import, as `sovrium deploy --ci` is: standard output carries one JSON event per line, and the report goes to standard error.
- `{ "event": "started", "input" }` comes first, then `{ "event": "table", "table", "records" }` for each table whose records land under `--apply`, then `{ "event": "done", "records" }` with the total.
- A run that stops prints one `{ "event": "error", "code", "message" }` instead, and exits non-zero.

## Prove it live

After `--apply`, the same import run again changes no row; with `--pages`, `/<table>` shows the imported records once signed in.
