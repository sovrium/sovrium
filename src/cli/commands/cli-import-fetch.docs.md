# Fetching a Snapshot

> `sovrium import fetch` reads another tool's API once, read-only, and writes a snapshot folder the conversion reads offline.

Use when the person asks: "connect to my Airtable and pull everything", "where do I put the API token?", "the fetch stopped halfway", "download the files too".

## Operation

```bash
export NOTION_TOKEN=ntn_…
sovrium import fetch notion:7d1e2f3a4b5c4d6e8f90a1b2c3d4e5f6 --out .sovrium-imports/crm
sovrium import fetch airtable:appX9kQ2vLmN7 --token-env CRM_AIRTABLE_TOKEN --skip-attachments
```

It is the only step that uses the network. `--skip-attachments` downloads no file; `--only tables` reads the schema only.

## Source URIs for data

| Source URI                      | Reads                | Token in          |
| ------------------------------- | -------------------- | ----------------- |
| `airtable:<baseId>`             | a base               | `AIRTABLE_TOKEN`  |
| `notion:<databaseId>`           | a database           | `NOTION_TOKEN`    |
| `sheets:<spreadsheetId>`        | a spreadsheet        | `GOOGLE_TOKEN`    |
| `baserow:<instance URL>#<dbId>` | a database           | `BASEROW_TOKEN`   |
| `retool-db:$env.RETOOL_DB_URL`  | a Retool Database    | `RETOOL_DB_URL`   |
| `supabase:$env.SUPABASE_DB_URL` | a project            | `SUPABASE_DB_URL` |
| `webflow:<siteId>`              | CMS, forms, webhooks | `WEBFLOW_TOKEN`   |
| `zite:<databaseId>`             | a database           | `ZITE_TOKEN`      |

`RETOOL_DB_URL` and `SUPABASE_DB_URL` hold the database's connection URL. Supabase files also need `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`.

## Source URIs for automations and forms

| Source URI                      | Reads             | Token in          |
| ------------------------------- | ----------------- | ----------------- |
| `n8n:<instance URL>`            | the workflows     | `N8N_API_KEY`     |
| `make:<zone>/<teamId>`          | the scenarios     | `MAKE_TOKEN`      |
| `typeform:[<host>/]<formId>`    | form, responses   | `TYPEFORM_TOKEN`  |
| `tally:<formId>`                | form, submissions | `TALLY_TOKEN`     |
| `fillout:[eu/]<formId>`         | form, submissions | `FILLOUT_TOKEN`   |
| `jotform:[eu/\|hipaa/]<formId>` | form, submissions | `JOTFORM_API_KEY` |
| `gforms:<formId>`               | form, responses   | `GOOGLE_TOKEN`    |

## Constraints

- The token comes from the environment only; `--token-env <VAR>` names another variable. It is never written or printed.
- The fetch only reads: `GET`, plus the read-only `POST` queries Notion and Zite use. The token is sent only to the source's own address.
- The snapshot goes to `.sovrium-imports/<tool>-<timestamp>/`, added to `.gitignore`, or to `--out`. It holds `snapshot.json` (tool, API version, date, a SHA-256 per file), `raw/` (the API's answers) and `assets/` (attachments, downloaded now because their links expire).
- A large source resumes: run the same command into the same folder after a stop. Requests time out and retry, and a `429` is waited out.
- A folder already holding a finished snapshot keeps it: fetch into a new folder for a fresh one.
- Refused: an unknown source URI, with the list of schemes; an export file, with the conversion command to run instead.
- Refused: a `--token` flag, without repeating the value.
- Refused: `--out` inside the data directory (`.sovrium/`, except under `.sovrium/import/`) or the static folder (`public/` or `SOVRIUM_PUBLIC_DIR`).
- Skipped: an attachment on a private, loopback or link-local address, directly or after one of its five redirects, unless `SOVRIUM_ALLOW_PRIVATE_OUTBOUND=1`.
- The conversion refuses an unfinished snapshot, or one whose files no longer match `snapshot.json`.

## Prove it live

The folder holds `snapshot.json`; `sovrium import <folder> --config app.yaml` previews it without the network.
