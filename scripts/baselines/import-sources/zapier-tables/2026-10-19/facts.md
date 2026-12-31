# Zapier Tables facts for the table import

Retrieved 2026-10-19.

Each row: `VERIFIED` (a pinned vendor page or the vendor's own published code states it),
`UNVERIFIED` (searched, not established from a primary source) or `DISPROVED`. "SDK 0.116.0" means
the npm package `@zapier/zapier-sdk@0.116.0` (published by Zapier, repository
`gitlab.com/zapier/zapier-sdk`), read from https://registry.npmjs.org/@zapier/zapier-sdk/-/zapier-sdk-0.116.0.tgz
(`dist/chunk-B3Q6BC55.mjs`) and its README https://cdn.jsdelivr.net/npm/@zapier/zapier-sdk@0.116.0/README.md .

## a. Is there a public API? (the matrix's warning row)

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| a1 | Matrix: "Zapier Tables: no public API". Zapier publishes an open-beta TypeScript SDK whose "Tables" section documents `listTables`, `getTable`, `listTableFields`, `listTableRecords`, `getTableRecord` (and create, update, delete variants) | DISPROVED | https://cdn.jsdelivr.net/npm/@zapier/zapier-sdk@0.116.0/README.md ("Tables" section) ; https://docs.zapier.com/sdk ("The Zapier SDK is now in open beta") |
| a2 | There is no documented Zapier Tables REST API: the SDK docs describe TypeScript methods, not HTTP routes, and Zapier community answers through 2025 say "There is no API available yet for Zapier Tables" | VERIFIED | https://docs.zapier.com/sdk (methods only) ; https://community.zapier.com/code-webhooks-52/zapier-tables-api-24296 (community) |
| a3 | The SDK is in open beta: every package is 0.x and "a minor release can contain a breaking change"; Enterprise accounts are off by default | VERIFIED | https://cdn.jsdelivr.net/npm/@zapier/zapier-sdk@0.116.0/README.md ("Stability") ; https://docs.zapier.com/sdk |
| a4 | The SDK is licensed under the Zapier Terms of Service (not open source): using it means agreeing to https://zapier.com/tos ; calling its HTTP routes directly is untested against those terms | VERIFIED | SDK 0.116.0 `LICENSE` file ; https://registry.npmjs.org/@zapier/zapier-sdk/-/zapier-sdk-0.116.0.tgz |
| a5 | Zapier's MCP server also exposes Tables actions (an AI-assistant route, not a data API) | UNVERIFIED | https://zapier.com/mcp/zapier-tables (search result only, not fetched) |

## b. SDK HTTP surface (read from the vendor code, not from docs)

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| b1 | Base: SDK paths under `/tables` resolve to `https://sdkapi.zapier.com/api/v0/sdk/tables/...` with the `Authorization` header | VERIFIED | SDK 0.116.0 `pathConfig["/tables"]` (`pathPrefix: "/api/v0/sdk/tables"`) and CHANGELOG entry e9da7e9 ; https://registry.npmjs.org/@zapier/zapier-sdk/-/zapier-sdk-0.116.0.tgz |
| b2 | Auth header value is `Bearer <token>`, or `JWT <token>` when the token is a JWT; tokens come from `zapier-sdk login` (browser), client credentials (`ZAPIER_CREDENTIALS_CLIENT_ID` / `_SECRET`) or a direct token (`ZAPIER_CREDENTIALS`) | VERIFIED | SDK 0.116.0 `getAuthorizationHeader` ; README "Authentication" ; https://docs.zapier.com/sdk |
| b3 | List tables: `GET /tables/api/v1/tables` with query `limit`, `offset` (the cursor), `ids`, `kind`, `q`, `owner_customuser_id`; response `{ "data": [Table], "links": { "next": url or null } }`; the next cursor is the `offset` (or `cursor`) query param of `links.next` | VERIFIED | SDK 0.116.0 `listTablesInternal`, `ListTablesApiResponseSchema`, `extractCursorFromUrl` ; `samples/list-tables.synthetic.json` |
| b4 | Table: `id` (26-char ULID), `name`, `description`, `created_at`, `edited_at`, `kind` (`table` or `virtual_table`), `owner_account_id`, `owner_user_id`, `owner_zapier_customuser_id`, `parent_table_id` | VERIFIED | SDK 0.116.0 `TableApiItemSchema` ; https://registry.npmjs.org/@zapier/zapier-sdk/-/zapier-sdk-0.116.0.tgz |
| b5 | List fields: `GET /tables/api/v1/tables/{tableId}/fields` (optional `trash`), response `{ "data": [Field] }`, unpaginated; Field `id` (number; the record-data key is `f<id>`), `type`, `name`, `options`, `config`, `deleted_at` | VERIFIED | SDK 0.116.0 `FieldApiItemSchema`, `ListTableFieldsApiResponseSchema`, `getFieldMapping` ; `samples/list-fields.synthetic.json` |
| b6 | List records: `POST /tables/api/v1/tables/{tableId}/records/query?allow_nested_queries=true` with JSON body `{ "limit", "filters": [{ key, operator, value }], "orders": [{ key, direction }], "cursor_query": { "query_type": "window", "start_cursor" } }`; response `{ "data": [Record], "meta": { "pagination": { start_cursor, end_cursor, has_more, has_less } } }`; next page when `has_more` and `end_cursor` | VERIFIED | SDK 0.116.0 `listTableRecordsPlugin`, `ListTableRecordsApiResponseSchema` ; `samples/records-query.synthetic.json` |
| b7 | Page size: `limit` at most 1000 records per page (SDK `pageSize` "max 1000"); SDK default page size 100 | VERIFIED | README `listTableRecords` parameters ; SDK 0.116.0 `DEFAULT_PAGE_SIZE = 100` ; https://registry.npmjs.org/@zapier/zapier-sdk/-/zapier-sdk-0.116.0.tgz |
| b8 | Record: `id` (ULID), `data` keyed by `f<fieldId>`, `created_at`, `edited_at`, `schema_revision_id`, `errors`, `deleted_at`; soft-deleted rows appear only with `trash=include` or `only` | VERIFIED | SDK 0.116.0 `RecordApiItemSchema`, `TrashSchema` ; https://registry.npmjs.org/@zapier/zapier-sdk/-/zapier-sdk-0.116.0.tgz |
| b9 | Field type vocabulary (API): `string`, `multiple_string`, `labeled_string`, `multiple_labeled_string`, `text`, `multiple_text`, `boolean`, `multiple_boolean`, `number`, `multiple_number`, `decimal`, `multiple_decimal`, `datetime`, `multiple_datetime`, `uuid`, `multiple_uuid`, `json`, `multiple_json`, `formula`, `button_trigger_zap`, `button_continue_zap`, `email`, `multiple_email`, `link`, `multiple_link`, `currency`, `phone_number`, `ai_formula`, `linked_record`, `multiple_linked_record` | VERIFIED | https://cdn.jsdelivr.net/npm/@zapier/zapier-sdk@0.116.0/README.md (`createTableFields`, `listTableFields`) |
| b10 | Nested value components: `labeled_string` and `ai_formula` have `value`; `link` has `link` and `text`; `linked_record` has `label` and `source` (the linked record's id). The exact JSON of each value (object vs array, other keys) | UNVERIFIED | key names VERIFIED from SDK 0.116.0 `NESTED_COMPONENTS`; value shapes in `samples/records-query.synthetic.json` are inferred from them, no example exists |
| b11 | Which UI type maps to which API type (Dropdown to `labeled_string`, Date & Time to `datetime`, AI Field to `ai_formula`) | UNVERIFIED | inferred from names; no vendor table maps them ; https://registry.npmjs.org/@zapier/zapier-sdk/-/zapier-sdk-0.116.0.tgz |
| b12 | 429: the SDK retries on 429 and parses a `Retry-After` header (seconds or HTTP date) when present; whether sdkapi sends it, and the body | UNVERIFIED | SDK 0.116.0 `parseRateLimitHeaders`, `ZapierRateLimitError` show the client handles it; no server documentation ; https://registry.npmjs.org/@zapier/zapier-sdk/-/zapier-sdk-0.116.0.tgz |
| b13 | Rate limits of the SDK API | UNVERIFIED | https://docs.zapier.com/sdk makes no rate-limit statement |

## c. CSV download (the documented path)

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| c1 | A table downloads as CSV from the table page: menu icon in the bottom toolbar, then Download | VERIFIED | https://help.zapier.com/hc/en-us/articles/27941112966541-Export-or-download-table-data |
| c2 | Matrix: "CSV (visible fields only)": the download "will contain all currently displayed records and fields", "but it will not include hidden fields or filtered records" | VERIFIED | https://help.zapier.com/hc/en-us/articles/27941112966541-Export-or-download-table-data |
| c3 | Matrix: "50 MB": "Data downloads are limited to 50MB" | VERIFIED | https://help.zapier.com/hc/en-us/articles/27941112966541-Export-or-download-table-data |
| c4 | The download is available on Free, Professional, Team and Enterprise plans | VERIFIED | https://help.zapier.com/hc/en-us/articles/27941112966541-Export-or-download-table-data |
| c5 | Matrix: "linked records resolved by display text": the CSV writes a linked record as its display-field text (multiple links comma-separated), not as a record id | UNVERIFIED | the export article does not say; searched help center and community 2026-10-19; `samples/table-export.synthetic.csv` column Company assumes display text |
| c6 | CSV dialect: comma, `"` quoting with doubled quotes, CRLF row ends but a bare LF kept inside a quoted multi-line cell, UTF-8 without BOM, a final CRLF; booleans `True`/`False`, numbers always with a decimal (`12.0`, `9.0`), dates in the field's DISPLAY format (`10/01/26`, two-digit year, month first) not ISO, empty cells empty | VERIFIED | `samples/table-export.real.csv` (captured 2026-10-20) |
| c7 | The CSV starts with three system columns, `tables_record_id` (26-character ULID), `tables_created_at` and `tables_updated_at` (ISO 8601 with microseconds and `+00:00`), before the user fields in display order | VERIFIED | `samples/table-export.real.csv` |
| c8 | The UI download is an async job: `POST /api/v1/tables/{tableId}/export/csv` then `GET .../export/csv/{jobId}` answers `{data: {job_id, status, url}, meta}` and the CSV is fetched from `url` (same host); no Blob is built in the page | VERIFIED | read in the page's network log and captured as `samples/table-export.real.csv`, 2026-10-20 |
| c9 | A CSV import infers field types (text, email, date, number, checkbox) and the preview ROUNDS a decimal in a number field for display (49.90 shown as 50) while the stored value keeps 49.9 | VERIFIED | `samples/table-export.real.csv` (Price column) |

## d. Field types (UI vocabulary) and limits

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| d1 | UI field types: AI Field, Button, Checkbox, Currency, Date & Time, Dropdown, Email, JSON, Link, Linked record, Long text, Number, Text, Phone number; AI Field and Linked record need a paid plan | VERIFIED | https://help.zapier.com/hc/en-us/articles/9775472454157 |
| d2 | Limits: Text 255 characters, Long text 10,000, Link 2,048, Number 7 decimal digits | VERIFIED | https://help.zapier.com/hc/en-us/articles/9775472454157 , https://help.zapier.com/hc/en-us/articles/15721386410765-Zapier-Tables-usage-limits |
| d3 | Dropdown options are typed in or sourced from another table | VERIFIED | https://help.zapier.com/hc/en-us/articles/9775472454157 |
| d4 | Linked record: shows a display field of the linked table (Email, Number, Phone number or Text); single by default, multiple via a checkbox; Zaps pass multiple values comma-separated and match either the ID or the label | VERIFIED | https://help.zapier.com/hc/en-us/articles/29621241506061 |
| d5 | Records-per-table limits depend on the plan; the help page gives no numbers | VERIFIED | https://help.zapier.com/hc/en-us/articles/15721386410765-Zapier-Tables-usage-limits |
| d6 | Plan numbers (2,500 records Free, 100,000 Professional, 500,000 Team, 100 fields per table) | UNVERIFIED | pricing page seen in search results only (https://zapier.com/pricing), and community reports a 2025 change to per-account caps (https://community.zapier.com/general-discussion-13/tables-and-the-new-pricing-plan-51683) |

## e. Import into Zapier Tables (context: the reverse direction)

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| e1 | Zapier Tables imports only comma-delimited, UTF-8 CSV files under 50 MB, within the plan's record and field limits | VERIFIED | https://help.zapier.com/hc/en-us/articles/19693186435853 |

## f. Attachments

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| f1 | Zapier Tables has no file or attachment field type in either vocabulary, so there are no expiring file URLs | VERIFIED | d1 and b9 ; https://registry.npmjs.org/@zapier/zapier-sdk/-/zapier-sdk-0.116.0.tgz |

## Verdict for the plan

Feasible as planned in its file-only form: CSV download, types inferred, linked records resolved
by display text, and the report says both that hidden fields and filtered records are missing and
that link targets were matched by label. The "no public API" premise is DISPROVED in substance:
the open-beta Zapier SDK reads tables, typed fields and records with linked-record ids. Recommend
DEFERRING the SDK-backed fetch rather than building it now: its HTTP routes are undocumented, it
is 0.x with breaking minor releases, it is Terms-of-Service licensed, Enterprise is opt-in, and
rate limits are unknown. Revisit when Zapier documents the routes or the SDK leaves beta; the
`fake` routes and JSON samples here are ready for that adapter. Replace the CSV sample with a real
download before writing the CSV adapter (c5, c6).
