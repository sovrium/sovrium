# Tally as a forms import source, snapshot 2026-10-19

Retrieved 2026-10-19.

The plan marked the Tally API as UNVERIFIED. It exists: Tally publishes a REST API with an
OpenAPI 3.0.1 document (MIT) at https://developers.tally.so/api-reference/openapi.json, indexed by
https://developers.tally.so/llms.txt. The schemas the import reads are excerpted unchanged to
`reference/openapi-excerpt.json`. The webhook payload is
described from https://tally.so/help/webhooks; its example is not copied here.

## a. Endpoints, auth and versioning

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| a1 | A public REST API exists, base URL `https://api.tally.so`, HTTPS only | VERIFIED | https://developers.tally.so/api-reference/introduction |
| a2 | Auth is `Authorization: Bearer <token>`; API keys (`tly-...`) are created under Settings > API keys and inherit ALL the permissions of the user who created them (no scopes) | VERIFIED | https://developers.tally.so/api-reference/api-keys |
| a3 | Versioning is by date: a key is pinned to the API version current when it was created; a request can override it with the `tally-version` header (documented values `2025-01-15`, `2025-02-01`) | VERIFIED | https://developers.tally.so/api-reference/versioning |
| a4 | Before `2025-02-01`, `GET /forms` returned a bare array; from `2025-02-01` it returns `{ items, page, limit, total, hasMore }`. The fetcher sends `tally-version: 2025-02-01` or later | VERIFIED | https://developers.tally.so/api-reference/versioning and `samples/list-forms.synthetic.json` |
| a5 | The changelog labels (`2026-08-04` v0.10.0 and so on) are valid `tally-version` values | UNVERIFIED | https://developers.tally.so/api-reference/changelog shows dated labels but never says they are header values |
| a6 | `GET /forms` (list), `GET /forms/{formId}` (form plus `settings` and `blocks[]`), `GET /forms/{formId}/blocks` (`{ id, name, blocks[] }`), `GET /forms/{formId}/questions` (`{ questions[], hasResponses }`), `GET /forms/{formId}/submissions`, `GET /forms/{formId}/submissions/{submissionId}` | VERIFIED | `reference/openapi-excerpt.json` and https://developers.tally.so/llms.txt |
| a7 | The API is available on Tally's free plan: a free account's API key lists, creates and reads forms | VERIFIED | `samples/list-forms.real.json`, `samples/form-draft.real.json` (captured 2026-10-20 on a free account) |
| a8 | `POST /forms` with `status: "DRAFT"` creates an unpublished form in the user's default workspace from a `blocks[]` array; `GET /forms/{id}` returns those blocks unchanged plus a full `settings` object (email notifications, close rules, meta, `saveForLater`...) and `isNameModifiedByUser`, `organizationId`, `createdByUserId`, `hasDraftBlocks` | VERIFIED | `samples/form-draft.real.json` |
| a9 | `GET /forms/{id}/questions` lists PUBLISHED questions only: a DRAFT form answers `{"questions":[],"hasResponses":false}` although its blocks hold three questions | VERIFIED | `samples/questions-draft.real.json` against `samples/form-draft.real.json` |
| a10 | An empty submissions page is `{ page, limit, hasMore, totalNumberOfSubmissionsPerFilter: { all, completed, partial }, questions: [], submissions: [] }` | VERIFIED | `samples/submissions-empty.real.json` |

## b. Pagination

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| b1 | `GET /forms`: `page` (default 1) and `limit` (default 50, max 500), optional `workspaceIds`; response `items`, `page`, `limit`, `total`, `hasMore` | VERIFIED | https://developers.tally.so/api-reference/endpoint/forms/list |
| b2 | `GET /forms/{formId}/submissions`: `page` (default 1), `limit` (default 50, max 500), `filter` (`all`, `completed`, `partial`), `startDate`, `endDate`, `afterId`; response `page`, `limit`, `hasMore`, `totalNumberOfSubmissionsPerFilter { all, completed, partial }`, `questions[]`, `submissions[]` | VERIFIED | https://developers.tally.so/api-reference/endpoint/forms/submissions/list |
| b3 | Each page of submissions repeats the form's `questions[]` | VERIFIED | https://developers.tally.so/api-reference/endpoint/forms/submissions/list (response schema) |

## c. Rate limits

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| c1 | 100 requests per minute | VERIFIED | https://developers.tally.so/api-reference/introduction |
| c2 | Over the limit the API answers HTTP 429 "Rate Limited" | VERIFIED | https://developers.tally.so/api-reference/introduction (response codes table) |
| c3 | A 429 carries `Retry-After` (seconds to the window's end) and `x-ratelimit-limit: 100`, `x-ratelimit-remaining: 0`, `x-ratelimit-reset` (epoch seconds); the body is plain text `Too many requests, you have been rate limited (max 100rqs/min).` served as `text/html`, no JSON; no lockout beyond the minute | VERIFIED | `samples/error-429.real.txt` (captured 2026-10-20; headers read on the same response) |
| c4 | Every response carries `x-ratelimit-limit`, `x-ratelimit-remaining`, `x-ratelimit-reset` | VERIFIED | `samples/form-draft.real.json` (headers read on the capture) |

## d. Block and question vocabulary

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| d1 | A form is a flat, ordered `blocks[]`; every block has `uuid`, `type`, `groupUuid`, `groupType`, `payload`. Options of one question (multiple choice, checkbox, dropdown, ranking, multi-select, matrix rows/columns) are separate blocks sharing the question's `groupUuid` | VERIFIED | `reference/openapi-excerpt.json` (GroupUuid description) |
| d2 | The question label is a separate `TITLE` block (`groupType` `QUESTION`) placed before the input block; pages are delimited by `PAGE_BREAK` blocks | VERIFIED | `reference/openapi-excerpt.json` (TitleBlock, PageBreakPayload) |
| d3 | `BlockType` enum: FORM_TITLE, TEXT, LABEL, TITLE, HEADING_1, HEADING_2, HEADING_3, DIVIDER, PAGE_BREAK, IMAGE, EMBED, EMBED_VIDEO, EMBED_AUDIO, QUESTION, MATRIX, INPUT_TEXT, INPUT_NUMBER, INPUT_EMAIL, INPUT_LINK, INPUT_PHONE_NUMBER, INPUT_DATE, INPUT_TIME, TEXTAREA, FILE_UPLOAD, LINEAR_SCALE, RATING, HIDDEN_FIELDS, MULTIPLE_CHOICE_OPTION, CHECKBOX, DROPDOWN_OPTION, RANKING_OPTION, MULTI_SELECT_OPTION, PAYMENT, SIGNATURE, MATRIX_ROW, MATRIX_COLUMN, CONDITIONAL_LOGIC, CALCULATED_FIELDS, CAPTCHA, RESPONDENT_COUNTRY | VERIFIED | `reference/openapi-excerpt.json` |
| d4 | The REST `Question.type` of a choice question is the GROUP name (`MULTIPLE_CHOICE`), like the webhook, not the option block type; hidden and calculated fields appear as questions of type `HIDDEN_FIELDS` and `CALCULATED_FIELDS` with one `fields[]` entry per field | VERIFIED | `samples/questions.real.json` (captured 2026-10-20) |
| d5 | Hidden fields are one `HIDDEN_FIELDS` block with `hiddenFields[] { uuid, name }`, each filled from the URL query parameter of that name | VERIFIED | `reference/openapi-excerpt.json` (HiddenFieldsPayload) |
| d6 | Calculated fields are one `CALCULATED_FIELDS` block with `calculatedFields[] { uuid, name, type NUMBER or TEXT, value }` (the initial value); the arithmetic itself lives in `CONDITIONAL_LOGIC` `CALCULATE` actions | VERIFIED | `reference/openapi-excerpt.json` (CalculatedField, ConditionalAction) |
| d7 | Input payloads carry `isRequired`, `isHidden`, `placeholder`, min/max characters or numbers, default answers; options carry `text`, `index`, `isFirst`, `isLast`, `allowMultiple`, `hasOtherOption` | VERIFIED | `reference/openapi-excerpt.json` |

## e. Conditional logic (matrix row marked UNVERIFIED in the plan)

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| e1 | Conditional logic IS exposed by `GET /forms/{formId}`: each rule is a `CONDITIONAL_LOGIC` block in `blocks[]` | VERIFIED | `reference/openapi-excerpt.json` (ConditionalLogicPayload "Used for form logic and branching") |
| e2 | A rule is `{ conditionals[], logicalOperator AND or OR, actions[] }`; a conditional is `SINGLE` (`field`, `comparison`, `value`) or `GROUP` (`logicalOperator`, nested `conditionals[]`), so conditions nest to any depth | VERIFIED | `reference/openapi-excerpt.json` (SingleConditional, GroupConditional) |
| e3 | `comparison` enum: IS, IS_NOT, IS_ANY_OF, IS_NOT_ANY_OF, IS_EVERY_OF, CONTAINS, DOES_NOT_CONTAIN, STARTS_WITH, DOES_NOT_START_WITH, ENDS_WITH, DOES_NOT_END_WITH, IS_EMPTY, IS_NOT_EMPTY, EQUAL, NOT_EQUAL, GREATER_THAN, LESS_THAN, GREATER_OR_EQUAL_THAN, LESS_OR_EQUAL_THAN, IS_BEFORE, IS_AFTER | VERIFIED | `reference/openapi-excerpt.json` |
| e4 | Action types: JUMP_TO_PAGE (`jumpToPage` page number or page UUID), CALCULATE (`calculate { field, operator ADDITION, SUBTRACTION, MULTIPLICATION, DIVISION or ASSIGNMENT, value }`), REQUIRE_ANSWER (`requireAnswer` block UUID), SHOW_BLOCKS, HIDE_BLOCKS (block UUID arrays), HIDE_BUTTON_TO_DISABLE_COMPLETION | VERIFIED | `reference/openapi-excerpt.json` (ConditionalAction) |
| e5 | A `field` reference is `{ uuid, type INPUT_FIELD, CALCULATED_FIELD, HIDDEN_FIELD, UTILITY, PLACEHOLDER or METADATA, questionType, blockGroupUuid, title }`, so a condition can test an answer, a hidden field or a calculated field | VERIFIED | `reference/openapi-excerpt.json` (Field, FieldType) |
| e6 | The value compared to a choice question is the option block's UUID | UNVERIFIED | the schema types `value` as string, number, string array or Field without saying; the webhook reports choices as option ids (https://tally.so/help/webhooks), which supports it |
| e7 | Tally's own blocks-reference page for conditional logic holds no schema, only a link to the help center | VERIFIED | https://developers.tally.so/blocks-reference/conditional-logic |

## f. Submissions, answers and files

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| f1 | A submission is `{ id, formId, isCompleted, submittedAt, previewUrl, pdfUrl, responses[] }`; a response is `{ id, formId, questionId, respondentId, submissionId, sessionUuid, answer, formattedAnswer, createdAt, updatedAt }`, and only answered questions appear | VERIFIED | https://developers.tally.so/api-reference/endpoint/forms/submissions/list |
| f2 | `previewUrl` and `pdfUrl` are signed URLs "Includes an access token, no expiry" (added 2026-05-07) | VERIFIED | https://developers.tally.so/api-reference/endpoint/forms/submissions/list and https://developers.tally.so/api-reference/changelog |
| f3 | REST `answer` is typed only as string, number, boolean, array or object, varying by question type; no REST example exists | VERIFIED | `reference/openapi-excerpt.json` |
| f4 | REST answer shapes per type match the webhook's `value` shapes (option-id arrays for choices, ...) | DISPROVED | a REST choice answer is an array of option TEXTS (`["Both"]`), not option ids; a number is a JSON number; an email or text a string; a file an array of `{ id, name, url, mimeType, size }`; calculated fields one object keyed by field name (`{"price": 20}`): `samples/submissions.real.json` |
| f4b | Every submission lists only answered questions; each response carries `respondentId`, `sessionUuid` and `submissionId`; the page also returns the form's `questions` | VERIFIED | `samples/submissions.real.json` |
| f5 | Uploaded files and signatures are served from `https://storage.googleapis.com/tally-response-assets...` (the example bucket is `tally-response-assets-dev`) | VERIFIED | https://tally.so/help/webhooks |
| f6 | Uploaded files are served from `https://storage.tally.so/private/<name>?id=<fileId>&accessToken=<JWT>&signature=<hex>`: signed, and the JWT carries only `id`, `formId`, `iat` (no `exp`), so the link has no stated expiry; `previewUrl` and `pdfUrl` are signed the same way. Download during fetch | VERIFIED | `samples/submissions.real.json` (token values scrubbed; the JWT payload was read before scrubbing) |
| f7 | Webhook `FORM_RESPONSE` payload: `{ eventId, eventType, createdAt, data { responseId, submissionId, respondentId, formId, formName, createdAt, submissionPdfUrl, submissionPreviewUrl, fields[] { key, label, type, value, options?, rows?, columns? } } }`; checkboxes add one boolean field per option, payment one field per property | VERIFIED | https://tally.so/help/webhooks |
| f8 | Webhook delivery: optional `Tally-Signature` header (HMAC SHA-256 of the payload, base64), 10 s timeout, retries after 5 min, 30 min, 1 h, 6 h and 1 day | VERIFIED | https://tally.so/help/webhooks |

## Verdict for the plan

Feasible, and richer than the plan assumed: the API exists (a1), and unlike Fillout it exposes
the conditional logic as structured `CONDITIONAL_LOGIC` blocks (e1 to e5), so the "same mapping as
Typeform" holds. `PAGE_BREAK` blocks become `steps`; `SHOW_BLOCKS`/`HIDE_BLOCKS` rules become
`visibleWhen` on the target blocks; `JUMP_TO_PAGE` becomes a step condition when it jumps forward;
`HIDDEN_FIELDS` become `prefill`; `CALCULATED_FIELDS` plus `CALCULATE` actions become a
`calculation` or are reported.

Cut or defer:

- `REQUIRE_ANSWER` and `HIDE_BUTTON_TO_DISABLE_COMPLETION` actions, `PAYMENT`, `SIGNATURE`,
  `CAPTCHA`, `RESPONDENT_COUNTRY`, `EMBED*` blocks: report, do not convert.
- REST answer shapes (f4) and the choice-question type name (d4) are inferred from the webhook:
  the adapter must accept both naming schemes until a real capture pins them.
- The 429 body and `Retry-After` (c3) are undocumented: self-pace below 100 requests per minute.
- The webhook is not a fetch surface; it is described for the automations/forms trigger mapping only.
