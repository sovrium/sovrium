# Migrate from Notion to Sovrium

> Move a Notion database to a self-hosted Sovrium app with `sovrium import`: fetch it read-only, preview the conversion, read the report, then write and seed its tables, relations, people and files.

`sovrium import` reads a Notion database once, read-only, and turns each of its data sources into a Sovrium table, with its rows as seed records.

## Before you start

You need an app to import into. Add accounts, so the people your database names can become accounts:

```yaml
name: projects
version: 1.0.0
auth:
  strategies:
    - type: emailAndPassword
```

1. In Notion, create an internal connection (or a personal access token) and copy its secret.
2. Open the database, choose **Connections** in its menu and add yours. A connection sees only what is shared with it.
3. To bring people across with their email, let the connection read user information including email addresses.
4. Copy the database id: the 32 characters before `?v=` in its link.

## 1. Fetch a snapshot

```bash
export NOTION_TOKEN=ntn_…
sovrium import fetch notion:7d1e2f3a4b5c4d6e8f90a1b2c3d4e5f6 --out .sovrium-imports/projects
```

The fetch reads every row (past Notion's 10,000-row limit), follows relations, and downloads hosted files before their links expire. A fetch that stops halfway resumes when you run it again.

## 2. Preview the migration

```bash
sovrium import .sovrium-imports/projects --config app.yaml
```

The dry run prints the report and writes nothing.

## 3. Read the report

```text
Tables (2):
  + projects (24 fields, from Projects)
  + clients (4 fields, from Clients)
    simplified projects.notes: rich_text -> long-text — Notion annotations (bold, colour, mentions) are dropped; the plain text is kept
    simplified projects.task_id: unique_id -> autonumber — The id's text prefix is dropped; the number is kept
    as text projects.office: place -> long-text — No Sovrium field type matches notion's "place"; its values are kept as text.
    never importable: Notion database views — Notion's API serves no view: tables, boards, calendars and their filters are not readable.

Records (2 seed files):
  seed/import/projects.yaml: 3 records, keyed by source id
  seed/import/clients.yaml: 27 records, keyed by source id
  seed/import/users.yaml: 1 account, no password, no invitation

Automations (0, every one disabled):
  never importable: Notion automations — Notion exposes database automations through no API, MCP server or export, so they cannot be imported.
```

Relations become relationship fields, and select and status keep their options and colours. People become accounts with no password and no invitation. A formula written with `prop("Name")` is translated when every function has a counterpart; otherwise it keeps its last values and lands in the **TODO** list. The full mapping is in [Migrating From Airtable and Notion](/en/docs/cli-import-airtable-notion).

## 4. Write and seed

```bash
sovrium import .sovrium-imports/projects --config app.yaml --write --apply
sovrium start app.yaml
```

`--write` adds the tables to `app.yaml` and the rows to the gitignored `seed/import/`. `--apply` seeds them. A person the database names claims their account with a password reset, or an invitation you send.

## 5. Rebuild what Notion keeps to itself

- **Automations**: Notion exposes them through no API. Recreate each on the imported table, and switch them on one at a time, checking runs under `/_admin/runs`.
- **Views**: rebuild the boards, calendars and filtered tables as pages.
- **Page content**, the blocks inside a row, is not in the API. Export the workspace or a page from Notion as a ZIP and import that file: its pages become pages in your config.
- **Buttons** are present but unreadable, and **places** and **verifications** are kept as text.
