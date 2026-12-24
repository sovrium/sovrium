# Converting an Import

> `sovrium import <snapshot | file>` turns a snapshot or an export file into config entries and seed files, offline, with no AI, previewed before anything is written.

Use when the person asks: "import this CSV into my app", "show me what the import would do first", "import it again without overwriting my tables", "the import says the name is taken".

## Operation

```bash
sovrium import ./contacts.csv --config app.yaml                         # preview
sovrium import ./contacts.csv --config app.yaml --write                 # write
sovrium import ./contacts.csv --config app.yaml --write --apply         # write, then seed
sovrium import .sovrium-imports/crm --config app.yaml --prefix crm_ --only tables,data
```

It reads a snapshot or an export file: a CSV or XLSX, a Zapier Tables or Webflow collection CSV, an n8n export, a Make blueprint, a Zapier Zap export (`Zapfile.json`, its ZIP, or a folder), a Retool workflow's JSON, a Baserow workspace ZIP, a Typeform, Tally, Fillout or Google Forms definition, or a Microsoft Forms workbook. The same input always gives the same bytes.

## What lands where

- Tables become `tables[]` entries with a unique `source_id` field holding the source id.
- Records go to `seed/import/<table>.yaml`, or `.jsonl` above 5,000 records, added to `.gitignore`. Links are written `@<table>.<id>`.
- Attachments go to `seed/import/assets/<sha256>/<filename>`, written `@asset:<sha256>/<filename>`.
- Collaborators become `user` fields (`@user:<email>`) and `unclaimed` accounts in `seed/import/users.yaml`, claimed later by password reset or invitation. Declare `auth` first: without it, collaborators stay email addresses.
- Creation dates and autonumbers keep the source's values.
- Automations become `automations[]` entries, every one disabled until you review it.
- Forms become `forms[]` entries writing to `<form>_responses`.

## Constraints

- A dry run is the default; `--write` writes. The migrated config is validated before anything is written.
- The tool is detected from the input; `--from <tool>` settles it.
- Nothing is overwritten. `--prefix crm_` imports under new names (the table `crm_contacts`, the automation `crm-weekly-digest`). Re-running an identical import changes nothing.
- A TypeScript config is never edited: `--write` writes one sidecar per entry (`tables/<name>.table.json`…) and prints the imports to add.
- `--only tables,data,automations,forms` (plus `auth` and `buckets` for Supabase) restricts the conversion. `--only data` leaves the config untouched.
- Refused: `--write` or `--apply` with `--dry-run`.
- Refused: an input matching no tool, or two. Pass `--from`.
- Refused: a name your config already holds, unless the entry is identical. Use `--prefix`.
- Refused: a config that would not validate, with `sovrium validate`'s finding.
- A column named `source_id` becomes `source_source_id`. A column named `id`, `created_at`, `updated_at`, `deleted_at`, `created_by`, `updated_by` or `deleted_by` becomes `source_<name>`, unless it is the matching authorship field of an app with accounts.

## Constraints on credentials

- A URL that is a credential never reaches the config: one holding a user name or password, a query with `token`, `key`, `secret`, `sig`, `signature`, `api_key`, `apikey` or `access_token`, or a Zapier, Make, Slack or n8n inbound webhook. The step reads it from `$env.<NAME>`, declared in `env[]`: set the variable before switching the automation on.
- Credential headers (`Authorization`, `Cookie`, `X-API-Key`, `X-Auth-Token` and the like), passwords, keys and tokens in unmapped steps or kept code read `[credential removed]`. The report counts them, never shows them.

## Prove it live

The preview prints the report and writes nothing; after `--write`, `sovrium validate app.yaml` passes and `seed/import/` holds one file per table.
