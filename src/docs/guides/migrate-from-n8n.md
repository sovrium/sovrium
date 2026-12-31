# Migrate from n8n to Sovrium

> Move n8n workflows to Sovrium automations with `sovrium import`: fetch every workflow of an instance or convert an export file, rewrite the code steps the report lists, then switch the automations on one at a time.

Use when the person asks: "move my n8n workflows here", "import my automations from n8n", "replace my n8n instance".

## Operation

No operation ships for this yet: run `sovrium import` as below. It converts each n8n workflow into a Sovrium automation next to the tables it works on, written **disabled**, with a TODO list for what it could not translate.

## 1. Fetch, then preview

In n8n, create an API key under **Settings › n8n API**.

```bash
export N8N_API_KEY=…
sovrium import fetch n8n:https://acme.app.n8n.cloud --out .sovrium-imports/n8n
sovrium import .sovrium-imports/n8n --config app.yaml
```

The fetch reads every workflow with `GET` requests only, and never reads credential values. The dry run writes nothing; each workflow is listed with its TODO count, and those active in n8n are marked:

```text
Automations (3, every one disabled):
  + new-lead-triage (from "New lead triage", on in the source): 4 TODOs
  + nightly-invoice-export (from "Nightly invoice export"): 1 TODO
Simplified or left out (1):
  New lead triage › Discard: A no-op node does nothing; it is dropped
TODO (6):
  automations.new-lead-triage.actions.score_lead: A code step is kept as a stub; its code is never translated.
      const lead = $input.item.json.body;
      return { json: { ...lead, score: lead.seats * 10 } };
```

## 2. What converts

| Converted                                                                                       | Kept as a TODO stub                                 |
| ----------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| Webhook, schedule and manual triggers; HTTP requests; IF, Switch, Filter, Loop Over Items, Wait | Code nodes (JavaScript or Python), kept as comments |
| App nodes that name their operation, as calls on a shared connection                            | Nodes with no mapping, quoting their settings       |

Expressions such as `{{ $json.body.email }}` become `{{trigger.data.body.email}}`. A required input a node does not give becomes a `{{todo.<name>}}` placeholder. **Migrating From n8n** has the full mapping.

## 3. Write, then finish each automation

```bash
sovrium import .sovrium-imports/n8n --config app.yaml --write
```

Each automation is added in a file under `config/automations/` that `app.yaml` names, with `enabled: false`. Connection tokens and webhook addresses that act as credentials move to environment variables; the report lists every one to set. Then rewrite each code stub in TypeScript, replace each unmapped node with a Sovrium action, give each loop the list it walks, and replace each `{{todo.<name>}}` placeholder.

## Constraints

- `sovrium validate` refuses an enabled automation that still has a `{{todo.<name>}}` placeholder.
- Without an API key, on a self-hosted instance, `n8n export:workflow` writes a file you can convert instead.
- The instance must use `https`, except on your own machine.
- Workflows that use an Airtable base: import the base first (**Migrate from Airtable to Sovrium**). Airtable nodes then become record steps.
- Credentials do not come across: authorise each Sovrium connection yourself. Pinned sample data is not read.
- Archived workflows are imported and marked, so you can delete what you no longer want.

## Prove it live

Set `enabled: true` on one automation, run `sovrium start app.yaml`, and check its runs under `/_admin/runs`. Once it behaves, deactivate the workflow in n8n, so no event is handled twice. An n8n webhook gets a new address as a Sovrium `webhook` trigger: point its callers at it.
