# Migrate from Airtable to Sovrium

> Move an Airtable base to a self-hosted Sovrium app with `sovrium import`: fetch the base read-only, preview the conversion, read the report, then write and seed the tables, links, formulas, files and collaborators.

Use when the person asks: "move my Airtable base here", "import my Airtable data", "bring my tables and records across from Airtable".

## Operation

No operation ships for this yet: run `sovrium import` as below. It reads an Airtable base once, read-only, and turns it into Sovrium tables and seed files. Repeat the conversion as often as you like before you switch over.

## Before you start

You need an app to import into. An empty one is enough:

```yaml
name: crm
auth:
  strategies:
    - type: emailAndPassword
```

With an `auth` block, each collaborator becomes an account the person can claim. Without one, collaborators stay email addresses.

In Airtable's Builder Hub, create a personal access token with the `data.records:read` and `schema.bases:read` scopes and access to the base. Add `workspacesAndBases:read` if the base has a form view. Copy the base id, the part of its link that starts with `app`.

## 1. Fetch, then preview

```bash
export AIRTABLE_TOKEN=pat…
sovrium import fetch airtable:appX9kQ2vLmN7 --out .sovrium-imports/crm
sovrium import .sovrium-imports/crm --config app.yaml
```

The fetch reads the schema, records and attachments into a folder you keep. The token is never written anywhere. A fetch that stops halfway resumes when you run it again. The second line is a dry run, the default: it prints the report and writes nothing.

## 2. Read the report

The report lists what was created and what did not come across as it was:

```text
Tables (2):
  + projects (28 fields, from Projects)
  + clients (9 fields, from Clients)
    simplified clients.total_budget: rollup -> currency — Kept as its last computed values: Airtable's API does not return a rollup's aggregation, so it cannot be rebuilt
    view projects / Kanban (kanban): not converted, only a grid view becomes a table view
TODO (1):
  tables.clients.fields.total_budget: Airtable's API does not return a rollup's aggregation, so it cannot be rebuilt
```

Links become relationships, lookups and counts read through them, and select options keep their order and colour. A formula is translated when every function it uses has a Sovrium counterpart. One that does not keeps its last values and lands in the **TODO** list. **Migrating From Airtable** has the full mapping.

## 3. Write and seed

```bash
sovrium import .sovrium-imports/crm --config app.yaml --write --apply
sovrium start app.yaml
```

`--write` adds each table in a file under `config/tables/` that `app.yaml` names, and the records to `seed/import/`, which is added to `.gitignore`. `--apply` seeds them.

## Constraints

- On the day you switch over, fetch a fresh snapshot into a **new** folder: a folder that holds a finished snapshot keeps it.
- Rows merge on the Airtable record id, so new records are added and changed ones updated. Running the same command twice changes nothing.
- With a TypeScript config, `--write` writes one sidecar file per table beside it.
- Views: a grid view becomes a table view of the same name. Kanban, calendar, gallery, form, timeline and Gantt views are reported; rebuild them as pages.
- Rollups keep their last values. Replace each with a Sovrium rollup field from the TODO list.
- AI text and synced fields are kept as long text.
- The import skips Airtable automations, Interfaces (the Web API does not return interface pages) and scripts. Rebuild each automation on the imported table, usually a `record` trigger and a few steps, and switch them on one at a time. An n8n or Make workflow that fed the base imports with **Migrating Automations**.

## Prove it live

`/_admin/records` lists the imported tables with their rows; `/_admin/runs` shows each rebuilt automation's runs.
