# Migrate from Make to Sovrium

> Move Make scenarios to self-hosted Sovrium automations with `sovrium import`: fetch a team's scenarios or convert a blueprint file, read the TODO list, then switch the automations on one at a time.

Use when the person asks: "move my Make scenarios here", "import my Integromat automations", "run my Make workflows on my own server".

## Operation

No operation ships for this yet: run `sovrium import` as below. It converts each Make scenario into a Sovrium automation, written **disabled**, so nothing runs until you have checked it.

## 1. Fetch, then preview

Create a Make API token with the `scenarios:read` scope. Note your zone (`eu1`, `eu2`, `us1`, `us2`) and your team id. Import into the app that holds the tables your scenarios use.

```bash
export MAKE_TOKEN=…
sovrium import fetch make:eu1/123456 --out .sovrium-imports/make
sovrium import .sovrium-imports/make --config app.yaml
```

The fetch reads each blueprint with `GET` requests only. The dry run writes nothing; each scenario is listed with its TODO count, and those on in Make are marked:

```text
Automations (2, every one disabled):
  + lead-routing (from "Lead routing", on in the source): 2 TODOs
  + weekly-digest (from "Weekly digest"): ready to review
TODO (2):
  automations.lead-routing.actions.util_text_aggregator: Sovrium has no step for Make's Tools module "text aggregator" (util:TextAggregator) yet; it is kept as a stub to rebuild.
```

## 2. What converts

| Converted                                                                               | Kept as a TODO stub                            |
| --------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Webhooks, schedules, routers, If-else, filters, iterators, array aggregators, sleeps    | Error handlers, text aggregators, code modules |
| Slack, Gmail, HubSpot and GitHub modules that create a message, email, contact or issue | Modules of an app with no Sovrium connection   |

A stub is a TypeScript step quoting the module's settings. **Migrating From Make and Baserow Workflows** has the full mapping.

## 3. Write, then finish each automation

```bash
sovrium import .sovrium-imports/make --config app.yaml --write
```

Each automation is added in a file under `config/automations/` that `app.yaml` names, with `enabled: false`. Connection tokens and called webhook addresses move to environment variables; the report lists every one to set. Then:

- Rewrite each stub in TypeScript, or replace it with a Sovrium action.
- Check trigger references. A webhook delivers its payload at `{{trigger.data.body.…}}`.
- Replace each `{{todo.<name>}}` placeholder. `sovrium validate` refuses an enabled automation that still has one.
- Give a scenario from a blueprint file its schedule, as a `cron` trigger.

## Constraints

- Scenarios that use Airtable: import the base first (**Migrate from Airtable to Sovrium**). Airtable modules then become record steps on the imported tables.
- Without a token, choose **Export blueprint** in the scenario editor and convert that file. It carries the modules but not the schedule.
- Connections and credentials do not come across: authorise each Sovrium connection yourself.
- Error handlers such as Break become a TODO after the module they guarded.
- Data stores and unsupported apps: use an `http` action, or keep the data in a Sovrium table.

## Prove it live

Set `enabled: true` on one automation, run `sovrium start app.yaml`, and check its runs under `/_admin/runs`. Once it behaves, turn the scenario off in Make, so no event is handled twice. A Make webhook gets a new address as a Sovrium `webhook` trigger: point its callers at it.
