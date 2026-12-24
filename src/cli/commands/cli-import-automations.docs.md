# Migrating Automations

> Turn n8n workflows, Make scenarios, Zapier Zaps, Retool workflows, Baserow workflows and Webflow form webhooks into Sovrium automations, every one written disabled, with a TODO list for what did not translate.

Use when the person asks: "migrate our n8n workflows", "bring my Zaps across", "convert this Make scenario", "why are the imported automations switched off?".

## Operation

```bash
export N8N_API_KEY=…
sovrium import fetch n8n:https://acme.app.n8n.cloud
sovrium import .sovrium-imports/n8n-… --config app.yaml --write
```

Every imported automation has `enabled: false`: review it, set its variables, then switch it on. Per tool: [n8n](/en/docs/cli-import-n8n), [Make and Baserow](/en/docs/cli-import-make), [Zapier](/en/docs/cli-import-zapier), [Retool Workflows and Webflow](/en/docs/cli-import-retool-webflow). Airtable automations are not in Airtable's Web API (readable through the Airtable MCP server, not imported), and Notion automations are not read: every Airtable or Notion report names them.

## What every automation becomes

- Triggers: a schedule keeps its cron, a webhook its method, a manual trigger stays manual.
- Steps: HTTP becomes `http/request`, a branch `path/branch`, a filter `filter/continue`, a loop `loop/each`, a wait `delay/wait`. A code step, or one with no mapping, becomes a TypeScript stub quoting the original as comments.
- App steps become a `connection/call` on a shared connection, one per app per source account: `google`, then `google-2`, each with its own variables (`APIFY_2_TOKEN`); OAuth client secrets stay shared. A missing required input is written `{{todo.<name>}}`.
- Names are the source's title in kebab case, at most 100 characters, a long one ending in a short hash; the report gives the full title.
- The report counts each automation's TODOs (**ready to review** means none) and names those switched on in the source, to switch on first.

## Constraints on connections

- A library connection is installed as `sovrium library add` installs it, with its called operations. A config already holding it gains only missing operations. A connection you wrote under that name is never touched; the import uses the next free name.
- pdfFiller and Mailparser get a connection written in place from the vendor's documented endpoints. Dropbox, Mailjet, Typeform, Jotform, Webflow, Trello, MeisterTask and Google Sheets are library connections.
- An unknown app gets a bearer connection reading `<APP>_BASE_URL` and `<APP>_TOKEN`.
- An undeclared endpoint on a written-in-place connection becomes an `http/request` with `{{todo.*}}` placeholders for unknown parts.
- A Slack, Gmail, Google Calendar, GitHub, Mailchimp or Discord node at n8n's default operation is read with that default.
- A credential address moves to `$env.<AUTOMATION>_<STEP>_URL`; credential headers read `[credential removed]` (see [Converting an Import](/en/docs/cli-import-convert)).

## Constraints on triggers

- Vendor-pushed triggers (lemlist activity, a new Trello card, a Calendly invitee, a Facebook or LinkedIn lead) become `webhook` triggers. Their connection declares the operation that registers the webhook, named in the TODO. Meta and LinkedIn must approve your app for lead access.
- A Typeform, Jotform or Webflow form trigger whose form is not imported in the same run does the same with `put-webhook`, `create-form-webhook` or `create-webhook`. An imported form stays a `form` trigger.
- Triggers with no push event in the library (a new MeisterTask task, a new Google Sheets row) become a `cron` every 15 minutes that lists items and keeps unseen ones with `state/filterNew`. Sheet rows carry no id: filter past the last row seen before switching it on.

## Prove it live

The report lists each automation as **ready to review** or with its TODO count; `sovrium validate app.yaml` passes with every imported automation disabled.
