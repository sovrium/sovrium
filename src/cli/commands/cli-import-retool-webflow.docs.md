# Migrating From Retool Workflows and Webflow Form Webhooks

> Convert a Retool workflow's JSON export, or a Webflow site's form webhooks, into disabled Sovrium automations.

Use when the person asks: "import our Retool workflow", "move the Webflow form webhook to Sovrium", "my Webflow submissions arrive twice".

## Operation

```bash
sovrium import ./lead-intake.json --config app.yaml --write                    # a Retool workflow
sovrium import ./lead-intake.json --from retool-workflows --config app.yaml --write
export WEBFLOW_TOKEN=…
sovrium import fetch webflow:580e63e98c9a982ac9b8b741                           # form webhooks too
```

What every automation becomes is on [Migrating Automations](/en/docs/cli-import-automations).

## Retool Workflows

Retool's API returns no blocks, so use the editor's **•••** then **Export to JSON** file. It is recognised by shape, or named with `--from retool-workflows`.

- The start block becomes a `webhook` or `cron` trigger (with its time zone), else manual. Webhook wins over schedule.
- A Branch runs the first match, read from the conditions you wrote. Plain comparisons joined by `&&` alone or `||` alone translate.
- A REST request becomes `http/request`. A Loop becomes `loop/each`; a Response block becomes the webhook's reply body.
- References: `{{ lookup.data.email }}` becomes `{{lookup.result.email}}`.
- Code blocks become stubs.

## Constraints on Retool

- TODOs: any other Branch statement, an empty one included, other JavaScript inside braces, a Loop's per-item code, and a Response status.
- SQL and other resource queries: the export omits resources, so the report names each one to connect.
- Workflow blocks, AI blocks and other unmapped blocks are TODOs.

## Webflow form webhooks

With `sites:read`, the `webflow:<siteId>` fetch reads each `form_submission` webhook. It becomes a disabled automation triggered by the imported form, with one step sending each submission to the same address in Webflow's shape. The address moves to `$env.WEBFLOW_WEBHOOK_<FORM>_URL`.

- Once you switch it on, **delete the webhook in Webflow**, or each submission arrives twice.
- No `sites:read` scope: the report names it and imports the rest.
- A form not imported in the same run makes the trigger a TODO.
- Other webhook types and Logic are not imported: Webflow's Data API has no endpoint for Logic flows.
- A webhook added in the site settings may be missing from the API. Check that page too.

## Prove it live

The report lists each Retool workflow or Webflow webhook as a disabled automation and the variables to set before switching it on.
