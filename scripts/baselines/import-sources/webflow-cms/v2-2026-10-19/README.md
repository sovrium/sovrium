# Webflow CMS (Data API v2) — import source contract

Pins what `sovrium import` reads from a Webflow site's CMS: Collections become tables, their
items become rows. Version folder: Data API **v2** (the default version on
developers.webflow.com), read 2026-10-19.

Kind: **tables**.

- **Fetch (online)** — `https://api.webflow.com`, `Authorization: Bearer <token>` (a site
  token or an OAuth Data Client token with scope `cms:read`):
  `GET /v2/sites/{site_id}/collections`, `GET /v2/collections/{collection_id}` (the fields),
  `GET /v2/collections/{collection_id}/items?offset=&limit=` (staged items, `limit` max 100,
  `pagination: {limit, offset, total}`). 60 or 120 requests per minute by plan; a 429 carries
  `Retry-After`.
- **File (offline)** — the per-Collection CSV export ("Export" in the CMS panel). It loses
  the field TYPES and turns references into slugs, so it is the fallback.

Every fact with its verdict and source: [`facts.md`](facts.md).

Page contracts: [`../../../design-system-adapters/webflow/2.2.2/`](../../../design-system-adapters/webflow/2.2.2/facts.md)
— the code-export ZIP, which holds no CMS data (its rows c3 and f1–f5 are linked from
`facts.md`, not repeated).
