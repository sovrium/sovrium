# Migrating From n8n

> Fetch an n8n instance's workflows read-only, or convert an `n8n export:workflow` file, into disabled Sovrium automations.

Use when the person asks: "migrate our n8n workflows", "import this n8n export", "what happened to my Code node?".

## Operation

```bash
export N8N_API_KEY=…
sovrium import fetch n8n:acme.app.n8n.cloud           # means https://acme.app.n8n.cloud
sovrium import .sovrium-imports/n8n-… --config app.yaml --write
sovrium import ./workflows.json --config app.yaml --write   # a file from n8n export:workflow
```

`n8n:<instance URL>` reads an n8n Cloud or self-hosted instance with an API key from **Settings › n8n API**. A file from `n8n export:workflow` needs no key. The fetch sends only `GET` requests and never reads credentials. What every automation becomes is on [Migrating Automations](/en/docs/cli-import-automations).

## What maps

- Triggers, HTTP, IF, Switch, Filter, Loop Over Items, Wait and mapped app steps map. Code steps become stubs keeping the original as comments.
- IF and Switch become a `path/branch`, first match, or every match for a Switch sending to all matching outputs.
- A Filter at the top stops the run; inside a path or loop, it gates the steps after it.
- Loop Over Items becomes a `loop/each` reading `{{loop.item.…}}`. A no-op node is dropped.
- App steps map for Slack, Gmail, Outlook, Google Calendar, HubSpot, Notion, GitHub, Jira, Pipedrive, Mailchimp, Discord and Twilio. An Airtable node on the migrated base becomes a `record` step.
- Expressions: `{{ $json.score }}` becomes `{{score_lead.result.score}}`; a trigger read becomes `{{trigger.data.…}}`.
- An Edit Fields (Set) node becomes a `data` `set` step; later steps read `{{<step>.result.<name>}}`. Typed values stay typed, names a template cannot read become snake case, and a dotted name nests. "Include other input fields" has no equivalent.
- Inactive and archived workflows are imported too, and the report notes each.

## Constraints

- A comparison with no exact equivalent, such as a case-insensitive text test, and Loop Over Items' input list, are TODOs. So is any expression that does not translate. Unmapped nodes are reported.
- The instance URL must be `https` (plain `http` for loopback only), without user name, password, query or fragment, and not private unless `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1`. A refusal never repeats the URL.

## Prove it live

The report lists each workflow as a disabled automation with its TODO count, inactive and archived ones noted.
