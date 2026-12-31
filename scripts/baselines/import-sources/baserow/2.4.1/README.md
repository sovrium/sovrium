# Baserow 2.4.1 — import source contract

Pins what `sovrium import` reads from Baserow (Cloud at `https://api.baserow.io` or any
self-hosted instance), at the current release **2.4.1** (git tag of 2026-10-13; the public
OpenAPI at `https://api.baserow.io/api/schema.json` reports `2.4.1` on 2026-10-19).

Kinds: **tables** and **automations**.

Two inputs, and the folder pins both:

- **Fetch (online)** — the REST API, read-only, with a **database token**
  (`Authorization: Token <token>`): `GET /api/database/tables/all-tables/`,
  `GET /api/database/fields/table/{table_id}/`,
  `GET /api/database/rows/table/{table_id}/?user_field_names=true&page=&size=` (page/size,
  `count,next,previous,results`). A database token reads rows only: no views, no
  automations. Samples: `samples/list-*.real.json` (sandbox captures; the fake server answers from them).
- **File (offline, preferred)** — the **workspace export ZIP** ("Export data" on a workspace,
  or `POST /api/workspaces/{id}/export/async/` with a JWT): `manifest.json`,
  `manifest_signature.json`, one JSON per application (`database__…json`,
  `automation__…json`, `dashboard__…json`, `builder__…json`) and every user file at the ZIP
  root. It carries tables, fields, views, rows, files AND automation workflows. Samples:
  `samples/export-zip/`.

Every fact, with its verdict and source: [`facts.md`](facts.md).

Real captures (2026-10-20, `sovrium-fixture-baserow` sandbox): `samples/export-zip-real/` holds the
JSON members of a real workspace export ZIP (database member's emails scrubbed), and
`samples/*.real.json` the REST reads. The synthetic ZIP members stay for the automation and
manifest shapes the specs were written against.

Page contracts: None: this vendor has no page contract.
