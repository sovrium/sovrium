# `sovrium import fetch`

> **Feature Area**: CLI — migrate an app out of another tool, stage one: the read-only fetch
> **Schema**: `src/domain/models/import/snapshot-manifest.ts` (the snapshot manifest), `src/domain/models/import/import-source.ts` (the sources and their default token variables)
> **E2E Specs**: `specs/cli/import/fetch.spec.ts`
> **Decision**: ADR-022 amendment A14, bounds 9, 10, 11 and 14; DEC-739, DEC-744 (Zite, read-only requests)
> **Contracts**: `scripts/baselines/import-sources/<tool>/<version>/` — what each tool's API really returns, served to the specs by a local fake vendor server
> **Siblings**: [tables](./tables.md), [data](./data.md), [automations](./automations.md), [forms](./forms.md)
> **Status**: `[x]` Complete

---

## Overview

`sovrium import` moves an app out of another tool in two stages, and this story is the first one.

```bash
sovrium import fetch airtable:appX9kQ2vLmN7                 # read the base, write a snapshot folder
sovrium import .sovrium-imports/airtable-2026-10-19T083000Z  # convert it, offline (the other stories)
sovrium import airtable:appX9kQ2vLmN7 --write --apply        # both, then seed
```

**`fetch` is the only step that touches the network.** It reads the source tool's documented read endpoints, read-only, with a token it takes from an environment variable, and writes a **snapshot folder**:

```
.sovrium-imports/airtable-2026-10-19T083000Z/
  snapshot.json            the tool, its API version, when, which ids, a SHA-256 per file, the page cursors
  raw/…                    what the API returned, page by page, untouched
  assets/<sha256>.<ext>    attachments, downloaded now because their URLs expire (Airtable: 2 h, Notion: 1 h)
```

The conversion reads that folder and nothing else, so the same snapshot always converts to the same bytes. A team rehearses the migration on a snapshot and cuts over later from the same folder.

### Sources and their tokens

| Source URI                     | Tool            | Token read from (default)          |
| ------------------------------ | --------------- | ---------------------------------- |
| `airtable:<baseId>`            | Airtable        | `AIRTABLE_TOKEN`                   |
| `notion:<databaseId>`          | Notion          | `NOTION_TOKEN`                     |
| `sheets:<spreadsheetId>`       | Google Sheets   | `GOOGLE_TOKEN`                     |
| `baserow:<host>#<databaseId>`  | Baserow         | `BASEROW_TOKEN`                    |
| `retool-db:$env.RETOOL_DB_URL` | Retool Database | `RETOOL_DB_URL` (a connection URL) |
| `webflow:<siteId>`             | Webflow CMS     | `WEBFLOW_TOKEN`                    |
| `zite:<databaseId>`            | Zite databases  | `ZITE_TOKEN`                       |
| `n8n:<host>`                   | n8n             | `N8N_API_KEY`                      |
| `make:<region>/<teamId>`       | Make            | `MAKE_TOKEN`                       |
| `typeform:<formId>`            | Typeform        | `TYPEFORM_TOKEN`                   |
| `jotform:<formId>`             | Jotform         | `JOTFORM_API_KEY`                  |
| `gforms:<formId>`              | Google Forms    | `GOOGLE_TOKEN`                     |
| `tally:<formId>`               | Tally           | `TALLY_TOKEN`                      |
| `fillout:<formId>`             | Fillout         | `FILLOUT_TOKEN`                    |

**Zite** databases (tables and records) are read through the Zite Database API at `https://tables.zite.com/api/v1` with a bearer key from `ZITE_TOKEN` (`-014`). Zite keys are full-access, the API allows 30 requests a second per database and a query returns at most 2,000 rows, so the fetcher paginates within that cap and reads tables, fields and records only, never the SQL endpoint or webhooks. Zite forms come through the Fillout source; Zite apps and workflows are code with no export, and are not importable.

`--token-env <VAR>` names another variable. Zapier has a read API for Zap definitions, but it needs an App Directory OAuth client, so there is no fetcher for it: a Zapier migration reads the `Zapfile.json` that "Export my data" gives on every plan. CSV, XLSX, Zapier Tables, Retool Workflows, Retool classic and Microsoft Forms have no read API a migration can use: their export file is handed to `sovrium import` directly, and is the snapshot. Pages are never fetched: a page source is always an export file.

### The bounds, each one a criterion

- **The token lives in the environment and nowhere else** (`-002`, `-003`, `-004`). It is never written to the snapshot, the config, a seed file, the report or a log line, and a `--token <value>` flag does not exist: a token on a command line lands in shell history and in every process listing.
- **The snapshot is gitignored and never inside the instance's data** (`-005`, `-006`). It defaults to `.sovrium-imports/<tool>-<timestamp>/`, a sibling of `.sovrium/`, and `fetch` adds `.sovrium-imports/` to the project `.gitignore`. `--out` overrides the location, except into the instance's data directory.
- **A database source is a token too** (`-012`). Retool Database is read over Postgres; its connection URL is read from the environment and recorded in the manifest as `$env.RETOOL_DB_URL`, never by value. It reads `information_schema` and `COPY`s each table out inside a read-only transaction; it never runs `pg_dump`.
- **It honours the source's limits** (`-007`, `-008`). Each request has a timeout; a `429` is retried after its `Retry-After` delay; a large base is resumable from the page cursors `snapshot.json` records, because Airtable locks a base for 30 seconds after a `429` and a Notion query stops at 10,000 rows: the Notion fetcher checks each page's `request_status` and, when the cap is reached, windows its queries by `created_time`.
- **It reads, and only reads** (`-013`). Every request is a `GET`, except the few read queries a vendor only answers on `POST` (a Notion database or data-source query, an Airtable `listRecords` query); it never sends a `PUT`, `PATCH` or `DELETE`, never writes, deletes or triggers anything in the source tool, never registers a webhook there, and never runs on a schedule. This rests on the fetcher, not on the token: several tools hand out keys that can write whatever scope they claim (a Jotform "read access" key accepts writes, and Tally and Zite keys are full access), so the fetcher's own request list is the only read-only guarantee there is.
- **Only the CLI.** There is no upload route, no console screen, no desktop wizard and no MCP tool for it.

### Inspiration

- **Baserow, NocoDB and Teable** import an Airtable base through its API with a pasted token, and all three hold the token in their database afterwards; a migration that ends holding nothing is the line this story draws.
- **`pg_dump`** separates taking a dump from restoring it, which is what makes a restore rehearsable.
- **The `gh` CLI** reads its token from `GH_TOKEN` and never echoes it.

---

## US-CLI-IMPORT-FETCH: Take a Read-Only Snapshot of the Tool I Am Leaving

**As a** developer moving an app out of Airtable, Notion, n8n, Make or a form builder,
**I want to** read everything the tool's API exposes into a local folder with one command and a token from my environment,
**so that** the conversion can run offline and repeatably, and nothing keeps a connection to the old tool afterwards.

### Configuration

```bash
export AIRTABLE_TOKEN=pat…                                   # never on the command line
sovrium import fetch airtable:appX9kQ2vLmN7                 # → .sovrium-imports/airtable-<timestamp>/
sovrium import fetch airtable:appX9kQ2vLmN7 --out ../crm-snapshot
sovrium import fetch notion:7d1e… --token-env NOTION_MIGRATION_TOKEN
sovrium import fetch airtable:appX9kQ2vLmN7 --skip-attachments --only tables
```

### Acceptance Criteria

| Spec ID              | Criterion                                                                                                                    | Status |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-IMPORT-FETCH-001 | Fetching an Airtable base writes a snapshot with its manifest, raw pages and downloaded attachments                          | ✅     |
| CLI-IMPORT-FETCH-002 | The token is read from the environment and never written to the snapshot or the output                                       | ✅     |
| CLI-IMPORT-FETCH-003 | A missing token variable is refused naming the variable, and nothing is written                                              | ✅     |
| CLI-IMPORT-FETCH-004 | A token passed as a command-line flag is refused, naming the environment variable to use                                     | ✅     |
| CLI-IMPORT-FETCH-005 | Without an out folder the snapshot lands under .sovrium-imports, which the fetch adds to .gitignore                          | ✅     |
| CLI-IMPORT-FETCH-006 | An out folder inside the instance data directory is refused                                                                  | ✅     |
| CLI-IMPORT-FETCH-007 | An interrupted fetch resumes from the cursors its manifest recorded                                                          | ✅     |
| CLI-IMPORT-FETCH-008 | A rate-limited response is retried after its Retry-After delay                                                               | ✅     |
| CLI-IMPORT-FETCH-009 | Skipping attachments fetches no file and records each attachment as skipped                                                  | ✅     |
| CLI-IMPORT-FETCH-010 | Fetching only tables reads the table schemas and no record                                                                   | ✅     |
| CLI-IMPORT-FETCH-011 | A source that is not a fetchable URI is refused, listing the accepted schemes                                                | ✅     |
| CLI-IMPORT-FETCH-012 | A Retool Database source reads its connection URL from the environment and records only the variable name                    | ✅     |
| CLI-IMPORT-FETCH-013 | Every request a fetch sends is a read, a GET or a read-only query, and never a write                                         | ✅     |
| CLI-IMPORT-FETCH-014 | Fetching a Zite database snapshots its tables and records with ZITE_TOKEN, reading only                                      | ✅     |
| CLI-IMPORT-FETCH-015 | An attachment whose redirect hop names a host that resolves to a private address is skipped, and the hop receives no request | ✅     |

### Regression Tests

| Spec ID                     | Workflow                                                                             | Status |
| --------------------------- | ------------------------------------------------------------------------------------ | ------ |
| CLI-IMPORT-FETCH-REGRESSION | A developer snapshots an Airtable base with a token from the environment and resumes | ✅     |

### Implementation References

- **Command**: `src/cli/commands/import/`, the `fetch` subcommand of the top-level verb `sovrium import`; its manual fragment is `src/cli/commands/cli-import.docs.md`.
- **Fetchers**: one per source under `src/infrastructure/`, each with `withFetchTimeout`, the egress retry schedule and `Retry-After`, and `validateOutboundUrl` on every attachment URL.
- **Manifest**: `ImportSnapshotManifestSchema`; `snapshot.json` is written last, after every file it hashes, so a manifest never names a file that is not there.
- **Default folder**: `defaultSnapshotFolder(tool, fetchedAt)` → `.sovrium-imports/<tool>-<timestamp>`.
- **Specs** run against the local fake vendor server (`specs/fixtures/import-vendor-server.ts`), never a real API. It serves `/<tool>/<vendor path>` from the contracts under `scripts/baselines/import-sources/<tool>/<version>/`, and the fetchers reach it through `SOVRIUM_IMPORT_FETCH_BASE_URL`, honoured for a loopback origin only because the vendor token is sent there.

---

## Coverage Summary

| User Story          | Title                                              | Spec Count        | Status   |
| ------------------- | -------------------------------------------------- | ----------------- | -------- |
| US-CLI-IMPORT-FETCH | Take a Read-Only Snapshot of the Tool I Am Leaving | 15 + 1 regression | Complete |
