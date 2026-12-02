# Migrate from n8n to Sovrium

> Move n8n workflows to Sovrium automations with `sovrium import`: fetch every workflow of an instance or convert an export file, rewrite the code steps the report lists, then switch the automations on one at a time.

`sovrium import` converts each n8n workflow into a Sovrium automation, declared next to the tables it works on. Each is written **disabled**, with a TODO list for what it could not translate.

## 1. Fetch the workflows

In n8n, create an API key under **Settings › n8n API**.

```bash
export N8N_API_KEY=…
sovrium import fetch n8n:https://acme.app.n8n.cloud --out .sovrium-imports/n8n
```

The fetch reads every workflow with `GET` requests only, and never reads credential values.

:::details When you have no API key, or use Airtable

- **n8n's Cloud trial offers no API key.** On a self-hosted instance, `n8n export:workflow` writes a file you can convert instead.
- **The instance must use `https`**, except on your own machine.
- **Workflows that use an Airtable base**: import the base first with [Migrate from Airtable to Sovrium](/en/docs/migrate-from-airtable). Airtable nodes then become record steps.

:::

## 2. Preview and read the report

```bash
sovrium import .sovrium-imports/n8n --config app.yaml
```

The dry run writes nothing. Each workflow is listed with its TODO count, and those active in n8n are marked:

```text
Automations (3, every one disabled):
  + new-lead-triage (from "New lead triage", on in the source): 4 TODOs
  + nightly-invoice-export (from "Nightly invoice export"): 1 TODO
  + manual-cleanup (from "Manual cleanup"): 1 TODO

Simplified or left out (1):
  New lead triage › Discard: A no-op node does nothing; it is dropped

TODO (6):
  automations.new-lead-triage.actions.score_lead: A code step is kept as a stub; its code is never translated.
      const lead = $input.item.json.body;
      return { json: { ...lead, score: lead.seats * 10 } };
  automations.nightly-invoice-export.actions.sum_totals: A code step is kept as a stub; its code is never translated.
      total = sum(item['json']['amount'] for item in _items)
      return [{'json': {'total': total}}]
```

| Converted                                                                                       | Kept as a TODO stub                                 |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Webhook, schedule and manual triggers; HTTP requests; IF, Switch, Filter, Loop Over Items, Wait | Code nodes (JavaScript or Python), kept as comments |
| App nodes that name their operation, as calls on a shared connection                            | Nodes with no mapping, quoting their settings       |

Expressions such as `{{ $json.body.email }}` become `{{trigger.data.body.email}}`. A required input a node does not give becomes a `{{todo.<name>}}` placeholder. The full mapping is in [Migrating Automations](/en/docs/cli-import-automations).

## 3. Write

```bash
sovrium import .sovrium-imports/n8n --config app.yaml --write
```

The automations are added to `app.yaml` with `enabled: false`. Connection tokens and webhook addresses that act as credentials move to environment variables; the report lists every one to set.

## 4. Finish each automation

- Rewrite each code stub in TypeScript.
- Replace each unmapped node with a Sovrium action.
- Give each loop the list it walks.
- Replace each `{{todo.<name>}}` placeholder. `sovrium validate` refuses an enabled automation that still has one.
- Set the variables the report lists.

## 5. Switch them on one at a time

Set `enabled: true` on one automation, start the app, and check its runs under `/_admin/runs`:

```bash
sovrium start app.yaml
```

Once it behaves, deactivate the workflow in n8n, so no event is handled twice. An n8n webhook gets a new address as a Sovrium `webhook` trigger: point its callers at it.

## What does not come across

- **Credentials**: authorise each Sovrium connection yourself.
- **Code**: JavaScript and Python are kept as comments for you to rewrite.
- **Pinned sample data** is not read.
- **Archived workflows** are imported and marked, so you can delete what you no longer want.
