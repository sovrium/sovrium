# What Each Zapier Step Becomes

> How `sovrium import` converts each Zapier trigger, step and field mapping into a Sovrium automation, and which connection an app step lands on.

Use when the person asks: "what happened to my Zapier filter", "why is this Zap step a TODO", "where did my Slack step go after the import", "how do I reconnect the apps of my Zaps".

## Operation

No operation ships for this yet: run the import, then edit the automations it writes.

```bash
sovrium import ./zapier-export.zip --config app.yaml --write
```

## What converts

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

## Constraints

- Steps with no exact equivalent (Airtable record, Formatter) are TODOs.
- A required input a step does not give becomes a `{{todo.<name>}}` placeholder.
- An app step lands on the library's own connection when it holds the app (Dropbox, Mailjet, Typeform, Jotform and Webflow included).
- Otherwise, on a connection written from the vendor's documented endpoints, when the import knows the app.
- Otherwise, on a bearer connection, with an `http/request` whose address you fill in.
- A one-Zap file read from Zapier's API carries no step inputs: every input is a placeholder, and only a filter is kept as a stub.

## Prove it live

The import's report lists each automation with its TODO count; `sovrium validate app.yaml` names every placeholder still open. **Migrating From Zapier** has the full rules.
