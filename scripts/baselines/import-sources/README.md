# Import source contracts

Pinned API and data contracts of every source `sovrium import` reads (the migration import,
ADR-022 A14 once signed). Each fetcher and adapter is tested against the folder of the source it
targets, never against a format remembered from memory, and **no E2E test ever calls a real
vendor API**: the fake vendor server (`specs/fixtures/import-vendor-server.ts`) serves the samples
pinned here.

**Page and layout formats are NOT here.** Webflow site-export ZIPs, Retool classic apps, Notion
page exports and Airtable Interfaces are the pages programme's contracts, under
[`../design-system-adapters/`](../design-system-adapters/README.md). A folder here that shares a
vendor with one there links to it from its `README.md` and its `facts.md` and never copies a file
or re-states a fact it already holds.

## Layout

```
<tool>/<version>/
  manifest.json   provenance: sources, retrieval date, what the folder pins, the kinds it serves,
                  the page-contract folder it shares a vendor with, the sandbox account that would
                  replace its synthetic samples, how to re-pull, the bytes + sha256 of every other
                  file, and the routes the fake vendor server answers from it
  README.md       what the folder is for, and the cross-link to the page-contract folder
  facts.md        one row per format fact: VERIFIED, UNVERIFIED or DISPROVED, with its source
  samples/        representative payloads, in the vendor's exact response envelope
  reference/      (optional) upstream files kept under an open licence, never its documentation
```

`<version>` is the vendor's API version where it has one in the request (`notion/2025-09-03`),
otherwise the retrieval date (`airtable/2026-10-19`). A vendor changing its format is a NEW
folder, added with the adapter work that targets it.

| Folder | Kind | Pins |
| --- | --- | --- |
| `airtable/` | tables, forms | Meta API schema, listRecords, rate limits, expiring attachment URLs, form views; automations and interfaces as never importable |
| `notion/` | tables | API 2025-09-03 data sources, query pagination, formula and rollup config, expiring file URLs |
| `notion-automations/` | automations | the probe: is any readable surface there |
| `google-sheets/` | tables | Sheets API v4 `spreadsheets.get` with grid data, formats and data validation |
| `csv-xlsx/` | tables | CSV dialect facts and XLSX structure the type inference reads |
| `baserow/` | tables, automations | REST fields and rows, and the workspace export ZIP layout |
| `retool-database/` | tables | the Postgres `information_schema` rows and `pg_dump` shape it exposes |
| `webflow-cms/` | tables | Data API v2 collections and items, and the collection CSV |
| `zapier-tables/` | tables | the CSV export |
| `zite/` | tables | the Zite Database REST API: database, tables, fields and offset-paginated records |
| `n8n/` | automations | workflow JSON and the public REST API |
| `make/` | automations | scenario blueprint, routers and filters, the blueprint endpoint |
| `zapier/` | automations | the account JSON export and `Zapfile.json` |
| `retool-workflows/` | automations | the "Export to JSON" file |
| `webflow/` | automations | the `form_submission` site webhook |
| `typeform/`, `jotform/`, `google-forms/`, `tally/`, `fillout/`, `microsoft-forms/` | forms | form definitions, logic, and responses |

## Rules

- **Every file has a manifest row** with an `origin`: `upstream-verbatim` (downloaded byte for
  byte), `transcribed` (copied from a vendor document by hand), `derived` (an upstream example
  minimally changed, the change named), `authored` (written here: README, facts) or `synthetic`
  (a payload built here to match a documented shape, because no official example exists or because its
  licence does not let us copy it) or
  `captured` (a real export file or API response taken from a sandbox account, then scrubbed:
  the row's `what` names every value the scrub replaced).
- **A vendor's text needs a licence to be here.** The first three origins are somebody's own text, so
  their row states the `licence` that lets us redistribute it and the `licenceNotice` that carries
  its terms; the gate refuses a row without them. A documentation page, help article or example
  payload with no such licence is never copied: `facts.md` says what it establishes, in our words,
  and cites its URL.
- **A synthetic sample says so in its name**: `samples/<name>.synthetic.json`, and a sandbox
  capture says so in its: `samples/<name>.real.json`. The gate holds each origin and its name
  together, both ways, so a synthetic payload can never pass for a vendor's, and a capture is
  never confused with a documentation example.
- **A capture is scrubbed before it is pinned**: no token, cookie, signed URL query string,
  account or workspace id a sample does not need, no id that opens a form, a page or a file without
  signing in, and no real person's name or address; data is `example.com` only. An id only the
  sandbox account can use (a table, a field, a scenario) may stay. Captures come from `sovrium-fixture-*` sandboxes.
- **Every `facts.md` fact row** (`| a1 | … | VERIFIED | … |`) carries exactly one verdict and a
  source (a URL, or a path to a pinned file).
- **Never edit a pinned file.** `Import Source Contract Drift`
  (`scripts/drift/check-import-source-contract-drift.ts`, `--skip-import-source-contract-drift`)
  holds every file to its manifest row. A re-pull rewrites the folder's manifest rows in the same
  commit; replacing a synthetic sample with a real capture is a re-pull.
- **The fake server reads the manifests.** A `fake.routes[]` row names a method, a path template
  (`{param}` segments), the sample it answers with, and optionally how that sample's list is
  paginated (`fake.routes[].paginate`, vocabulary in the fake server's header). `appendSamples`
  joins captures taken page by page into one paginated list, `fake.errorSamples` gives the
  vendor's documented error bodies by status, and a literal path segment (a table id) wins over
  a `{param}` template that also matches. A route's `behaviour` (closed set, `BEHAVIOUR_KINDS` in the gate)
  reproduces a vendor answer that depends on the request: Google's `ranges` and `fields`, and
  Notion's `created_time`-windowed, capped query. Tool paths are
  served under `/<tool>/…`, so one server answers every vendor.
- This directory is excluded from Prettier: a formatter rewriting a sample would read as a
  changed contract.
