# Fillout as a forms import source, snapshot 2026-10-19

Retrieved 2026-10-19.

Primary sources: Fillout's help center (Mintlify), the "Fillout REST API" article, the API
reference pages, and the OpenAPI 3.0.1 document they are generated from,
https://fillout.com/help/openapi.json (indexed by https://fillout.com/help/llms.txt). The
document carries no example payloads, so every sample here is synthetic.

## a. Endpoints, base URL and auth

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| a1 | Base URL `https://api.fillout.com/v1/api` (US) and `https://eu-api.fillout.com/v1/api` (EU) | VERIFIED | https://fillout.com/help/openapi.json (`servers`) |
| a2 | Self-hosted Fillout and the EU agent show a different base URL in the API dashboard; the article says it is "typically" `https://api.fillout.com` | VERIFIED | https://www.fillout.com/help/fillout-rest-api |
| a3 | Auth is `Authorization: Bearer <your-api-key>`; keys come from the Developer settings tab, and OAuth access tokens from a Fillout third-party integration also work | VERIFIED | https://www.fillout.com/help/fillout-rest-api |
| a4 | `GET /forms` returns a bare array, no pagination; each item carries `name`, `formId` and, live, also `tags`, `isPublished` and a numeric `id`; UNPUBLISHED forms are listed | VERIFIED | https://fillout.com/help/api-reference/get-forms and `samples/list-forms.real.json` (captured 2026-10-20) |
| a5 | `GET /forms/{formId}` returns `{ id, name, questions[], calculations[], urlParameters[], scheduling[], payments[], quiz }`; only `id`, `name`, `questions` are required, `quiz` is present only when quiz mode is on | VERIFIED | https://fillout.com/help/api-reference/get-form-metadata |
| a5b | The live form response adds `documents: []` and `tags`; choice questions (Dropdown, MultiSelect, MultipleChoice) carry `options: [{ id, value, label }]` | VERIFIED | `samples/form.real.json` |
| a8 | Fillout forms now live inside Zite (`build.fillout.com` redirects to `app.zite.com`); the organisation's one Zite key also reads the Forms API at `https://api.zite.com/v1/api`, and `https://api.fillout.com/v1/api` answers the same key with the same body | VERIFIED | `samples/list-forms.real.json` (read on both hosts, 2026-10-20) |
| a9 | The only key Zite issues is full access (Database, Build and Forms APIs, read and write): there is no read-only key; the import issues GETs only | VERIFIED | observed in Zite Settings > Developer, 2026-10-20; reads captured as `samples/form.real.json` |
| a6 | `GET /forms/{formId}/submissions/{submissionId}` (with `includeEditLink`) returns one submission | VERIFIED | https://fillout.com/help/api-reference/get-submission-by-id |
| a7 | No official example response exists for any endpoint | VERIFIED | https://fillout.com/help/openapi.json (no `example` keys) |

## b. Pagination

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| b1 | `GET /forms/{formId}/submissions` takes `limit` (1 to 150, default 50), `offset` (default 0), `afterDate`, `beforeDate`, `status` (`finished` default, or `in_progress`), `includeEditLink`, `includePreview`, `sort` (`asc` default or `desc`), `search` | VERIFIED | https://fillout.com/help/api-reference/get-all-submissions |
| b2 | The response is `{ responses[], totalResponses, pageCount }` ("pageCount: total number of pages based on provided limit"); paging is numeric `offset`, stop when `offset >= totalResponses` | VERIFIED | https://fillout.com/help/api-reference/get-all-submissions |
| b3 | In-progress (partial) submissions are excluded unless `status=in_progress` is passed, so a full import makes two passes | VERIFIED | https://fillout.com/help/api-reference/get-all-submissions |

## c. Rate limits

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| c1 | Every endpoint: no more than 5 calls per second, per account or API key | VERIFIED | https://www.fillout.com/help/fillout-rest-api |
| c2 | Over 5 calls per second the API answers 429 with JSON `{"statusCode":429,"error":"Too Many Requests","message":"Too many requests. Try again soon."}`, `retry-after: 1` and IETF `ratelimit-limit: 5`, `ratelimit-policy: 5;w=1`, `ratelimit-remaining`, `ratelimit-reset` | VERIFIED | `samples/error-429.real.json` (captured 2026-10-20; headers read on the same response) |

## d. Question vocabulary

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| d1 | `questions[].type` enum: Address, AudioRecording, Calcom, Calendly, Captcha, Checkbox, Checkboxes, ColorPicker, CurrencyInput, DatePicker, DateRange, DateTimePicker, Dropdown, EmailInput, FileUpload, ImagePicker, LocationCoordinates, LongAnswer, Matrix, MultiSelect, MultipleChoice, NumberInput, OpinionScale, Password, Payment, PhoneNumber, Ranking, RecordPicker, ShortAnswer, Signature, Slider, StarRating, Subform, SubmissionPicker, Switch, Table, TimePicker, URLInput | VERIFIED | https://fillout.com/help/openapi.json (`Question.type`) |
| d2 | A question in the metadata is ONLY `{ id, name, type }`: no choice options, no required flag, no validation, no page or section | DISPROVED | choice questions carry `options` (`samples/form.real.json`); the required flag, validation and page are indeed absent |
| d2b | A choice matrix is NOT a `Matrix` question in the metadata: it reads back as one `MultipleChoice` per row, named ` (<matrix title>)`, sharing the column option ids | VERIFIED | `samples/form.real.json` (questions `5YAb`, `eTmx`, `qr5J`) |
| d3 | Calculations are `{ id, name, type number, text or duration }`; their formula is not exposed | VERIFIED | https://fillout.com/help/openapi.json (`Calculation`) |
| d4 | URL parameters (hidden fields) are `{ id, name }` and come back per submission as `{ id, name, value }` | VERIFIED | https://fillout.com/help/openapi.json (`UrlParameter`, `UrlParameterResponse`) |
| d5 | Scheduling and payment fields are listed by `{ id, name }`; submissions carry `SchedulingValue` (`fullName`, `email`, `timezone`, `eventStartTime`, `eventEndTime`, ...) and `PaymentValue` (`paymentId`, `totalAmount` in cents, `currency`, `status`, ...) | VERIFIED | https://fillout.com/help/openapi.json |

## e. Conditional logic (matrix row marked UNVERIFIED in the plan)

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| e1 | Fillout forms do have logic (page logic, show or hide fields, calculations, nested logic, validation) | VERIFIED | https://fillout.com/help/logic |
| e2 | The REST API exposes that conditional logic | DISPROVED | https://fillout.com/help/openapi.json (no logic, condition, page or visibility property in `FormMetadata` or `Question`; there is no other read endpoint for a form) |
| e3 | The API exposes choice options of Dropdown, MultipleChoice, MultiSelect, Checkboxes, Ranking questions | DISPROVED | https://fillout.com/help/openapi.json (`Question` has only `id`, `name`, `type`); options can only be inferred from submitted values |

## f. Submissions, answers and files

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| f1 | A submission is `{ submissionId, submissionTime, lastUpdatedAt, questions[] { id, name, type, value }, calculations[], urlParameters[], scheduling[], payments[], quiz { score, maxScore }, login { email } }`; `editLink` appears with `includeEditLink=true` | VERIFIED | https://fillout.com/help/api-reference/get-all-submissions |
| f2 | `questions[].value` is untyped in the schema ("The response value"); calculation values are strings | VERIFIED | https://fillout.com/help/openapi.json (`QuestionResponse`, `CalculationResponse`) |
| f3 | The `value` shape per question type (FileUpload, Address, Matrix, MultiSelect, Signature, ...) | UNVERIFIED | no Fillout page or schema describes it; `samples/submissions.synthetic.json` guesses an array of `{ url, filename }` for FileUpload, one signature as a single image URL string (first submission, added 2026-10-20; the other two stay null), and leaves Address null |
| f4 | The host and lifetime of uploaded-file URLs | UNVERIFIED | not documented; files can also be synced to the customer's S3, Dropbox or OneDrive instead (https://fillout.com/help/file-upload). The sample uses `example.invalid/fillout-file-host/` rather than invent a Fillout host, and the fake's `attachmentUrlPattern` rewrites it onto itself |
| f5 | The default webhook sends "the full submission" as JSON, minus browser, OS, network id and the edit link | VERIFIED | https://fillout.com/help/webhook |

## Verdict for the plan

Feasible for **responses only**; the "same mapping as Typeform" in the matrix does not hold.
The API gives each question's id, label and type but no options, no required flags, no pages and
no logic (e2, e3 DISPROVED). So a Fillout import can create the table and its fields (types from
d1, choice options inferred from the distinct submitted values and reported as inferred) and
import every submission, but it cannot rebuild the form's `steps`, `visibleWhen` or
`calculation`: those are reported as "not exposed by Fillout's API, recreate by hand".

Cut or defer:

- Form logic, pages and calculation formulas: cut (not readable).
- File answers (f3, f4): defer until a real capture pins the value shape and host; until then the
  adapter stores whatever URL it finds and the report lists the files as not downloaded.
- 429 handling (c2): self-pace at 5 requests per second per key and back off on any 429 or 5xx.
- EU and self-hosted accounts need the operator-supplied base URL (a1, a2).
