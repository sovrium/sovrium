# Migrating From Make and Baserow Workflows

> Fetch a Make team's scenarios read-only, or convert an exported blueprint or a Baserow workspace's workflows, into disabled Sovrium automations.

Use when the person asks: "convert this Make scenario", "import our Make blueprints", "bring the Baserow workflows across".

## Operation

```bash
export MAKE_TOKEN=…
sovrium import fetch make:eu1/123456
sovrium import ./blueprint.json --config app.yaml --write
sovrium import ./workspace-export.zip --config app.yaml --write   # Baserow workflows
```

The zone is your dashboard's host (`eu1`, `eu2`, `us1`, `us2`, or a full host such as `eu1.make.celonis.com`). The token needs `scenarios:read`. **Export blueprint** files and single `GET /scenarios/{id}/blueprint` answers also convert. What every automation becomes is on [Migrating Automations](/en/docs/cli-import-automations).

## What maps from Make

- A webhook module becomes a `webhook` trigger. With no trigger module, an hourly or daily schedule becomes `cron`.
- A router runs every matching route, each guarded by its first module's filter. The fallback runs only when none matched.
- An If-else runs the first match, continuing where Make merges.
- An Iterator becomes a `loop/each` up to its aggregator, and an array aggregator collects a list. A fixed Sleep becomes `delay/wait`.
- A Set variable module becomes a `data` `set` step; later steps read `{{<step>.result.<name>}}`.
- References: `{{1.email}}` becomes `{{trigger.data.body.email}}` for a webhook, `{{trigger.data.email}}` for another trigger, `{{<step>.result.email}}` otherwise. `formatDate` and `length` become helpers.
- Slack, Gmail, HubSpot and GitHub modules become connection calls; Airtable modules on the migrated base become `record` steps.

## Constraints on Make

- An export file holds no schedule: the trigger is a TODO; a fetched snapshot carries it.
- TODOs: a Merge choosing a value per branch, a text aggregator, a mixed AND/OR filter, an error handler such as Break, a code module, an unmapped module. Connection ids are never copied.
- A data store is reported once under "Simplified or left out". Export it as CSV and run `sovrium import <file>.csv`.

## Baserow workflows

- A workspace export ZIP's workflows become disabled automations. Row triggers become record triggers on the imported table.
- Router paths and the default path are kept; row actions and conditions are Baserow formulas, kept as TODOs.
- A `baserow:` fetch imports no workflow: everything an API token cannot read is reported.

## Prove it live

The report lists each scenario as a disabled automation; one from an exported blueprint carries a TODO for its schedule.
