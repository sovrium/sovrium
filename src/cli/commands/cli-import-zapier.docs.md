# Migrating From Zapier

> Convert a Zapier data export or Zap files into disabled Sovrium automations, with every app step to reconnect listed.

Use when the person asks: "bring my Zaps across", "import our Zapier account", "which apps do I need to reconnect after the Zapier import?".

## Operation

```bash
sovrium import ./Zapfile.json --config app.yaml --write
sovrium import ./zaps/ --from zapier --config app.yaml --write
```

Use `Zapfile.json` from **Settings › Data management › Export my data** (or its ZIP), the **Export Zaps** download, or a folder of one-Zap JSON files. There is no `zapier:` fetch. Every Zap lands disabled; the report says which were on. A Zapier Tables table imports from its CSV: see [Migrating From Google Sheets and Zapier Tables](/en/docs/cli-import-sheets). What every automation becomes is on [Migrating Automations](/en/docs/cli-import-automations).

## What maps

- Catch Hook becomes a `webhook` trigger. Schedule becomes `cron` when the export states its time.
- Paths run every matching path; a Filter stops the run.
- References: `{{<step id>__<field>}}` becomes `{{trigger.data.<field>}}` or `{{<step>.result.<field>}}`.
- App steps: Slack, HubSpot, Gmail, Outlook, Google Drive, Dropbox, Mailjet and Google Sheets (`append-sheet-values`) become connection calls; a Salesforce find becomes a SOQL query; pdfFiller an `http/request`.
- Built-ins: Looping becomes `loop/each`, Webhooks `http/request`, Delay `delay/wait`, Code a stub.
- Reconnect each app, setting the variables the report lists.

## Constraints

- TODOs: a Schedule without stated time, an Airtable record trigger or step, a call to another Zap, a Salesforce record creation, a Google Docs template (`document/generateDocx`), mixed AND/OR rules, Formatter steps without an exact equivalent, unmapped steps.
- A Form or Airtable trigger whose form or table is not imported in the same run is a TODO.
- Started by hand, with a TODO: a Gmail search trigger (rebuild as `cron`), a Chrome-extension Zap. A Mailparser email trigger becomes a `webhook` to point Mailparser at.
- One-Zap API files carry no step inputs. Steps still map and Paths keep their branches; inputs are reported missing and required ones become `{{todo.<name>}}`. A step or trigger naming no app is kept with a TODO.
- Nothing is dropped silently: an empty file, a non-Zap entry and a Zap with no step each get a report line.

## Prove it live

The report lists every Zap as a disabled automation, those that were on in Zapier named first, with the variables to set.
