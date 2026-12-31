# Zite databases as an import source, snapshot 2026-10-20

Pins the **Zite Database REST API** (`https://tables.zite.com/api/v1`) that `sovrium import fetch zite:<databaseId>`
reads: the database with its tables and fields, each table's fields, and each table's records. Kinds: tables
(schema) and, through records, data.

- **Fetch surface**: `GET /bases/{databaseId}` (tables, fields, grid views), `GET /bases/{databaseId}/tables/{tableId}/fields`,
  `POST /bases/{databaseId}/tables/{tableId}/records/list` (offset + limit in the JSON body, `hasMore` and `total` in the answer).
  Auth: `Authorization: Bearer <api key>` from the workspace's Developer settings.
- **Primary source**: <https://developers.zite.com/llms.txt> and the pages it lists, retrieved 2026-10-20.
  They are Zite's text and are not copied here; `facts.md` cites them.
- **Samples**: every payload body is SYNTHETIC (named `.synthetic.`), built to the documented OpenAPI schemas, because no
  sandbox capture exists yet. Database `db_northwind_ops` with two
  linked tables, `Customers` and `Orders`, is what the import specs fetch.
- **Fake server**: served under `/zite/api/v1/…`; records are paginated by Zite's own offset scheme; 401 and 404 answer the
  documented `{ "error": { "code", "message" } }` bodies.

Page contracts: None: this vendor has no page contract.
