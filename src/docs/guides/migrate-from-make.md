# Migrate from Make to Sovrium

> Move Make scenarios to self-hosted Sovrium automations with `sovrium import`: fetch a team's scenarios or convert a blueprint file, read the TODO list, then switch the automations on one at a time.

`sovrium import` converts each Make scenario into a Sovrium automation on your own server, with no operation limits. Each is written **disabled**, so nothing runs until you have checked it.

## 1. Fetch the scenarios

Create a Make API token with the `scenarios:read` scope. Note your zone (`eu1`, `eu2`, `us1`, `us2`) and your team id.

```bash
export MAKE_TOKEN=…
sovrium import fetch make:eu1/123456 --out .sovrium-imports/make
```

The fetch reads each blueprint with `GET` requests only. Import into the app that holds the tables your scenarios use.

:::details When your scenarios use Airtable

Import the base first with [Migrate from Airtable to Sovrium](/en/docs/migrate-from-airtable). Airtable modules then become record steps on the imported tables.

:::

:::details Converting one scenario without a token

In the scenario editor, choose **Export blueprint** and convert that file. It carries the modules but not the schedule, so add a `cron` trigger afterwards.

:::

## 2. Preview and read the report

```bash
sovrium import .sovrium-imports/make --config app.yaml
```

The dry run writes nothing. Each scenario is listed with its TODO count, and those on in Make are marked:

```text
Automations (2, every one disabled):
  + lead-routing (from "Lead routing", on in the source): 2 TODOs
  + weekly-digest (from "Weekly digest"): ready to review

TODO (2):
  automations.lead-routing.actions.builtin_break_error_handler_of_http_action_send_data: Sovrium has no step for Make's Error Handler module "break" (onerror:builtin:Break) yet; it is kept as a stub to rebuild.
  automations.lead-routing.actions.util_text_aggregator: Sovrium has no step for Make's Tools module "text aggregator" (util:TextAggregator) yet; it is kept as a stub to rebuild.
```

| Converted                                                                               | Kept as a TODO stub                            |
| --------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Webhooks, schedules, routers, If-else, filters, iterators, array aggregators, sleeps    | Error handlers, text aggregators, code modules |
| Slack, Gmail, HubSpot and GitHub modules that create a message, email, contact or issue | Modules of an app with no Sovrium connection   |

A stub is a TypeScript step quoting the module's settings. The full mapping is in [Migrating Automations](/en/docs/cli-import-automations).

## 3. Write

```bash
sovrium import .sovrium-imports/make --config app.yaml --write
```

The automations are added to `app.yaml` with `enabled: false`. Connection tokens and called webhook addresses move to environment variables; the report lists every one to set.

## 4. Finish each automation

- Rewrite each stub in TypeScript, or replace it with a Sovrium action.
- Check trigger references. A webhook delivers its payload at `{{trigger.data.body.…}}`.
- Replace each `{{todo.<name>}}` placeholder. `sovrium validate` refuses an enabled automation that still has one.
- Set the variables the report lists.
- Give a scenario from a blueprint file its schedule, as a `cron` trigger.

## 5. Switch them on one at a time

Set `enabled: true` on one automation, start the app, and check its runs under `/_admin/runs`:

```bash
sovrium start app.yaml
```

Once it behaves, turn the scenario off in Make, so no event is handled twice. A Make webhook gets a new address as a Sovrium `webhook` trigger: point its callers at it.

## What does not come across

- **Connections and credentials**: authorise each Sovrium connection yourself.
- **Error handlers** such as Break: each is a TODO after the module it guarded.
- **Data stores** and unsupported apps: use an `http` action, or keep the data in a Sovrium table.
