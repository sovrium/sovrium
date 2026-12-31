# Jotform REST API v1 as a forms import source, snapshot 2026-10-19

Retrieved 2026-10-19. Primary sources: the Jotform API reference at https://api.jotform.com/docs/
(its endpoint models in `request-models.js` and its response-sample templates), the properties reference at
https://api.jotform.com/docs/properties/ and the Jotform help center. Jotform Support answers on
jotform.com/answers are Jotform staff replies and count as vendor sources; each is dated.

## a. Hosts and authentication

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| a1 | Base URL `https://api.jotform.com`; EU accounts use `https://eu-api.jotform.com`; HIPAA accounts use `https://hipaa-api.jotform.com` | VERIFIED | https://api.jotform.com/docs/ |
| a2 | Auth is the user API key, sent as the `APIKEY` request header or as the `apiKey` query parameter (the endpoint models name it `apikey`, parameterType `query`) | VERIFIED | https://api.jotform.com/docs/ (curl examples `-H "APIKEY: {apiKey}"` and `?apiKey={apiKey}`) |
| a3 | No other request header is required; there is no API version header (the path carries no version, an optional `/v1/` prefix appears once in the docs, on `/v1/user/logout`) | VERIFIED | https://api.jotform.com/docs/ |
| a4 | Every response is the envelope `responseCode`, `message`, `content`, `limit-left` (remaining daily calls) | VERIFIED | https://api.jotform.com/docs/ |
| a5 | Documented error: 404 "User not found" on every form endpoint (the only status code the models list) | VERIFIED | https://api.jotform.com/docs/ (request-models.js `statusCodes`) |
| a6 | An EU account's key on `https://api.jotform.com` gets HTTP 200 whose body is `{"responseCode":301,"location":"https://eu-api.jotform.com/...","message":"Your account is in EU Safe mode..."}`: the fetcher must read `responseCode` and follow `location`, not the HTTP status | VERIFIED | `samples/eu-account-on-us-host.real.json` (captured 2026-10-20) |
| a7 | Every response also carries `duration` and `info` beside `responseCode`, `message`, `content`, `limit-left` | VERIFIED | `samples/form.real.json` |
| a8 | A key created with "Read Access" (Lecture seule) is refused `POST /user/forms` (401) but CAN change form properties with `POST /form/{id}/properties` (a title change applied and was reverted on the sandbox); the import must never rely on the key's level to stay read-only, and only ever issues GETs | VERIFIED | probed on the sandbox form 2026-10-20 with a fresh Read Access key; reads captured as `samples/form.real.json` |

## b. Endpoints the fetch reads

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| b1 | `GET /form/{id}`: form details `id`, `username`, `title`, `height`, `status` (ENABLED or DISABLED or DELETED), `created_at`, `updated_at`, `last_submission`, `new`, `count`, `type` (LEGACY or CARD), `favorite`, `archived`, `url` | VERIFIED | https://api.jotform.com/docs/ (`form-id-response-sample`) |
| b2 | The live `GET /form/{id}` returns `content` as an OBJECT, not the docs' one-element array (the adapter keeps accepting both) | VERIFIED | `samples/form.real.json` (captured 2026-10-20) against https://api.jotform.com/docs/ |
| b3 | `GET /form/{id}/questions`: `content` is an OBJECT keyed by question id (qid as string), each value carrying `qid`, `type`, `name`, `text`, `order` and type-specific properties, all values strings | VERIFIED | https://api.jotform.com/docs/ (`form-id-questions-response-sample`) |
| b4 | Choice options (`control_dropdown`, `control_radio`, `control_checkbox`) are ONE pipe-delimited string in `options` (`Option 1`, then `Option 2`, joined by the pipe character) | VERIFIED | https://api.jotform.com/docs/properties/?field=control_dropdown and ?field=control_checkbox |
| b5 | `control_matrix` carries `mrows` and `mcolumns` (pipe-delimited) and `inputType` (Text Box, Check Box, Radio Button, Drop Down) | VERIFIED | https://api.jotform.com/docs/properties/?field=control_matrix |
| b6 | `control_fileupload` carries `allowMultiple`, `extensions`, `maxFileSize` (KB) | VERIFIED | https://api.jotform.com/docs/properties/?field=control_fileupload |
| b7 | `GET /form/{id}/properties`: form settings (`formWidth`, `activeRedirect`, `thanktext`, `thankurl`, `styles`, `unique`, `emails`, `formStrings`...) | VERIFIED | https://api.jotform.com/docs/ (`form-id-properties-response-sample`) |
| b8 | `GET /form/{id}/files`: uploaded files with `name`, `type`, `size`, `username`, `form_id`, `submission_id`, `date`, `url` | VERIFIED | https://api.jotform.com/docs/ (`form-id-files-response-sample`) |
| b9 | `GET /submission/{id}` returns one submission in the same shape as a submissions list item | VERIFIED | https://api.jotform.com/docs/ (template `submission-id-response-sample`) |

## c. Conditions and calculations (the matrix ⚠ row)

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| c1 | Conditions are form PROPERTIES: the properties reference has a `conditions` field group with `action`, `index`, `link` (Any or All), `terms`, `type`, `disabled` | VERIFIED | https://api.jotform.com/docs/properties/?field=conditions; https://api.jotform.com/docs/ |
| c2 | `terms` and `action` are typed `string` holding a JSON array (max length 65000), so they are JSON-encoded strings to parse twice | VERIFIED | https://api.jotform.com/docs/properties/?field=conditions |
| c3 | Documented condition `type` enum is `page` (skip to a page or the end), `field` (show or hide a field), `email`, `url`, `message` | VERIFIED | https://api.jotform.com/docs/properties/?field=conditions |
| c4 | GET `/form/{id}/properties` RETURNS a `conditions` array, ordered by `index`/`priority`, each `{ action, id, index, link, priority, terms, type }` with every value a string | VERIFIED | `samples/form-properties.real.json` |
| c5 | Calculations live in conditions of an "Update/Calculate Field" kind (UI: Settings, Conditions, Update/Calculate Field), not in a separate endpoint | VERIFIED | https://www.jotform.com/help/268-how-to-insert-text-or-calculation-into-a-field-using-conditional-logic/ |
| c6 | An Update/Calculate condition is `type: "calculation"`; its action (inside the JSON string) carries `equation` (`[{6}*10]`: field ids in braces inside brackets), `operands` (`"6"`), `resultField` (`"7"`), `decimalPlaces`, `newCalculationType`, `readOnly`, `ignoreHiddenFields`, `insertAsText`, `replaceText`, `useCommasForDecimals`, `allowZeroCopy`, `showBeforeInput`, `showEmptyDecimals`, `isError`, `id` | VERIFIED | `samples/form-properties.real.json` |
| c7 | A term is `{ id, field: <qid string>, operator, value, isError }` (operators seen: `equals`, `notEquals`, `isFilled` with `value: ""`); a field action is `{ id, visibility: "Show", field: <qid>, isError }`; a page action is `{ id, skipHide: "skipTo", skipTo: "page-2", isError }` | VERIFIED | `samples/form-properties.real.json` |
| c8 | Conditions can be read but not created or imported through the API ("It is not possible to add conditions to form via API", Jotform Support, 2024-09-20) | VERIFIED | https://jotform.com/answers/19217551-add-or-edit-conditions-to-form-via-api |
| c9 | The Form Calculation WIDGET (a `control_widget`) holds its own formula in widget settings; how the API exposes it | UNVERIFIED | https://www.jotform.com/help/268-how-to-insert-text-or-calculation-into-a-field-using-conditional-logic/ names the widget; no API shape found |

## d. Submissions and pagination

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| d1 | `GET /form/{id}/submissions` takes `offset` (default 0), `limit` (default 20, maximum 1000), `filter` (JSON string), `orderby` | VERIFIED | https://api.jotform.com/docs/ (request-models.js `formIdSubmissions`) |
| d2 | `filter` keys: `id`, `form_id`, `IP`, `created_at`, `status`, `new`, `flag`, `updated_at`, `workflowStatus`, with suffixes `:gt`, `:lt`, `:ne` (example `{"created_at:gt":"2013-01-01 00:00:00"}`) | VERIFIED | https://api.jotform.com/docs/ (request-models.js) |
| d3 | A submission has `id`, `form_id`, `ip`, `created_at`, `updated_at` (YYYY-MM-DD HH:MM:SS), `status` (ACTIVE or OVERQUOTA), `new`, `answers` keyed by qid with `text`, `type`, `answer` and optional `prettyFormat`; `workflowStatus` only when a workflow is attached | VERIFIED | https://api.jotform.com/docs/ (`form-id-submissions-response-sample`) |
| d4 | Compound answers are objects (`control_fullname` gives `{first, last}`) | VERIFIED | https://api.jotform.com/docs/ |
| d5 | List responses carry `resultSet` with `offset`, `limit`, `count` (plus `orderby`, `filter` on submissions) | VERIFIED | https://api.jotform.com/docs/ (`user-submissions-response-sample`, `user-forms-response-sample`) |
| d6 | `/form/{id}/submissions` itself returns `resultSet` `{ offset, limit, count }` (its doc sample omits it) | VERIFIED | `samples/form-submissions-empty.real.json`; the paginator still stops on a short page |
| d7 | Answer shapes of `control_checkbox` (array), `control_matrix` (object by row), `control_fileupload` (array of URLs), `control_signature` (image URL) | UNVERIFIED | no primary example found; samples/form-submissions.synthetic.json |

## e. Limits and the 429

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| e1 | Daily API call limit per account: Starter (Free) 1,000; Bronze 10,000; Silver 50,000; Gold 100,000; Enterprise unlimited | VERIFIED | https://www.jotform.com/help/406-daily-api-call-limits/ (updated 2024-03-28); https://api.jotform.com/docs/ |
| e2 | The counter resets at midnight Eastern Standard Time; remaining calls are `limit-left` in every response | VERIFIED | https://www.jotform.com/help/406-daily-api-call-limits/ |
| e3 | Exceeding the daily limit yields HTTP 429 with an "API-Limit exceeded" message, until the reset (a lockout until midnight EST, not seconds) | VERIFIED | https://www.jotform.com/answers/30262001-status-429-por-quantidade-de-requisicoes (Jotform Support, 2025-08-21); https://www.jotform.com/help/406-daily-api-call-limits/ |
| e4 | The exact 429 body and whether `Retry-After` is sent | UNVERIFIED | https://www.jotform.com/help/406-daily-api-call-limits/ and https://www.jotform.com/answers/30262001-status-429-por-quantidade-de-requisicoes show no body and name no header; the fake sends `{}` and no header |
| e5 | A separate per-IP limit of 60 form SUBMISSIONS per minute also answers 429 (affects posting, not reading) | VERIFIED | https://www.jotform.com/answers/8949941-429-too-many-request-error (Jotform Support, 2023-11-08) |
| e6 | A fetch of N submissions costs about ceil(N/1000) + 4 calls, so a Starter account can import roughly 990k rows a day | VERIFIED | computed from d1 and e1 (https://api.jotform.com/docs/ , https://www.jotform.com/help/406-daily-api-call-limits/) |

## f. Uploaded files

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| f1 | Upload URLs are stable paths `https://www.jotform.com/uploads/{username}/{form-id}/{submission-id}/{file-name}`; no expiry is documented | VERIFIED | https://api.jotform.com/docs/ (request-models.js `formIdFiles`) |
| f2 | With the account setting "Require log-in to view uploaded files" on, a non-logged-in request is redirected to a 404 page; HIPAA accounts cannot turn it off | VERIFIED | https://www.jotform.com/help/673-how-to-unrequire-log-in-to-view-uploaded-files/ (updated 2026-09-01) |
| f3 | An API key does NOT unlock protected uploads ("not possible to download the uploaded file directly using API", Jotform Support) | UNVERIFIED | https://www.jotform.com/help/673-how-to-unrequire-log-in-to-view-uploaded-files/ is silent on API keys; a 2023 Jotform answer saying so was seen only in a search summary, not fetched. Capture before relying on it |
| f4 | EU and HIPAA upload hosts (`eu.jotform.com`, `hipaa.jotform.com`) | UNVERIFIED | https://api.jotform.com/docs/ documents only www.jotform.com/uploads; the fake pattern accepts `www` and `eu` |

## g. Question type vocabulary

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| g1 | Types documented in the properties reference: `control_head`, `control_textbox`, `control_textarea`, `control_dropdown`, `control_radio`, `control_checkbox`, `control_fileupload`, `control_button`, `control_fullname`, `control_email`, `control_address`, `control_phone`, `control_datetime`, `control_time`, `control_birthdate`, `control_number`, `control_rating`, `control_scale`, `control_grading`, `control_slider`, `control_range`, `control_spinner`, `control_matrix`, `control_collapse`, `control_pagebreak`, `control_text`, `control_hidden`, `control_autoincrement`, `control_signature`, `control_captcha`, `control_image`, `control_autocomp`, `control_filepickerIO` | VERIFIED | https://api.jotform.com/docs/properties/ |
| g2 | Payment types: `control_paypal`, `control_paypalpro`, `control_stripe`, `control_authnet`, `control_googleco`, `control_2co`, `control_clickbank`, `control_worldpay`, `control_onebip`, `control_payment` | VERIFIED | https://api.jotform.com/docs/properties/ |
| g3 | `control_widget` (third-party widgets, including Form Calculation and Terms) exists as a question type | UNVERIFIED | not in the properties reference; the widget docs (https://www.jotform.com/developers/widgets/) never name the type |
| g4 | Newer builder elements (Appointment, Fill In The Blank, Product List, Input Table, Signature) exist; their `control_*` names beyond g1/g2 are not documented | UNVERIFIED | https://www.jotform.com/help/46-quick-overview-of-form-fields/ names the elements, not their types |
| g5 | `control_pagebreak` splits the form into pages (`backText`, `nextText`) and maps to Sovrium `steps` | VERIFIED | https://api.jotform.com/docs/properties/?field=control_pagebreak |

## Verdict for the plan

Feasible as planned for structure and data: `/form/{id}`, `/questions`, `/properties` and
paginated `/submissions` (offset, limit up to 1000) are documented, and conditions are a documented
form property with `type` page or field, which maps onto `steps` and `visibleWhen`. Three things are
NOT pinned and must be captured from a real form before the logic adapter is written: whether
`/properties` returns `conditions` (c4), the inner JSON of terms and actions (c7), and how a
calculation condition is typed (c6). Until then, ship the conditions mapper behind "reported, not
converted". Download uploads during fetch and report, per file, a 404 caused by the log-in setting
(f2, f3). The daily quota (e1) is a hard stop until midnight EST, so the fetch reads `limit-left`
and stops cleanly instead of retrying. Widgets (g3) are reported, never converted.
