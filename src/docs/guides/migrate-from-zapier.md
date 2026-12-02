# Migrate from Zapier to Sovrium

> Leave Zapier for a self-hosted Sovrium app: import your Zapier Tables and your Zaps with `sovrium import`, finish what the report lists, then switch the automations on one at a time.

`sovrium import` converts a Zapier account: each Zapier Tables table from its CSV download, and every Zap into a disabled Sovrium automation, with a list of what to finish.

## 1. Import your Zapier Tables

Open the table, then its menu, then **Download**. Show every field and clear every filter first: a download holds only what the table showed.

```bash
sovrium import ./customers.csv --config app.yaml                  # preview
sovrium import ./customers.csv --config app.yaml --write --apply  # write, then seed
```

Each record keeps its Zapier id and creation time, and each column is typed from its values. The report says what it could not keep:

```text
Simplified or left out (3):
  customers linked records: Zapier Tables writes a linked record as its display text, and the download holds one table: a linked-record column is kept as that text, not as a link.
  customers hidden fields and filtered records: A Zapier Tables download holds only the fields and records the table showed when it was downloaded; hidden fields and filtered-out records are not in it.
  customers.Signed up: Zapier Tables wrote this date in its display format with a two-digit year; it was read month first, in the 2000s.
```

Import each table the same way, then turn the linked-record columns that matter into relationship fields. The details are in [Migrating Tables and Records](/en/docs/cli-import-tables).

## 2. Import your Zaps

In Zapier, open **Settings**, then **Data management**, and choose **Export my data**. Zapier emails a ZIP holding every Zap. The Zaps list's **Export Zaps** download, or a folder of one-Zap JSON files, works too.

```bash
sovrium import ./zapier-export.zip --config app.yaml            # preview
sovrium import ./zapier-export.zip --config app.yaml --write    # write
```

Every Zap becomes an automation with `enabled: false`, named after the Zap. What converts:

| Zapier                                  | Sovrium                                                                  |
| --------------------------------------- | ------------------------------------------------------------------------ |
| Trigger: Catch Hook                     | a `webhook` trigger                                                      |
| Trigger: Schedule                       | a `cron` trigger, when the export states its time and day                |
| Trigger: Typeform                       | a `webhook` trigger you point Typeform at                                |
| Trigger: Airtable new or updated record | a TODO naming the table, until it is a `record` trigger on your table    |
| Paths                                   | a `path/branch` running every path whose rules match                     |
| Filter                                  | a `filter/continue`                                                      |
| Webhooks by Zapier                      | an `http/request`; a catch-hook address moves to an environment variable |
| Delay                                   | a `delay/wait`                                                           |
| Code by Zapier                          | a TypeScript stub keeping the code as comments                           |
| Slack, HubSpot, Gmail                   | a connection and a `connection/call` step                                |
| `{{1__email}}` mapping                  | `{{trigger.data.email}}`, or `{{<step>.result.email}}` for a later step  |

Steps with no exact equivalent, such as Airtable record or Formatter steps, are TODOs. A required input a step does not give becomes a `{{todo.<name>}}` placeholder. The full rules are in [Migrating Automations](/en/docs/cli-import-automations).

:::details Which connection an app step lands on

- **The library's own**, when it holds the app (Dropbox, Mailjet, Typeform, Jotform and Webflow included).
- **One written from the vendor's documented endpoints**, when the import knows the app.
- **A bearer connection** otherwise, with an `http/request` whose address you fill in.
- **A one-Zap file read from Zapier's API** carries no step inputs: every input is a placeholder, and only a filter is kept as a stub.

:::

## 3. Finish each automation

Work through the TODO list, automation by automation:

- Set the variables the report names, to reconnect each app.
- Rewrite code stubs, and fill what the stubs quote.
- Replace each `{{todo.<name>}}` placeholder. `sovrium validate` refuses an enabled automation that still has one.

A finished automation reads like one you wrote:

```yaml
automations:
  - name: notify-on-new-lead
    enabled: false
    trigger:
      type: record
      table: leads
      events: [create]
    actions:
      - type: http
        operator: request
        name: post_to_webhook
        props:
          method: POST
          url: $env.NOTIFY_ON_NEW_LEAD_POST_TO_WEBHOOK_URL
          body:
            email: '{{trigger.data.email}}'
```

A Catch Hook gets a new address as a Sovrium `webhook` trigger: point its callers at it.

## 4. Switch the automations on one at a time

```bash
sovrium start app.yaml
```

Set `enabled: true` on one automation, run it beside the Zap for a while, and check runs under `/_admin/runs`. Then turn the Zap off, so no event is handled twice.

## What does not come across

- **Connections**: no Zapier export carries a credential, so each app is reconnected in Sovrium.
- **Zapier Interfaces** have no import.
