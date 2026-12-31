# Zite Database API facts, snapshot 2026-10-20

Retrieved 2026-10-20 from https://developers.zite.com/llms.txt and the pages it indexes. Verdicts: `VERIFIED` (read in
Zite's own documentation), `UNVERIFIED` (not documented, or documented but never observed against a live database),
`DISPROVED`. No live capture exists: every sample body is synthetic.

## a. Endpoints and auth

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| a1 | The Database API base URL is `https://tables.zite.com/api/v1`; a custom deployment shows its own base URL in the API dashboard | VERIFIED | https://developers.zite.com/api/overview.md |
| a2 | Auth is `Authorization: Bearer <api key>`; the key comes from Developer settings and also works for the Build API | VERIFIED | https://developers.zite.com/api/overview |
| a3 | `GET /bases` lists the organisation's databases as a bare array of `{ id, name, url }` | VERIFIED | https://developers.zite.com/api/databases/get-databases.md |
| a4 | `GET /bases/{databaseId}` returns the database with `tables[]`, each table carrying `id`, `name`, `order`, `primaryFieldId`, `fields[]`, `views[]`, `url` | VERIFIED | https://developers.zite.com/api/databases/get-database-by-id.md |
| a5 | `GET /bases/{databaseId}/tables/{tableId}/fields` returns `{ fields: [...] }` in display order; `tableId` also accepts the table name | VERIFIED | https://developers.zite.com/api/fields/list-fields.md |
| a6 | Records are listed with `POST /bases/{databaseId}/tables/{tableId}/records/list`, parameters in a JSON body (it is a POST that only reads) | VERIFIED | https://developers.zite.com/api/records/list-records.md |
| a7 | A database id is a 16-hex string in the dashboard URL, but the OpenAPI `Database.id` says UUID; both shapes appear in the docs | VERIFIED | https://developers.zite.com/api/overview; https://developers.zite.com/api/databases/get-database-by-id.md |
| a8 | The importer needs only these reads; no endpoint exports a whole database in one call | UNVERIFIED | https://developers.zite.com/llms.txt lists no export endpoint; the SQL schema endpoint (`/api/sql/get-schema.md`) was not pinned |

## b. Pagination

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| b1 | Records page by integer `offset` (default 0) and `limit` (default 500, max 2000), both in the request body | VERIFIED | https://developers.zite.com/api/records/list-records, "Pagination" and `ListRecordsRequest` |
| b2 | The answer is `{ records, total, hasMore }`; the client increments `offset` by `limit` while `hasMore` is true | VERIFIED | https://developers.zite.com/api/records/list-records, `ListRecordsResponse` |
| b3 | Default order is `createdAt ASC` with an internal tie-breaker, so offsets are stable across pages | VERIFIED | https://developers.zite.com/api/records/list-records, `sort` description |
| b4 | Offsets stay consistent while records are written concurrently | UNVERIFIED | not in https://developers.zite.com/api/records/list-records; a fetch should sort explicitly and expect `total` to move |

## c. Records and values

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| c1 | A record is `{ id (UUID), data (keyed by field id), fields (keyed by field name), createdAt, updatedAt }` | VERIFIED | https://developers.zite.com/api/records/list-records, `Record` |
| c2 | Value shapes per type: text as string, number kinds as number or null, selects as option labels, checkbox as boolean, dates as ISO strings, attachments as `[{ url, filename? }]`, linked records as an array of record ids | VERIFIED | https://developers.zite.com/api/field-types.md |
| c3 | Empty values: text `""`, number `null`, boolean `false`, array `[]`, object `null` | VERIFIED | https://developers.zite.com/api/field-types, "Empty values" |
| c4 | Attachment URLs are long-lived and their host | UNVERIFIED | the upload answer shows only `https://.../photo.png` (https://developers.zite.com/api/uploads.md); samples use `example.invalid/zite-attachments/`, which the fake's `attachmentUrlPattern` rewrites onto itself so a fetch never leaves it |
| c5 | A linked-record value lists record UUIDs even when `allowMultiple` is false | UNVERIFIED | https://developers.zite.com/api/field-types gives the type as `string[]`; not observed on a single-link field |

## d. Field types

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| d1 | The API field-type enum is `single_line_text, long_text, email, url, phone_number, number, currency, percent, rating, duration, single_select, multiple_select, checkbox, date, datetime, attachments, linked_record, lookup, autonumber, source` | VERIFIED | https://developers.zite.com/api/fields/list-fields.md, `FieldType` |
| d2 | The field-types page names 21 creatable types and adds `formula`, which the OpenAPI enum omits | VERIFIED | https://developers.zite.com/api/field-types against the `FieldType` enum |
| d3 | `rich_text`, `rollup`, `created_at`, `updated_at`, `updated_by` and `user` exist in apps but are platform-managed; whether a field list returns them | UNVERIFIED | https://developers.zite.com/api/field-types note; never observed |
| d4 | Formula fields expose `template.expression` (Airtable-like `{Field}` references) and `resultType` | VERIFIED | https://developers.zite.com/api/field-types, "Formula fields" |
| d5 | Linked records carry `template.tableId`, `allowMultiple`, `inverseFieldId`, `isInverse`; a lookup carries `linkedRecordFieldId` and `lookupFieldId` | VERIFIED | https://developers.zite.com/api/field-types, notes 6 and 8 |
| d6 | `source` is a system-set JSONB union (`public_api`, `form_submission`, `workflow`, `manual`) with no Sovrium equivalent; `duration` is total seconds | VERIFIED | https://developers.zite.com/api/field-types, note 9 |
| d7 | Views carry only grid configuration (`sorts`, `hiddenFieldIds`, `fieldWidths`, `orderedFieldIds`); no filter is exposed | VERIFIED | https://developers.zite.com/api/databases/get-database-by-id.md, `View` |
| d8 | View `type` values other than `grid` | UNVERIFIED | https://developers.zite.com/api/databases/get-database-by-id.md says only "e.g. 'grid'" |

## e. Rate limits and errors

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| e1 | 30 requests per second per database; every response carries `RateLimit-*` headers | VERIFIED | https://developers.zite.com/api/overview; https://developers.zite.com/limits.md |
| e2 | The status and body of a rate-limited answer (assumed 429), and whether it sends `Retry-After` | UNVERIFIED | not documented; samples/error-429.synthetic.json follows the documented error envelope, and the fake sends no `Retry-After` |
| e3 | Every error is `{ "error": { "code", "message" } }` with codes `INVALID_RECORD_ID`, `NOT_FOUND`, `BAD_REQUEST`, `UNAUTHORIZED`, `NOT_IMPLEMENTED`, `INTERNAL_SERVER_ERROR` | VERIFIED | https://developers.zite.com/api/overview, "Errors" |
| e4 | The 401 and 404 bodies follow that envelope | VERIFIED | https://developers.zite.com/api/records/list-records (`responses`); `samples/error-unauthorized.synthetic.json`, `samples/error-not-found.synthetic.json` |

## f. Automations and apps

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| f1 | Zite workflows are TypeScript code in the app repository (`createEndpoint`), not a readable definition over the Database API | VERIFIED | https://developers.zite.com/concepts/workflows.md; https://developers.zite.com/framework/workflows.md |
| f2 | Database webhooks can be listed (`GET` list webhooks) and would map to record triggers | UNVERIFIED | https://developers.zite.com/api/webhooks/list-webhooks.md not pinned; out of this folder's scope |

## Verdict for the plan

**Zite tables and data: feasible.** The schema (a4, d1–d7) and the record walk (b1–b3, c1–c3) are documented well enough to
write a fetcher and an adapter against these samples. Unmapped types (`source`, `duration` if the field table lacks it,
and any platform-managed type, d3) are kept as long text and reported. **Defer** automations: workflows are app code
(f1). **Before shipping**, replace the synthetic bodies with a real capture: the 429 shape (e2), attachment URLs (c4)
and single-link values (c5) are unobserved.
