# Migrating From Another Tool

> Move tables, records, automations and forms out of Airtable, Notion, a spreadsheet, n8n, Make, Typeform and a dozen other tools, with one read-only fetch and one offline conversion you can preview and repeat.

`sovrium import` turns an app built in another tool into Sovrium config and seed files. Fetch a snapshot, preview the conversion, read the report, write and seed, then switch automations on one at a time.

```bash
export AIRTABLE_TOKEN=pat…
sovrium import fetch airtable:appX9kQ2vLmN7 --out .sovrium-imports/crm
sovrium import .sovrium-imports/crm --config app.yaml                  # preview
sovrium import .sovrium-imports/crm --config app.yaml --write --apply  # write, then seed
```

```text
Usage: sovrium import fetch <source-uri> [--out <dir>] [--token-env <VAR>] [--only <parts>] [--skip-attachments]
       sovrium import <snapshot | file> [--config <file>] [--from <tool>] [--only <parts>]
                      [--dry-run | --write] [--apply] [--pages] [--prefix <p>] [--json] [--report <file>]
```

## Which page for which tool

| Tool                                                                | What it brings                                     | Page                                                                                                     |
| ------------------------------------------------------------------- | -------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| CSV, XLSX, Google Sheets, Zapier Tables                             | tables and records                                 | [Migrating Tables and Records](/en/docs/cli-import-tables)                                               |
| Airtable, Notion                                                    | tables, records, links                             | [Migrating From Airtable and Notion](/en/docs/cli-import-airtable-notion)                                |
| Baserow, Retool Database, Webflow CMS, Zite                         | tables, records, links                             | [Migrating From Baserow, Retool Database, Supabase, Webflow CMS and Zite](/en/docs/cli-import-databases) |
| Supabase                                                            | tables, records, access rules, users, file buckets | [Migrating From Baserow, Retool Database, Supabase, Webflow CMS and Zite](/en/docs/cli-import-databases) |
| n8n, Make, Zapier, Retool Workflows, Baserow, Webflow form webhooks | automations                                        | [Migrating Automations](/en/docs/cli-import-automations)                                                 |
| Typeform, Tally, Fillout, Webflow forms                             | forms and their responses                          | [Migrating Forms](/en/docs/cli-import-forms)                                                             |
| Jotform, Google Forms, Microsoft Forms                              | forms and their responses                          | [Migrating Forms From Jotform, Google Forms and Microsoft Forms](/en/docs/cli-import-forms-more)         |

For a new project, `sovrium init <dir> --from <source-uri>` fetches and converts into the matching template in one command; see **Project Commands**.

## Stage one: fetch a snapshot

`fetch` reads the tool's API and writes a snapshot folder. It is the only step that uses the network.

| Source URI                      | Reads                              | Token from                                                                      |
| ------------------------------- | ---------------------------------- | ------------------------------------------------------------------------------- |
| `airtable:<baseId>`             | an Airtable base                   | `AIRTABLE_TOKEN`                                                                |
| `notion:<databaseId>`           | a Notion database                  | `NOTION_TOKEN`                                                                  |
| `sheets:<spreadsheetId>`        | a Google spreadsheet               | `GOOGLE_TOKEN`                                                                  |
| `baserow:<instance URL>#<dbId>` | a Baserow database                 | `BASEROW_TOKEN`                                                                 |
| `retool-db:$env.RETOOL_DB_URL`  | a Retool Database                  | `RETOOL_DB_URL` (its URL)                                                       |
| `supabase:$env.SUPABASE_DB_URL` | a Supabase project                 | `SUPABASE_DB_URL` (its URL); files: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` |
| `webflow:<siteId>`              | Webflow CMS, forms, form webhooks  | `WEBFLOW_TOKEN`                                                                 |
| `zite:<databaseId>`             | a Zite database                    | `ZITE_TOKEN`                                                                    |
| `n8n:<instance URL>`            | the workflows of an n8n instance   | `N8N_API_KEY`                                                                   |
| `make:<zone>/<teamId>`          | the scenarios of a Make team       | `MAKE_TOKEN`                                                                    |
| `typeform:[<host>/]<formId>`    | a Typeform form and its responses  | `TYPEFORM_TOKEN`                                                                |
| `tally:<formId>`                | a Tally form and its submissions   | `TALLY_TOKEN`                                                                   |
| `fillout:[eu/]<formId>`         | a Fillout form and its submissions | `FILLOUT_TOKEN`                                                                 |
| `jotform:[eu/\|hipaa/]<formId>` | a Jotform form and its submissions | `JOTFORM_API_KEY`                                                               |
| `gforms:<formId>`               | a Google form and its responses    | `GOOGLE_TOKEN`                                                                  |

- **The token comes from the environment only.** `--token-env <VAR>` names another variable. It is never written or printed anywhere.
- **The fetch only reads**: `GET`, plus the read-only `POST` queries Notion and Zite use.
- **The snapshot** goes to `.sovrium-imports/<tool>-<timestamp>/`, added to `.gitignore`, or `--out`. It holds `snapshot.json` (tool, API version, date, a SHA-256 per file), `raw/` (the API's answers) and `assets/` (attachments, downloaded now because their links expire).
- **A large source resumes.** Run the same command into the same folder after a stop. Requests time out and retry, and a `429` is waited out.
- `--skip-attachments` downloads no file; `--only tables` reads the schema only.

:::details When `fetch` refuses or skips

- **An unknown source URI**, with the list of schemes. An export file, with the conversion command to run instead.
- **A `--token` flag.** Refused without repeating the value.
- **`--out` inside the data directory** (`.sovrium/`, except under `.sovrium/import/`) or the static folder (`public/` or `SOVRIUM_PUBLIC_DIR`).
- **A folder already holding a finished snapshot** keeps it. Fetch into a new folder for a fresh one.
- **An attachment on a private, loopback or link-local address**, directly or after one of its five redirects, is skipped unless `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1`. The token is sent only to the source's own address.
- **A conversion of an unfinished snapshot**, or one whose files no longer match `snapshot.json`.

:::

## Stage two: convert, offline

```bash
sovrium import ./contacts.csv --config app.yaml                  # preview
sovrium import ./contacts.csv --config app.yaml --write          # write
sovrium import ./contacts.csv --config app.yaml --write --apply  # write, then seed
```

It reads a snapshot or an export file: a CSV or XLSX, a Zapier Tables or Webflow collection CSV, an n8n export, a Make blueprint, a Zapier Zap export (`Zapfile.json`, its ZIP, or a folder), a Retool workflow's JSON, a Baserow workspace ZIP, a Typeform, Tally, Fillout or Google Forms definition, or a Microsoft Forms workbook.

No AI is used, so the same input always gives the same bytes.

- **A dry run is the default.** `--write` writes.
- **The tool is detected** from the input; `--from <tool>` settles it.
- **Nothing is overwritten.** `--prefix crm_` imports under new names (the table `crm_contacts`, the automation `crm-weekly-digest`). Re-running an identical import changes nothing.
- **The migrated config is validated** before anything is written.
- **A TypeScript config is never edited.** `--write` writes one sidecar per entry (`tables/<name>.table.json`…) and prints the imports to add.
- `--only tables,data,automations,forms` (plus `auth` and `buckets` for Supabase) restricts the conversion. `--only data` leaves the config untouched.

:::details When a conversion refuses

- **`--write` or `--apply` with `--dry-run`.**
- **An input matching no tool, or two.** Pass `--from`.
- **A name your config already holds**, unless the entry is identical. Use `--prefix`.
- **A config that would not validate**, with `sovrium validate`'s finding.

:::

## What lands where

- **Tables** become `tables[]` entries with a unique `source_id` field holding the source id.
- **Records** go to `seed/import/<table>.yaml`, or `.jsonl` above 5,000 records, added to `.gitignore`. Links are written `@<table>.<id>`.
- **Attachments** go to `seed/import/assets/<sha256>/<filename>`, written `@asset:<sha256>/<filename>`.
- **Collaborators** become `user` fields (`@user:<email>`) and `unclaimed` accounts in `seed/import/users.yaml`, claimed later by password reset or invitation. Declare `auth` first: without it, collaborators stay email addresses.
- **Creation dates and autonumbers** keep the source's values.
- **Automations** become `automations[]` entries, **every one disabled** until you review it.
- **Forms** become `forms[]` entries writing to `<form>_responses`.

:::details Renames and step details the report names

- **A column named `source_id`** becomes `source_source_id`. A column named `id`, `created_at`, `updated_at`, `deleted_at`, `created_by`, `updated_by` or `deleted_by` becomes `source_<name>`, unless it is the matching authorship field of an app with accounts.
- **An n8n Edit Fields (Set) node, or a Make Set variable module**, becomes a `data` `set` step; later steps read `{{<step>.result.<name>}}`. Typed n8n values stay typed, names a template cannot read become snake case, and a dotted name nests. "Include other input fields" has no equivalent.

:::

### A page per table

`--pages` adds a starter page at `/<table>` for each imported table: a heading, a records grid, and a sheet that opens a record. `--prefix crm_` makes it `/crm_contacts`. The page asks for sign-in, its sheet saves edits, and no table's read access widens.

It joins your shell partial and frame when your table pages share them. To publish records, set `permissions: { read: all }` and write your own page.

:::details When `--pages` refuses or skips

- **An app with no `auth` block.** Add one, or import without `--pages`.
- **An `--only` leaving out `tables`.**
- **A path or page name already taken** keeps your page; the starter page is listed under "Simplified or left out".

:::

## Addresses that are credentials

A URL that is a credential never reaches the config: one holding a user name or password, a query with `token`, `key`, `secret`, `sig`, `signature`, `api_key`, `apikey` or `access_token`, or a Zapier, Make, Slack or n8n inbound webhook. The step reads it from `$env.<NAME>`, declared in `env[]`. Set the variable before you switch the automation on.

Credential headers (`Authorization`, `Cookie`, `X-API-Key`, `X-Auth-Token` and the like), passwords, keys and tokens in unmapped steps or kept code read `[credential removed]`. The report counts them, never shows them.

## Seeding what was imported

`--apply` seeds right after writing, as this does:

```bash
sovrium seed --dir seed/import --mode upsert
```

Every table merges on `source_id`, so re-running changes no row and stores no file twice. A plain `sovrium seed` reads `seed/` and `seed/import/` as one set. A `.jsonl` file starts with `{"format":"sovrium.seed","version":1,"mergeOn":["source_id"]}`. `sovrium bundle` never packs `seed/import/`.

## The report

Every run prints a report:

- **Tables, Records, Automations, Forms and Starter pages**: what is created, losses, seed counts, variables to set.
- **Simplified or left out**: values kept simpler, and parts dropped as meaningless here.
- **TODO**: each step, expression, formula or rule that did not translate, quoted, with where it landed.

`--json` prints it as `sovrium.import-report` version 1, with `starterPages` as `{ table, path }`. `--report <file>` saves it. Hand the TODO list to your AI, or work through it yourself.

## What never imports

No API or export reaches Airtable automations, Interfaces and scripts, Notion automations, Webflow Logic, or any tool's passwords; the report names each. Notion and Webflow site export ZIPs, and Retool classic ToolScript ZIPs (`--from retool-classic`), become pages: see [Migrating Pages](/en/docs/cli-import-pages). A Retool JSON app export, a pre-ToolScript export and `--from airtable-interfaces` are refused.

`import` runs only from the command line, never over HTTP, in `/_admin` or in the desktop app.
