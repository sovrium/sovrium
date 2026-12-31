# Airtable import source (retrieved 2026-10-19)

Pins what `sovrium import fetch airtable://<baseId>` may read from Airtable, and what it cannot.

**Kinds served:** tables (schema + records), forms (form views, metadata only).

**Fetch surface:** the REST Web API at `https://api.airtable.com`, authenticated with
`Authorization: Bearer <personal access token>` (scopes `schema.bases:read`, `data.records:read`):

- `GET /v0/meta/bases/{baseId}/tables` — tables, fields (type + options, formula text included), views (id, name, type)
- `GET /v0/{baseId}/{tableIdOrName}` — records, `pageSize` max 100, opaque `offset` cursor
- `GET /v0/meta/bases/{baseId}/views/{viewId}` — one view's metadata (scope `workspacesAndBases:read`)

There is no base export file, so there is no offline input.

**New since the plan was drafted:** Airtable's official remote MCP server (`https://mcp.airtable.com/mcp`,
same PAT) lists and reads **automations** (`list_automations`, `get_automation`), **interface pages**
(`list_pages_for_base`) and **interface form pages** (`get_form_schema`). Its tool OUTPUT shapes are
not documented, so nothing here pins them; see `facts.md` section f and the verdict.

Files: `facts.md` (every fact with its verdict), `samples/` (Web API envelopes: sandbox
captures, and synthetic ones).

Real captures (`samples/*.real.json`, 2026-10-20) come from the `sovrium-fixture-airtable` sandbox base:
the schema, two record pages, the string cell format, the linked table, a form view's metadata
and a 429. The fake server answers from them: the real schema and form-view metadata, the Projects
table (`tbl6qet4MAKNvodU2`, real pages 1 and 2 joined into one paginated list) and the Clients table
(`tblI5um7MIlUpD4k5`), with the real 429 body. Any other table id falls back to the synthetic
all-types records; a literal table id always wins over that template.

**Page contracts:** [`../../../design-system-adapters/airtable-interfaces/2026-10-19/`](../../../design-system-adapters/airtable-interfaces/2026-10-19/facts.md)
(Interfaces as a page source: deferred; that folder's fact b covers only the REST metadata API, and
section f here records the MCP surface it did not examine).
