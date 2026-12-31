# Migrate from Zapier to Sovrium

> Leave Zapier for a self-hosted Sovrium app: import your Zapier Tables and your Zaps with `sovrium import`, finish what the report lists, then switch the automations on one at a time.

Use when the person asks: "move my Zaps here", "import my Zapier Tables", "run my Zapier automations on my own server".

## Operation

No operation ships for this yet: run `sovrium import` as below. It converts each Zapier Tables table from its CSV download, and every Zap into a disabled Sovrium automation, with a list of what to finish.

## 1. Import your Zapier Tables

Open the table, then its menu, then **Download**. Show every field and clear every filter first: a download holds only what the table showed.

```bash
sovrium import ./customers.csv --config app.yaml                  # preview
sovrium import ./customers.csv --config app.yaml --write --apply  # write, then seed
```

Each record keeps its Zapier id and creation time, and each column is typed from its values. Import each table the same way, then turn the linked-record columns that matter into relationship fields. **Migrating From Google Sheets and Zapier Tables** has the details.

## 2. Import your Zaps

In Zapier, open **Settings › Data management** and choose **Export my data**. Zapier emails a ZIP holding every Zap. The Zaps list's **Export Zaps** download, or a folder of one-Zap JSON files, works too.

```bash
sovrium import ./zapier-export.zip --config app.yaml            # preview
sovrium import ./zapier-export.zip --config app.yaml --write    # write
```

Every Zap becomes an automation with `enabled: false`, named after the Zap. **What Each Zapier Step Becomes** lists the conversions.

## 3. Finish each automation

Work through the TODO list, automation by automation: set the variables the report names, to reconnect each app; rewrite code stubs, and fill what the stubs quote. A finished automation reads like one you wrote:

```yaml
env:
  - key: NOTIFY_ON_NEW_LEAD_POST_TO_WEBHOOK_URL
tables:
  - name: leads
    fields: [{ id: 1, name: email, type: email }]
automations:
  - name: notify-on-new-lead
    enabled: false
    trigger: { type: record, table: leads, events: [create] }
    actions:
      - type: http
        operator: request
        name: post_to_webhook
        props:
          method: POST
          url: $env.NOTIFY_ON_NEW_LEAD_POST_TO_WEBHOOK_URL
          body: { email: '{{trigger.data.email}}' }
```

## Constraints

- A linked-record column is kept as the text the download holds, not as a link: the download holds one table.
- Hidden fields and filtered-out records are not in a Zapier Tables download.
- A date Zapier Tables wrote in its display format with a two-digit year is read month first, in the 2000s.
- Replace each `{{todo.<name>}}` placeholder: `sovrium validate` refuses an enabled automation that still has one.
- A Catch Hook gets a new address as a Sovrium `webhook` trigger: point its callers at it.
- Connections: Zapier's export carries no credentials, so each app is reconnected in Sovrium.
- Zapier Interfaces have no import.

## Prove it live

Run `sovrium start app.yaml`, set `enabled: true` on one automation, run it beside the Zap for a while, and check runs under `/_admin/runs`. Then turn the Zap off, so no event is handled twice.
