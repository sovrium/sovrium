# Notion as an import source: API 2025-09-03 data sources

Retrieved 2026-10-19.

Each row cites the page it was read from; those pages are Notion's text and are not copied here.
Notion serves a Markdown twin of each reference page at `<page>.md`, and the whole reference at
https://developers.notion.com/llms-full.txt. Notion PAGES (blocks, export ZIP) are the pages
programme's contract: [`../../../design-system-adapters/notion/2026-10-19/facts.md`](../../../design-system-adapters/notion/2026-10-19/facts.md).

## a. Version, endpoints, auth

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| a1 | Every REST request must carry `Notion-Version`; a missing header is 400 `missing_version` | VERIFIED | https://developers.notion.com/reference/versioning and https://developers.notion.com/reference/status-codes |
| a2 | In 2025-09-03 `/v1/databases` became a CONTAINER and `/v1/data_sources` holds schemas and rows; database ids are unchanged, data source ids are new | VERIFIED | https://developers.notion.com/reference/changes-by-version |
| a2b | `POST /v1/data_sources` with `parent: { type: "database_id" }` adds a second data source to an existing database; `GET /v1/databases/{id}` then lists both in `data_sources[] { id, name }` | VERIFIED | `samples/retrieve-database.real.json`, `samples/retrieve-data-source-archive.real.json` |
| a3 | `GET /v1/databases/{database_id}` returns `data_sources` (array of `{id, name}`) and NOT the properties | VERIFIED | https://developers.notion.com/reference/database |
| a4 | `GET /v1/data_sources/{data_source_id}` returns `object: "data_source"`, `properties`, `parent` (`database_id`), `database_parent`, `title`, `in_trash` (`archived` is a deprecated alias) | VERIFIED | https://developers.notion.com/reference/data-source and https://developers.notion.com/reference/retrieve-a-data-source |
| a5 | `POST /v1/data_sources/{data_source_id}/query`, JSON body with `filter`, `sorts`, `start_cursor`, `page_size`, `is_archived`, `result_type`; `filter_properties[]` is a QUERY parameter | VERIFIED | https://developers.notion.com/reference/query-a-data-source |
| a6 | The latest version is `2026-03-11` (breaking: `archived` removed for `in_trash`, `after` to `position` on append, `transcription` block renamed `meeting_notes`); none of these touch data source reads beyond the `archived` alias, and older versions stay supported | VERIFIED | https://developers.notion.com/reference/versioning and https://developers.notion.com/reference/changes-by-version |
| a7 | Auth is `Authorization: Bearer <token>` with an internal connection token, an OAuth token or a personal access token; a connection sees only pages and databases shared with it | VERIFIED | https://developers.notion.com/guides/get-started/authorization and https://developers.notion.com/guides/get-started/personal-access-tokens and https://developers.notion.com/reference/status-codes (404 `object_not_found` "Make sure the relevant pages and databases are shared with your connection") |
| a8 | Additive response fields ship on every version at once, so parsers must ignore unknown keys | VERIFIED | https://developers.notion.com/reference/versioning |
| a9 | Rows of a data source have `parent: {type: "data_source_id", data_source_id, database_id}` | VERIFIED | https://developers.notion.com/reference/parent-object |

## b. Pagination and the 10k cap

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| b1 | `page_size` default 100, maximum 100; `start_cursor` in; `next_cursor` (string or null) and `has_more` out; for the query endpoint both go in the JSON BODY | VERIFIED | https://developers.notion.com/reference/intro |
| b2 | The query response envelope is `{object: "list", results, next_cursor, has_more, type: "page_or_data_source", page_or_data_source: {}}` with an optional `request_status` | VERIFIED | OpenAPI block in https://developers.notion.com/reference/query-a-data-source.md |
| b3 | A query returns at most 10,000 results (plan matrix "10k rows per call", which is per QUERY across pages, not per call): at the cap `has_more` turns `false` and pages carry `request_status: {type: "incomplete", incomplete_reason: "query_result_limit_reached"}` | VERIFIED | https://developers.notion.com/reference/query-a-data-source; sample `samples/query-data-source-capped.synthetic.json` |
| b4 | The cap is per query (filter + sort); Notion's own workaround is to walk `created_time` windows, sorted ascending, restarting from the last row's timestamp | VERIFIED | https://developers.notion.com/guides/data-apis/query-large-data-sources |
| b5 | Cursors are opaque and may change format; never parse them | VERIFIED | https://developers.notion.com/reference/versioning |
| b6 | Without sorts Notion guarantees no order | VERIFIED | https://developers.notion.com/reference/query-a-data-source |
| b7 | The query returns non-archived pages by default; `is_archived: true` returns the archived ones instead | VERIFIED | https://developers.notion.com/reference/query-a-data-source |

## c. Rate limits and the 429

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| c1 | Per-connection budget per 60 s window: 600 requests per minute on Business and Enterprise, 180 per minute (an average of 3 per second) on all other plans; bursts allowed inside the window | VERIFIED | https://developers.notion.com/reference/request-limits |
| c2 | A separate per-workspace limit is shared by all connections; its `Retry-After` can exceed a minute | VERIFIED | https://developers.notion.com/reference/request-limits |
| c3 | Over the limit: HTTP 429, `code: "rate_limited"`, a `Retry-After` header in integer seconds, and the same wait repeated as `additional_data.retry_after` (a string), plus `additional_data.rate_limit_reason` | VERIFIED | https://developers.notion.com/reference/request-limits; sample `samples/error-429.synthetic.json` |
| c4 | 529 `service_overload` is retried like a 429; a 429 with `public_api_request_blocked` must NOT be retried | VERIFIED | https://developers.notion.com/reference/status-codes and https://developers.notion.com/reference/request-limits |
| c5 | Error envelope is `{object: "error", status, code, message, additional_data?}` | VERIFIED | https://developers.notion.com/reference/status-codes and the OpenAPI `publicApiCommonErrorResponse` in https://developers.notion.com/reference/query-a-data-source.md |

## d. Property type vocabulary and schema config

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| d1 | Data source property types: `button`, `checkbox`, `created_by`, `created_time`, `date`, `email`, `files`, `formula`, `last_edited_by`, `last_edited_time`, `multi_select`, `number`, `people`, `phone_number`, `place`, `relation`, `rich_text`, `rollup`, `select`, `status`, `title`, `unique_id`, `url`, `verification` (24) | VERIFIED | https://developers.notion.com/reference/property-object |
| d2 | Formula schema exposes `formula.expression` in `prop("Name")` syntax; if it cannot be rendered that way the response uses `{{notion:block_property:...}}` references | VERIFIED | https://developers.notion.com/reference/property-object (Formula) |
| d3 | Rollup schema exposes `relation_property_id/name`, `rollup_property_id/name` and `function`, one of `count`, `count_values`, `empty`, `not_empty`, `unique`, `show_unique`, `percent_empty`, `percent_not_empty`, `sum`, `average`, `median`, `min`, `max`, `range`, `earliest_date`, `latest_date`, `date_range`, `checked`, `unchecked`, `percent_checked`, `percent_unchecked`, `count_per_group`, `percent_per_group`, `show_original` | VERIFIED | https://developers.notion.com/reference/property-object (Rollup) |
| d4 | Relation schema: `data_source_id` (target), `database_id`, `type` `single_property` or `dual_property` (with `synced_property_id`, `synced_property_name`) | VERIFIED | https://developers.notion.com/reference/property-object |
| d5 | Status schema carries `options` and `groups` (each group lists `option_ids`) | VERIFIED | https://developers.notion.com/reference/property-object |
| d6 | Button schema and value are empty objects; the API exposes neither its actions nor a way to press it | VERIFIED | https://developers.notion.com/reference/property-object (Button) |
| d7 | A connection without access to a related database gets empty relation values and incomplete formula and rollup results, silently | VERIFIED | https://developers.notion.com/reference/property-object (Relation, Rollup) |
| d8 | Recommended schema ceiling: 500 properties or 50 KB | VERIFIED | https://developers.notion.com/reference/data-source |
| d9 | Property ids are URL-encoded in responses (e.g. `f%5C%5C%3Ap`) and passed as-is in paths; the title property's id is always `title` | VERIFIED | https://developers.notion.com/reference/property-object |

## e. Truncated values and the page-property endpoint

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| e1 | In page and query responses a `relation` holds at most 25 references and carries `has_more: true` when more exist; `people` above 25 may be omitted; `title` and `rich_text` hold at most 25 inline mentions | VERIFIED | https://developers.notion.com/reference/page-property-values |
| e1b | Live: a query returned the 30-link relation as 25 ids with `has_more: true`, while the page-property walk returned all 30 in ONE list page (`has_more: false`, `next_cursor: null`), so its default page size is above 25 | VERIFIED | `samples/query-page-1.real.json`, `samples/page-property-relation-p1.real.json` |
| e2 | Full values come from `GET /v1/pages/{page_id}/properties/{property_id}`, paginated with `start_cursor` / `page_size`, envelope `{object: "list", results: [property_item...], next_cursor, has_more, type: "property_item", property_item: {id, type, next_url, ...}}` | VERIFIED | https://developers.notion.com/reference/retrieve-a-page-property and https://developers.notion.com/reference/property-item-object; sample `samples/page-property-relation-p1.real.json` |
| e3 | Formula and rollup values can be wrong when they depend on references the page response did not load; some rollup functions cannot be computed by property-item retrieval | VERIFIED | https://developers.notion.com/reference/property-item-object |
| e4 | Formula values arrive as `{type, <type>: value}` with type `string`, `number`, `boolean` or `date`; rollup values as `{type, <type>, function}` | VERIFIED | https://developers.notion.com/reference/page-property-values |

## f. Files and people

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| f1 | A Notion-hosted file returns `type: "file"`, `file.url` and `file.expiry_time`; the URL is valid for one hour; re-fetch the page for a fresh one | VERIFIED | https://developers.notion.com/reference/file-object |
| f2 | External files (`type: "external"`) never expire and are returned as written | VERIFIED | https://developers.notion.com/reference/file-object |
| f3 | Notion-hosted file URLs in the reference examples are on `https://s3.us-west-2.amazonaws.com/secure.notion-static.com/...` (signed `X-Amz-*` query) | VERIFIED | https://developers.notion.com/reference/file-object and https://developers.notion.com/llms-full.txt (block examples) |
| f4 | Live hosted files are served from `https://prod-files-secure.s3.us-west-2.amazonaws.com/<workspace id>/<file uuid>/<filename>?<signed S3 query>` with an `expiry_time` about one hour after the read | VERIFIED | `samples/query-page-1.real.json` (captured 2026-10-20; workspace id and signature scrubbed) |
| f4b | A files cell mixes `type: "file"` (Notion-hosted, signed, expiring) and `type: "external"` (`external.url`, never expires) entries | VERIFIED | `samples/query-page-1.real.json` |
| f5 | A user object always has `object` and `id`; `name`, `avatar_url`, `type` (`person` or `bot`) and `person.email` appear only in some contexts and with the right capabilities (`person.email` only when the connection's user capabilities allow email addresses) | VERIFIED | https://developers.notion.com/reference/user |
| f6 | `people` values may be partial users (`{object, id}` only) and may include groups and bots | VERIFIED | https://developers.notion.com/reference/page-property-values (People) |

## g. Offline input: the Markdown & CSV export (⚠ row)

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| g1 | "Markdown & CSV" export exists: a full-page database becomes a CSV plus one Markdown file per row | VERIFIED | [pages facts a1, a3](../../../design-system-adapters/notion/2026-10-19/facts.md) |
| g2 | A database exports ONE view (the current or default one), never all views; a Form view cannot be exported | VERIFIED | [pages facts a4](../../../design-system-adapters/notion/2026-10-19/facts.md) |
| g3 | The CSV carries property TYPES (formula expressions, rollup functions, relation targets) | UNVERIFIED | [pages facts d3](../../../design-system-adapters/notion/2026-10-19/facts.md): the help article does not say; a CSV header is a name row, so types would have to be inferred like any CSV |
| g4 | The export ZIP is a usable offline input for TABLES, at CSV fidelity (values only, types inferred, relations as display text) | VERIFIED | g1 to g3 in the [pages facts](../../../design-system-adapters/notion/2026-10-19/facts.md); the plan's offline column holds as "CSV import with a fidelity warning" |

## h. What the fake vendor server reproduces

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| h1 | The fake serves each data source by id: Projects (`samples/retrieve-data-source.synthetic.json`), Archive 2025 (`samples/retrieve-data-source-archive.synthetic.json`) and Clients (`samples/retrieve-data-source-clients.synthetic.json`), Clients relating back to Projects as a `dual_property`; any other id falls back to the Projects schema | VERIFIED | manifest `fake.routes`; dual relation shape: https://developers.notion.com/reference/property-object |
| h2 | Row 1's Client relation is truncated at 25 in the query and walked in full (27 items) through the page-property endpoint, with its rollup and formula re-read on their own routes; every relation target is a Clients row | VERIFIED | `samples/page-property-proj-p1.synthetic.json`, `samples/page-property-roll-p1.synthetic.json`, `samples/page-property-calc-p1.synthetic.json`, `samples/query-data-source-clients.synthetic.json` |
| h3 | Every query route refuses (400 `validation_error`) a body not sorted by `created_time` ascending or carrying a filter other than `created_time.on_or_after`; the Archive route caps a query at 2 rows the way Notion caps at 10,000 (b3), so the fetcher's windowing runs end to end over `samples/query-data-source-archive.synthetic.json` | VERIFIED | https://developers.notion.com/reference/query-a-data-source ; specs/fixtures/import-vendor-behaviours.ts |
| h4 | A rollup read through the page-property endpoint arrives as a LIST of the underlying relation `property_item`s (30 here) plus a top-level `property_item { id, next_url, type: "rollup", rollup { type, number, function } }` carrying the recomputed value; a formula arrives as ONE `property_item` object | VERIFIED | `samples/page-property-rollup.real.json`, `samples/page-property-formula.real.json` |

## Verdict for the plan

**Feasible as planned, with three corrections.** (1) The 10k cap is per QUERY across all pages, and
silent unless the fetcher checks `request_status` on every page (b3): the fetcher must detect it and
switch to `created_time` windows (b4) rather than report a short table as complete. (2) The 429
DOES carry `Retry-After` (and `additional_data.retry_after`), and the per-connection budget is 180
or 600 per minute by plan (c1); honour the header, never a fixed wait. (3) Relation and people
values above 25 need one `GET /v1/pages/{id}/properties/{prop}` walk per truncated cell (e1, e2),
which multiplies requests on dense relations; budget it in the rate limiter. Files must be
downloaded within the hour (f1). Formula `expression` and rollup `function` are both available for
conversion (d2, d3). Buttons import as nothing and are reported (d6). Pin `2025-09-03` for the
first cut; `2026-03-11` changes nothing the fetcher reads beyond the `archived` alias (a6). The
Markdown & CSV ZIP is a fallback offline input at CSV fidelity (g4), not a schema source.
