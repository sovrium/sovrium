# Flags: Import, Docs and Changelog

> The flags of `sovrium import`, `sovrium import fetch`, `sovrium render`, `sovrium docs` and `sovrium changelog`.

Use when the person asks: "import only the tables", "my table names clash with the import", "show me only the tables section of the manual", "what changed since my version?".

## Operation

No operation ships for this: the person's AI runs, in the project folder:

```console
$ sovrium import export.csv --only tables,data --prefix crm_ --apply
$ sovrium changelog --since 0.48.0
```

## `import` and `import fetch`

- `--from <format>`: the tool to read the source as, such as `csv`, `xlsx`, `airtable` or `n8n`.
- `--write`: write a migration into the config and `seed/import/` instead of printing it.
- `--apply`: implies `--write`, then seeds `seed/import/` in `upsert` mode.
- `--organization <id>`: the customer organisation the records and files belong to, in an app declaring `auth.organizations`. Required with `--apply`, and in a preview or with `--write` when names must be looked up among its records.
- `--prefix <p>`: import tables and automations under prefixed names instead of refusing a name clash. One value, spelled for each target.
- `--only <parts>` (`import`, `import fetch`): comma-separated `tables`, `data`, `automations`, `forms`, `pages`.
- `--dry-run` reports the plan and writes nothing; `--json` reports the verdict as one JSON document; `--report <file>` saves the JSON report; `--config <file>` names the app config.
- `--out <dir>` (`import fetch`, `render`): where to write. `import fetch`: the snapshot folder, by default `.sovrium-imports/<tool>-<timestamp>/`, never inside the data directory or `public/`.
- `--token-env <VAR>` (`import fetch`): the environment variable holding the token. There is no flag that takes the token itself.
- `--skip-attachments` (`import fetch`): download no attachment; each one is counted as skipped.

## `docs` and `changelog`

- `--full` (`docs`): print the whole manual rather than an index.
- `--section <slug>` (`docs`): restrict to one section. Repeatable.
- `--list-sections` (`docs`): print the registered section slugs and exit.
- `--lang <code>` (`docs`): manual locale. `en` only; anything else is refused by name.
- `--format <name>`: `md` (default) or `json`; `docs` also takes `llms`. An unknown one is refused by name.
- `--list` (`changelog`): list every release the binary carries, newest first.
- `--since <version>` (`changelog`): every release after that version, its breaking changes gathered first.
- `--output <path>` (`docs`, `changelog`): the file to write.

## Prove it live

`sovrium docs --list-sections` prints the section slugs; `sovrium changelog --list` prints the releases, newest first.
