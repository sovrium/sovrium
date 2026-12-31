# Airtable as an import source: Web API contract

Retrieved 2026-10-19.

Each row cites the page it was read from (Airtable serves a Markdown twin of every API page at
`<page>.md`). Those pages are Airtable's text and are not copied here. Interfaces as a PAGE source are the pages
programme's contract: [`../../../design-system-adapters/airtable-interfaces/2026-10-19/facts.md`](../../../design-system-adapters/airtable-interfaces/2026-10-19/facts.md).

## a. Endpoints, auth and headers

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| a1 | Base schema: `GET https://api.airtable.com/v0/meta/bases/{baseId}/tables` returns `{"tables":[...]}`; each table has `id`, `name`, optional `description`, `primaryFieldId`, `fields`, `views`. Scope `schema.bases:read`, role base read-only, all plans | VERIFIED | https://airtable.com/developers/web/api/get-base-schema |
| a2 | The only `include` value on the schema call is `visibleFieldIds`, and it applies to `grid` views only | VERIFIED | https://airtable.com/developers/web/api/get-base-schema |
| a3 | List records: `GET https://api.airtable.com/v0/{baseId}/{tableIdOrName}`; table name and id are interchangeable (ids recommended) | VERIFIED | https://airtable.com/developers/web/api/list-records |
| a4 | A list request over 16,000 characters of URL must use `POST /v0/{baseId}/{tableIdOrName}/listRecords` with the parameters in the body | VERIFIED | https://airtable.com/developers/web/api/list-records |
| a5 | Auth is `Authorization: Bearer <token>` with a personal access token or an OAuth token; no other header is required | VERIFIED | https://airtable.com/developers/web/api/authentication and the curl lines in https://airtable.com/developers/web/api/get-base-schema |
| a6 | View metadata: `GET /v0/meta/bases/{baseId}/views/{viewId}` returns `id`, `name`, `type`, optional `personalForUserId`, optional `visibleFieldIds` (grid only); scope `workspacesAndBases:read` | VERIFIED | https://airtable.com/developers/web/api/get-view-metadata |

## b. Pagination and cell format

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| b1 | `pageSize` must be at most 100; default 100 | VERIFIED | https://airtable.com/developers/web/api/list-records |
| b2 | The response carries `offset` (string) only when more records exist; pass it back as the `offset` query parameter; on the last page the key is absent | VERIFIED | https://airtable.com/developers/web/api/list-records |
| b3 | `maxRecords` caps the total across pages | VERIFIED | https://airtable.com/developers/web/api/list-records |
| b4 | `cellFormat` is `json` (default) or `string`; `string` requires `timeZone` and `userLocale` | VERIFIED | https://airtable.com/developers/web/api/list-records |
| b5 | `returnFieldsByFieldId=true` keys `fields` by field id instead of name (default false). The import should set it, so a rename between schema and records calls cannot break the mapping | VERIFIED | https://airtable.com/developers/web/api/list-records |
| b6 | Empty values (`""`, `[]`, `false`) are OMITTED from `fields`; a missing key means empty, not unknown | VERIFIED | https://airtable.com/developers/web/api/list-records |
| b7 | An iterator can expire mid-pagination: 422 `LIST_RECORDS_ITERATOR_NOT_AVAILABLE`, restart from the beginning | VERIFIED | https://airtable.com/developers/web/api/list-records |
| b8 | `view` restricts records to a view and uses its sort; fields hidden in the view are still returned | VERIFIED | https://airtable.com/developers/web/api/list-records |

## c. Rate limits and the 429

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| c1 | 5 requests per second per base | VERIFIED | https://airtable.com/developers/web/api/rate-limits |
| c2 | 50 requests per second across all traffic of one user's personal access tokens (or a service account) | VERIFIED | https://airtable.com/developers/web/api/rate-limits |
| c3 | Exceeding returns HTTP 429 and the client must wait 30 seconds before later requests succeed (the plan's "30 s lockout") | VERIFIED | https://airtable.com/developers/web/api/rate-limits, https://airtable.com/developers/web/api/errors |
| c4 | 429 body: `{"error":{"type":"RATE_LIMIT_REACHED","message":"Rate limit exceeded. Please try again later"}}` (the documented shape) | DISPROVED | the real 429 is `{"errors":[{"error":"RATE_LIMIT_REACHED","message":"Rate limit exceeded. Please try again later"}]}`: `samples/error-429.real.json` (captured 2026-10-20); the documented body is on https://airtable.com/developers/web/api/errors |
| c5 | A 429 carries a `Retry-After` header | DISPROVED | the captured 429 (`samples/error-429.real.json`, 2026-10-20) carried no `Retry-After` and no rate-limit header; wait a fixed 30 s (c3) |
| c6 | The fetcher must read the 429 code from either `error.type` (documented) or `errors[0].error` (served) | VERIFIED | https://airtable.com/developers/web/api/errors against `samples/error-429.real.json` |

## d. Field types and the schema

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| d1 | The field `type` vocabulary is exactly: `aiText`, `multipleAttachments`, `autoNumber`, `barcode`, `button`, `checkbox`, `singleCollaborator`, `count`, `createdBy`, `createdTime`, `currency`, `date`, `dateTime`, `duration`, `email`, `formula`, `lastModifiedBy`, `lastModifiedTime`, `multipleRecordLinks`, `multilineText`, `multipleLookupValues`, `multipleCollaborators`, `multipleSelects`, `number`, `percent`, `phoneNumber`, `rating`, `richText`, `rollup`, `singleLineText`, `singleSelect`, `externalSyncSource`, `url` (33 types) | VERIFIED | https://airtable.com/developers/web/api/field-model |
| d2 | Formula text IS exposed: `options.formula` with fields referenced by id (`{fldXXXXXXXXXXXXXX}`), plus `isValid`, `referencedFieldIds`, `result` (the result field type) | VERIFIED | https://airtable.com/developers/web/api/field-model section Formula |
| d3 | Rollup formula text is NOT exposed: options are `fieldIdInLinkedTable`, `recordLinkFieldId`, `result`, `isValid`, `referencedFieldIds` only; the aggregation (SUM, ARRAYJOIN...) is absent, so only the result type is known | VERIFIED | https://airtable.com/developers/web/api/field-model section Rollup |
| d4 | `multipleRecordLinks` options: `linkedTableId`, `isReversed`, `prefersSingleRecordLink`, optional `inverseLinkFieldId`, optional `viewIdForRecordSelection`; read cell is an array of record ids | VERIFIED | https://airtable.com/developers/web/api/field-model section Link to another record |
| d5 | Lookup (`multipleLookupValues`) options: `fieldIdInLinkedTable`, `recordLinkFieldId`, `isValid`, `result`; count options: `isValid`, `recordLinkFieldId` | VERIFIED | https://airtable.com/developers/web/api/field-model |
| d6 | Collaborator cell: `{id, email?, name?}` (`permissionLevel` and `profilePicUrl` only in webhooks payloads); `id` is a user id or a group id | VERIFIED | https://airtable.com/developers/web/api/field-model section Collaborator |
| d6b | Live collaborator cells: `singleCollaborator` is one `{ id, email, name }` object, `multipleCollaborators` an array of them, `createdBy` the same object; no `permissionLevel` or `profilePicUrl` | VERIFIED | `samples/list-records-collaborators.real.json` (captured 2026-10-20, identities scrubbed) |
| d7 | Button cell is read-only `{label, url}` (`url` null unless "Open URL"); the button's action (open extension) is not exposed | VERIFIED | https://airtable.com/developers/web/api/field-model section Button |
| d8 | A formula cell in error reads `{"error":"#ERROR!"}` with `cellFormat=json` and `#ERROR!` with `cellFormat=string`; the schema still says `isValid: true` and gives the formula's `result` type | VERIFIED | `samples/list-records-page-1.real.json` and `samples/list-records-cellformat-string.real.json` (field `Broken`, formula `ERROR()`); `samples/meta-tables.real.json` |
| d9 | An `aiText` cell is an object `{ state, value, isStale }` plus `errorType` when `state` is `error` (`emptyDependency` when its source field is empty); `state: "empty"` with `value: null` before a run | VERIFIED | `samples/list-records-page-1.real.json` (field `Attachment Summary`) |
| d10 | A button cell whose URL formula yields nothing reads `{"label":"...","url":""}` (empty string, not null); with `cellFormat=string` it reads the URL or `""` | VERIFIED | `samples/list-records-page-1.real.json`, `samples/list-records-cellformat-string.real.json` (field `Open`) |
| d11 | `duration` cells are whole seconds (`5400` for 1:30 in `h:mm`); `barcode` cells are `{ text }`; `createdBy` cells are `{ id, email, name }` | VERIFIED | `samples/list-records-page-1.real.json` |

## e. Attachments

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| e1 | Attachment cell: array of `{id, type, filename, height, size, url, width, thumbnails{small,large,full}}` | VERIFIED | https://airtable.com/developers/web/api/field-model section Attachment |
| e2 | Attachment URLs "expire 2 hours after being returned from our API"; download during fetch, never store the URL | VERIFIED | https://airtable.com/developers/web/api/field-model; the support article says "at least 2 hours" and that Airtable may change the window: https://support.airtable.com/docs/airtable-attachment-url-behavior |
| e3 | Download URLs are served from `airtableusercontent.com`; the field model's example host is `https://v5.airtableusercontent.com/` | VERIFIED | https://airtable.com/developers/web/api/field-model, https://support.airtable.com/docs/airtable-attachment-url-behavior |
| e4 | The path below the host is `/v3/u/<n>/<n>/<expiry, epoch milliseconds>/<signature>/<payload>/<signature>`: the expiry is in the PATH and no query string is signed; thumbnails carry their own signed paths | VERIFIED | `samples/list-records-page-1.real.json` (signature segments scrubbed, layout and expiry kept) |
| e5 | An image attachment's `thumbnails` has `small`, `large` and `full`; a PDF's has `small` and `large` only, with page-render sizes | VERIFIED | `samples/list-records-page-1.real.json` (field `Files`: logo.png, brief.pdf) |

## f. Views, forms, automations, interfaces, scripts (the ⚠ rows)

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| f1 | View `type` enum: `grid`, `form`, `calendar`, `gallery`, `kanban`, `timeline`, `block` (Gantt reads as `block`) | VERIFIED | https://airtable.com/developers/web/api/get-view-metadata |
| f2 | Form views APPEAR in the schema's `views` list with `type: "form"` (plan matrix row "Airtable form views ... view type form") | VERIFIED | https://airtable.com/developers/web/api/get-view-metadata (f1) and https://airtable.com/developers/web/api/get-base-schema (a1: the schema's `views` array uses the same view model); `samples/meta-tables-all-types.synthetic.json` |
| f3 | The REST API exposes a form view's questions, field order, required flags, labels or conditions | DISPROVED | https://airtable.com/developers/web/api/get-view-metadata: a form view returns only `id`, `name`, `type` (and `personalForUserId`); `visibleFieldIds` is grid-only. The MCP `list_views_for_table` says "Forms remain metadata-only": https://airtable.com/developers/agents/mcp/tools |
| f4 | A form view can therefore import only as "a form on this table with its name"; fields must default to the table's editable fields, and the report must say the layout was not readable | VERIFIED | consequence of f2 and f3: https://airtable.com/developers/web/api/get-view-metadata |
| f4b | Grid and kanban views read through `GET /v0/meta/bases/{baseId}/views/{viewId}` return only `id`, `name`, `type` too (no `visibleFieldIds` without an `include`), and the call needs `workspacesAndBases:read`: without it the API answers 403 `INVALID_PERMISSIONS_OR_MODEL_NOT_FOUND` | VERIFIED | `samples/view-metadata-form.real.json` (captured with and without the scope, 2026-10-20) |
| f4c | Creating a form view in the editor now offers a new form editor first; the classic form view stays available as "Créer une vue de formulaire" and is the one the schema lists as `type: "form"` | VERIFIED | `samples/meta-tables.real.json` (view `sovrium-fixture-intake`) |
| f5 | Automations are not exposed by the REST Web API | VERIFIED | no automation endpoint in the API reference pages cited here, nor in the base schema (a1); the pages programme's [Interfaces facts](../../../design-system-adapters/airtable-interfaces/2026-10-19/facts.md) fact b; and the community answer https://community.airtable.com/t/access-automation-via-api/47363 (2022, third-party for the negative) |
| f6 | "Automations are not exposed by ANY API" (plan matrix) | DISPROVED | the official remote MCP server `https://mcp.airtable.com/mcp` has `list_automations` (id, name, deployment status, trigger info, node summaries) and `get_automation` ("full configuration ... including trigger and action inputs"): https://airtable.com/developers/agents/mcp/tools |
| f7 | The JSON shape returned by `list_automations` and `get_automation` | UNVERIFIED | the tools reference describes them in prose only; no output schema is published (https://airtable.com/developers/agents/mcp/tools). Needs a real capture from a sandbox base |
| f8 | The MCP server accepts the same personal access token as the REST API, on all plans | VERIFIED | https://airtable.com/developers/agents/mcp/getting-started ("Personal Access Tokens (PATs) are recommended for CLI, scripts"; available to all users on all plans) |
| f9 | "Interfaces are not exposed by ANY API" (plan matrix) | DISPROVED | MCP `list_pages_for_base`, `list_records_for_page`, `describe_page_type`, and `get_form_schema` ("the layout of a form: its sections, fields, required fields, and visibility conditions"): https://airtable.com/developers/agents/mcp/tools. The pages programme's fact b (REST only) stands; its Interfaces deferral should be re-read against this |
| f10 | Whether `get_form_schema` reads classic form VIEWS or only interface form PAGES | UNVERIFIED | its section is "Forms" and the tool says "form page"; `list_views_for_table` says form views stay metadata-only, which suggests interface form pages only: https://airtable.com/developers/agents/mcp/tools |
| f11 | Scripts (scripting extension, "Run a script" action code) are exposed by any API | UNVERIFIED | no REST endpoint and no MCP tool names scripts (https://airtable.com/developers/agents/mcp/tools); whether `get_automation` returns a script action's code is unknown until f7 is captured |
| f12 | Airtable offers no whole-base export file (only a per-view CSV download, values only) | UNVERIFIED | no Airtable page found describing a base export; per-view CSV is third-party only (https://thebricks.com/resources/how-to-download-csv-from-airtable). See the [Interfaces facts](../../../design-system-adapters/airtable-interfaces/2026-10-19/facts.md) c1 |

## Verdict for the plan

**Tables: feasible as planned.** Schema from the Meta API, records with `returnFieldsByFieldId=true`
and `pageSize=100`, a client-side limiter at 5 req/s per base (and 50 req/s per PAT user), a fixed
30 s pause on any 429 (do not rely on `Retry-After`, c5), and attachments downloaded during fetch
(2 h URL lifetime). Rollups import as their result type with the aggregation reported as unknown
(d3); formulas carry their text with field ids to rewrite (d2).

**Forms: feasible as "metadata only".** A form view is detectable (f2) but its questions are not
readable through REST (f3), so it becomes a table-bound form with default fields, and the report
says so.

**Change to the plan: automations and interfaces are NOT "never importable".** The official MCP
server reads automation configurations (f6) and interface pages and form layouts (f9). This is a
read surface on the same PAT. Recommendation: keep it OUT of the first cut (no output schema is
published, f7; MCP is a different transport from the REST fetcher), list Airtable automations in
the report as "readable through Airtable's MCP server, not yet imported", and open a follow-up that
captures real `list_automations` / `get_automation` / `get_form_schema` outputs into a new folder
before any adapter is written. Scripts stay unverified (f11).
