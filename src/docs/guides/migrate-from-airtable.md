# Migrate from Airtable to Sovrium

> Move an Airtable base to a self-hosted Sovrium app with `sovrium import`: fetch the base read-only, preview the conversion, read the report, then write and seed the tables, links, formulas, files and collaborators.

`sovrium import` reads an Airtable base once, read-only, and turns it into Sovrium tables and seed files. Repeat the conversion as often as you like before you switch over.

## Before you start

You need an app to import into. An empty one is enough:

```yaml
name: crm
version: 1.0.0
auth:
  strategies:
    - type: emailAndPassword
```

With an `auth` block, each collaborator becomes an account the person can claim. Without one, collaborators stay email addresses.

In Airtable's Builder Hub, create a personal access token with the `data.records:read` and `schema.bases:read` scopes and access to the base. Add `workspacesAndBases:read` if the base has a form view. Copy the base id, the part of its link that starts with `app`.

## 1. Fetch a snapshot

```bash
export AIRTABLE_TOKEN=pat…
sovrium import fetch airtable:appX9kQ2vLmN7 --out .sovrium-imports/crm
```

The fetch reads the schema, records and attachments into a folder you keep. The token is never written anywhere. A fetch that stops halfway resumes when you run it again.

## 2. Preview the migration

```bash
sovrium import .sovrium-imports/crm --config app.yaml
```

A dry run is the default: it prints the report and writes nothing.

## 3. Read the report

The report lists what was created and what did not come across as it was:

```text
Tables (2):
  + projects (28 fields, from Projects)
  + clients (9 fields, from Clients)
    simplified clients.total_budget: rollup -> currency — Kept as its last computed values: Airtable's API does not expose a rollup's aggregation, so it cannot be rebuilt
    view projects / Kanban (kanban): not converted, only a grid view becomes a table view
    never importable: Airtable Interfaces — Airtable's Web API does not expose interface pages; they are readable through the Airtable MCP server, not yet imported.

Records (2 seed files):
  seed/import/projects.yaml: 3 records, keyed by source id
  seed/import/clients.yaml: 3 records, keyed by source id

TODO (1):
  tables.clients.fields.total_budget: Airtable's API does not expose a rollup's aggregation, so it cannot be rebuilt
      rollup(Projects, budget)
```

Links become relationships, lookups and counts read through them, and select options keep their order and colour. A formula is translated when every function it uses has a Sovrium counterpart. One that does not keeps its last values and lands in the **TODO** list. The full mapping is in [Migrating From Airtable and Notion](/en/docs/cli-import-airtable-notion).

## 4. Write and seed

```bash
sovrium import .sovrium-imports/crm --config app.yaml --write --apply
sovrium start app.yaml
```

`--write` adds the tables to `app.yaml` and the records to `seed/import/`, which is added to `.gitignore`. `--apply` seeds them. Check the result at `/_admin/records`.

:::details Re-importing on the day you switch over

- Fetch a fresh snapshot into a **new** folder: a folder that holds a finished snapshot keeps it.
- Rows merge on the Airtable record id, so new records are added and changed ones updated. Running the same command twice changes nothing.
- With a TypeScript config, `--write` writes one sidecar file per table beside it.

:::

## 5. Rebuild the automations

Airtable's API does not expose automations, Interfaces or scripts. Rebuild each automation on the imported table, usually a `record` trigger and a few steps. Switch them on one at a time, checking runs under `/_admin/runs`. An n8n or Make workflow that fed the base imports with [Migrating Automations](/en/docs/cli-import-automations).

## What does not come across

- **Views**: a grid view becomes a table view of the same name. Kanban, calendar, gallery, form, timeline and Gantt views are reported; rebuild them as pages.
- **Rollups** keep their last values. Replace each with a Sovrium rollup field from the TODO list.
- **AI text and synced fields** are kept as long text.
