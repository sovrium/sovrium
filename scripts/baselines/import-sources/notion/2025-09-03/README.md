# Notion import source, API version 2025-09-03 (retrieved 2026-10-19)

Pins what `sovrium import fetch notion://<databaseId>` may read from a Notion database: its data
sources' schemas and their rows.

**Kind served:** tables.

**Fetch surface:** the REST API at `https://api.notion.com`, with `Authorization: Bearer <token>`
(internal connection token or personal access token) and the REQUIRED header
`Notion-Version: 2025-09-03`:

- `GET /v1/databases/{database_id}` — the database CONTAINER, listing its `data_sources` (`id`, `name`)
- `GET /v1/data_sources/{data_source_id}` — one data source's `properties` (the schema; formula `expression`, rollup `function`)
- `POST /v1/data_sources/{data_source_id}/query` — rows, body `start_cursor` / `page_size` (max 100), at most 10,000 results per query
- `GET /v1/pages/{page_id}/properties/{property_id}` — full values of a relation, people, title or rich text property truncated at 25 references

The latest version is `2026-03-11` (renames `archived` to `in_trash`); `facts.md` a6 records why this
folder still pins 2025-09-03 and what a move would change.

**Offline input:** the "Markdown & CSV" export ZIP, already pinned by the pages programme (values
only, one view per database). `facts.md` section g links it rather than repeating it.

Files: `facts.md`, `samples/` (synthetic payloads built to the shape the reference documents for each
property type, and captures).

**Real captures (`samples/*.real.json`, 2026-10-20) come from the sandbox databases under
`sovrium-fixture-notion`; the fake server keeps the synthetic samples the import specs are written
against.

Page contracts:** [`../../../design-system-adapters/notion/2026-10-19/`](../../../design-system-adapters/notion/2026-10-19/facts.md)
(Notion pages from the export ZIP).
