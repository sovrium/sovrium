# Migrating Automations

> Turn n8n workflows, Make scenarios, Zapier Zaps, Retool workflows, Baserow workflows and Webflow form webhooks into Sovrium automations, every one written disabled, with a TODO list for what did not translate.

Each source follows the two stages of [Migrating From Another Tool](/en/docs/cli-import). Every imported automation has `enabled: false`: review it, set its variables, then switch it on.

```bash
export N8N_API_KEY=…
sovrium import fetch n8n:https://acme.app.n8n.cloud
sovrium import .sovrium-imports/n8n-… --config app.yaml --write
```

## The sources at a glance

| Source                | How to get it                                                                                            | What maps                                                                                 | What degrades                                                                                          | What is reported                                                                      |
| --------------------- | -------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------- |
| n8n                   | `n8n:<instance URL>` with an API key in `N8N_API_KEY`; or a file from `n8n export:workflow`              | triggers, HTTP, IF, Switch, Filter, Loop Over Items, Wait, mapped app steps               | code steps become stubs keeping the original as comments                                               | unmapped nodes, untranslated expressions, inactive and archived workflows             |
| Make                  | `make:<zone>/<teamId>` with a token in `MAKE_TOKEN`; or a file from **Export blueprint**                 | webhooks, schedules, routers, If-else, filters, iterators, sleeps, mapped modules         | an export file holds no schedule                                                                       | error handlers, unmapped modules, mixed AND/OR filters                                |
| Baserow               | the workspace export ZIP                                                                                 | row triggers on the imported tables, router paths                                         | row actions and router conditions are Baserow formulas, kept as TODOs                                  | everything an API token cannot read                                                   |
| Webflow form webhooks | `webflow:<siteId>` with a site token holding `sites:read`                                                | each `form_submission` webhook, as a form trigger and one HTTP step                       | the webhook's address moves to an environment variable                                                 | Logic, other webhook types, webhooks added in the dashboard                           |
| Zapier                | `Zapfile.json` from **Export my data** (or its ZIP), the **Export Zaps** download, or one-Zap JSON files | Catch Hook and Schedule triggers, Paths, Filters, Code, webhooks, Delay, mapped app steps | a Form or Airtable trigger whose form or table is not imported; one-Zap API files carry no step inputs | unmapped steps, Formatter steps, connections to reconnect                             |
| Retool Workflows      | the workflow's **Export to JSON** file                                                                   | webhook and schedule starts, Branch, REST requests, Loop, Response                        | code blocks become stubs; a Branch statement other than a plain comparison is a TODO                   | resource queries (SQL and the rest), whose resource the export omits; unmapped blocks |
| Airtable automations  | not in Airtable's Web API: readable through the Airtable MCP server, not imported                        | —                                                                                         | —                                                                                                      | named in every Airtable report                                                        |
| Notion automations    | no API or export exposes them                                                                            | —                                                                                         | —                                                                                                      | named in every Notion report                                                          |

## What every automation becomes

- **Triggers**: a schedule keeps its cron, a webhook its method, a manual trigger stays manual.
- **Steps**: HTTP becomes `http/request`, a branch `path/branch`, a filter `filter/continue`, a loop `loop/each`, a wait `delay/wait`. A code step, or one with no mapping, becomes a TypeScript stub quoting the original as comments.
- **App steps** become a `connection/call` on a shared connection, one per app per source account: `google`, then `google-2`, each with its own variables (`APIFY_2_TOKEN`); OAuth client secrets stay shared. A missing required input is written `{{todo.<name>}}`.
- **Names** are the source's title in kebab case, at most 100 characters, a long one ending in a short hash; the report gives the full title.

The report counts each automation's TODOs (**ready to review** means none) and names those switched on in the source, to switch on first.

:::details Where connections come from

- **A library connection** is installed as `sovrium library add` installs it, with its called operations. A config already holding it gains only missing operations. A connection you wrote under that name is never touched; the import uses the next free name.
- **pdfFiller and Mailparser** get a connection written in place from the vendor's documented endpoints. Dropbox, Mailjet, Typeform, Jotform, Webflow, Trello, MeisterTask and Google Sheets are library connections.
- **An unknown app** gets a bearer connection reading `<APP>_BASE_URL` and `<APP>_TOKEN`.
- **An undeclared endpoint** on a written-in-place connection becomes an `http/request` with `{{todo.*}}` placeholders for unknown parts.
- **A Slack, Gmail, Google Calendar, GitHub, Mailchimp or Discord node** at n8n's default operation is read with that default.
- **Credential headers and credential addresses** are handled as in [Migrating From Another Tool](/en/docs/cli-import): an address moves to `$env.<AUTOMATION>_<STEP>_URL`.

:::

:::details Triggers the vendor pushes or that must poll

- **Vendor-pushed triggers** (lemlist activity, a new Trello card, a Calendly invitee, a Facebook or LinkedIn lead) become `webhook` triggers. Their connection declares the operation that registers the webhook, named in the TODO. Meta and LinkedIn must approve your app for lead access.
- **A Typeform, Jotform or Webflow form trigger** whose form is not imported in the same run does the same with `put-webhook`, `create-form-webhook` or `create-webhook`. An imported form stays a `form` trigger.
- **Triggers that cannot push** (a new MeisterTask task, a new Google Sheets row) become a `cron` every 15 minutes that lists items and keeps unseen ones with `state/filterNew`. Sheet rows carry no id: filter past the last row seen before switching it on.

:::

## n8n

`n8n:<instance URL>` reads an n8n Cloud or self-hosted instance with an API key from **Settings › n8n API** (not offered on the Cloud trial). `n8n:acme.app.n8n.cloud` means `https://acme.app.n8n.cloud`. A file from `n8n export:workflow` needs no key. The fetch sends only `GET` requests and never reads credentials.

- **IF and Switch** become a `path/branch`, first match, or every match for a Switch sending to all matching outputs.
- **A Filter** at the top stops the run; inside a path or loop, it gates the steps after it.
- **Loop Over Items** becomes a `loop/each` reading `{{loop.item.…}}`. A no-op node is dropped.
- **App steps** map for Slack, Gmail, Outlook, Google Calendar, HubSpot, Notion, GitHub, Jira, Pipedrive, Mailchimp, Discord and Twilio. An Airtable node on the migrated base becomes a `record` step.
- **Expressions**: `{{ $json.score }}` becomes `{{score_lead.result.score}}`; a trigger read becomes `{{trigger.data.…}}`.
- **Inactive and archived workflows** are imported too, and the report notes each.

:::details What n8n keeps to itself, and what the fetch refuses

- **A comparison with no exact equivalent**, such as a case-insensitive text test, and Loop Over Items' input list, are TODOs. So is any expression that does not translate.
- **The instance URL** must be `https` (plain `http` for loopback only), without user name, password, query or fragment, and not private unless `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1`. A refusal never repeats the URL.

:::

## Make

```bash
export MAKE_TOKEN=…
sovrium import fetch make:eu1/123456
sovrium import ./blueprint.json --config app.yaml --write
```

The zone is your dashboard's host (`eu1`, `eu2`, `us1`, `us2`, or a full host such as `eu1.make.celonis.com`). The token needs `scenarios:read`. **Export blueprint** files and single `GET /scenarios/{id}/blueprint` answers also convert.

- **A webhook module** becomes a `webhook` trigger. With no trigger module, an hourly or daily schedule becomes `cron`.
- **A router** runs every matching route, each guarded by its first module's filter. The fallback runs only when none matched.
- **An If-else** runs the first match, continuing where Make merges.
- **An Iterator** becomes a `loop/each` up to its aggregator, and an array aggregator collects a list. A fixed Sleep becomes `delay/wait`.
- **References**: `{{1.email}}` becomes `{{trigger.data.body.email}}` for a webhook, `{{trigger.data.email}}` for another trigger, `{{<step>.result.email}}` otherwise. `formatDate` and `length` become helpers.
- **Slack, Gmail, HubSpot and GitHub** modules become connection calls; Airtable modules on the migrated base become `record` steps.

:::details What Make keeps to itself

- **An export file's schedule.** The trigger is a TODO; a fetched snapshot carries it.
- **A Merge choosing a value per branch, a text aggregator, a mixed AND/OR filter, an error handler such as Break, a code module, an unmapped module**: TODOs. Connection ids are never copied.
- **A data store** is reported once under "Simplified or left out". Export it as CSV and run `sovrium import <file>.csv`.

:::

## Baserow workflows

A workspace export ZIP's workflows become disabled automations. Row triggers become record triggers on the imported table. Router paths and the default path are kept; row actions and conditions are Baserow formulas, kept as TODOs. A `baserow:` fetch imports no workflow.

## Webflow form webhooks

With `sites:read`, the `webflow:<siteId>` fetch reads each `form_submission` webhook. It becomes a disabled automation triggered by the imported form, with one step sending each submission to the same address in Webflow's shape. The address moves to `$env.WEBFLOW_WEBHOOK_<FORM>_URL`.

Once you switch it on, **delete the webhook in Webflow**, or each submission arrives twice.

:::details What Webflow keeps to itself

- **No `sites:read` scope**: the report names it and imports the rest.
- **A form not imported in the same run** makes the trigger a TODO.
- **Other webhook types and Logic** (switched off by Webflow in June 2025) are not importable.
- **A webhook added in the site settings** may be missing from the API. Check that page too.

:::

## Retool Workflows

```bash
sovrium import ./lead-intake.json --config app.yaml --write
```

Retool's API returns no blocks, so use the editor's **•••** then **Export to JSON** file. It is recognised by shape, or named with `--from retool-workflows`.

- **The start block** becomes a `webhook` or `cron` trigger (with its time zone), else manual. Webhook wins over schedule.
- **A Branch** runs the first match, read from the conditions you wrote. Plain comparisons joined by `&&` alone or `||` alone translate.
- **A REST request** becomes `http/request`. A Loop becomes `loop/each`; a Response block becomes the webhook's reply body.
- **References**: `{{ lookup.data.email }}` becomes `{{lookup.result.email}}`.

:::details What Retool keeps to itself

- **Any other Branch statement**, an empty one included, other JavaScript inside braces, a Loop's per-item code, and a Response status.
- **SQL and other resource queries**: the export omits resources, so the report names each one to connect.
- **Workflow blocks, AI blocks and other blocks**: TODOs.

:::

## Zapier

```bash
sovrium import ./Zapfile.json --config app.yaml --write
sovrium import ./zaps/ --from zapier --config app.yaml --write
```

Use `Zapfile.json` from **Settings › Data management › Export my data** (or its ZIP), the **Export Zaps** download, or a folder of one-Zap JSON files. There is no `zapier:` fetch. Every Zap lands disabled; the report says which were on.

- **Catch Hook** becomes a `webhook` trigger. **Schedule** becomes `cron` when the export states its time.
- **Paths** run every matching path; a **Filter** stops the run.
- **References**: `{{<step id>__<field>}}` becomes `{{trigger.data.<field>}}` or `{{<step>.result.<field>}}`.
- **App steps**: Slack, HubSpot, Gmail, Outlook, Google Drive, Dropbox, Mailjet and Google Sheets (`append-sheet-values`) become connection calls; a Salesforce find becomes a SOQL query; pdfFiller an `http/request`.
- **Built-ins**: Looping becomes `loop/each`, Webhooks `http/request`, Delay `delay/wait`, Code a stub.

Reconnect each app, setting the variables the report lists. A Zapier Tables table imports from its CSV (see [Migrating Tables and Records](/en/docs/cli-import-tables)).

:::details What Zapier keeps to itself

- **TODOs**: a Schedule without stated time, an Airtable record trigger or step, a call to another Zap, a Salesforce record creation, a Google Docs template (`document/generateDocx`), mixed AND/OR rules, Formatter steps without an exact equivalent, unmapped steps.
- **Started by hand, with a TODO**: a Gmail search trigger (rebuild as `cron`), a Chrome-extension Zap. A Mailparser email trigger becomes a `webhook` to point Mailparser at.
- **One-Zap API files carry no step inputs.** Steps still map and Paths keep their branches; inputs are reported missing and required ones become `{{todo.<name>}}`. A step or trigger naming no app is kept with a TODO.
- **Nothing is dropped silently**: an empty file, a non-Zap entry and a Zap with no step each get a report line.

:::
