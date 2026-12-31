# Zapier Tables (import source, tables)

Pins how a Zapier Tables table leaves Zapier. The plan assumed CSV only ("no public API"); that is
now only half true. Zapier documents the CSV download in its help center, and its open-beta
**Zapier SDK** (`@zapier/zapier-sdk`, documented at https://docs.zapier.com/sdk) exposes
`listTables`, `listTableFields` and `listTableRecords`. The SDK's HTTP routes are not documented as
a REST API; they were read from the vendor's published package (0.116.0) and are pinned here as
UNVERIFIED-by-docs, VERIFIED-by-code (`facts.md` b).

- **Kind**: tables.
- **Primary path (stable, documented)**: file only. The user downloads the table as CSV (visible
  fields and unfiltered records only, 50 MB cap) and the CSV goes through
  `../../csv-xlsx/2026-10-19/` with the inference notes in `facts.md` c.
- **Candidate fetch (open beta, undocumented routes)**:
  `GET https://sdkapi.zapier.com/api/v0/sdk/tables/api/v1/tables`,
  `GET .../tables/{tableId}/fields`, `POST .../tables/{tableId}/records/query`, with
  `Authorization: Bearer <token>` (a Zapier SDK token or client-credentials access token).
  Gives typed fields and linked-record ids, which the CSV cannot.
- **Samples**: `table-export.real.csv` (a real download, 2026-10-20), `table-export.synthetic.csv`
  (the guess it replaced, kept for the linked-record column the real one lacks), and `list-tables`, `list-fields`,
  `records-query` (`*.synthetic.json`) in the envelopes the SDK's own response schemas parse.
- **Fake server**: `manifest.json` `fake` serves the three SDK routes under `/zapier-tables/...`
  so the candidate fetch can be tested; drop it if the lead keeps Zapier Tables file-only.

Page contracts: None: this vendor has no page contract.
