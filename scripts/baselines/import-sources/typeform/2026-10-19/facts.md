# Typeform as a forms import source, snapshot 2026-10-19

Retrieved 2026-10-19.

Primary sources: Typeform's developer portal (https://www.typeform.com/developers/). Its reference
pages render client-side; their content, including the OpenAPI operation objects, is the Gatsby
page data at `https://www.typeform.com/developers/page-data/<path>/page-data.json`, which is what
was read. The text is Typeform's and is not copied here: each row cites its page.

## a. Endpoints, base URL and auth

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| a1 | Base URL is `https://api.typeform.com/`; accounts storing responses in the EU Data Center use `https://api.eu.typeform.com` or `https://api.typeform.eu` (new EU data center), and Typeform says to ask the Customer Success Manager which one | VERIFIED | https://www.typeform.com/developers/get-started/ |
| a2 | Auth is a personal access token (shaped `tfp_...`) or an OAuth app token, passed as `Authorization: Bearer {your_access_token}` | VERIFIED | https://www.typeform.com/developers/get-started/personal-access-token/ and https://www.typeform.com/developers/get-started/hands-on/ |
| a3 | Read scopes exist per resource: `forms:read`, `responses:read`, `workspaces:read`, `accounts:read`, `themes:read`, `images:read`, `webhooks:read`; the fetch needs `forms:read` + `responses:read` (+ `workspaces:read` to filter by workspace) | VERIFIED | https://www.typeform.com/developers/get-started/scopes/ |
| a4 | `GET /forms` lists forms: query `page` (default 1), `page_size` (default 10, max 200), `search`, `workspace_id`, `sort_by` (`created_at` or `last_updated_at`), `order_by`, `is_public`; response `{ total_items, page_count, items[] }`, each item `id`, `title`, `created_at`, `last_updated_at`, `settings.is_public`, `self.href`, `theme.href`, `_links.display`, `_links.responses` | VERIFIED | https://www.typeform.com/developers/create/reference/retrieve-forms/ and `samples/list-forms.synthetic.json` |
| a5 | `GET /forms/{form_id}` returns the full definition: `id`, `title`, `language`, `fields`, `hidden`, `variables`, `welcome_screens`, `thankyou_screens`, `consent_screen`, `logic`, `theme`, `workspace`, `_links`, `settings`, `cui_settings` | VERIFIED | https://www.typeform.com/developers/create/reference/retrieve-form/ |
| a6 | No official example form payload with populated `fields` exists (the reference example has `"fields":[{}]` and placeholder logic values), so the form sample is synthetic | VERIFIED | https://www.typeform.com/developers/create/reference/retrieve-form/ |
| a6b | A form created with `variables.score` and score logic reads back as `"type": "quiz"`; a GET adds `id`s, `validations.required: false` on optional fields, the default `thankyou_screens` entry (`ref: default_tys`), `published_at` and a long `settings` object (`is_trial`, `autosave_progress`, `auto_translate`, `webmcp_enabled`...) | VERIFIED | `samples/form.real.json` |
| a6c | An empty form's responses read `{"items":[],"total_items":0,"page_count":0}` | VERIFIED | `samples/responses-empty.real.json` |
| a7 | `GET /forms/{form_id}/responses` returns `{ items[], page_count, total_items }`; each item carries `landing_id`, `token`, `response_id`, `landed_at`, `submitted_at`, `metadata`, `answers[]`, `hidden`, `calculated.score`, `variables[]` | VERIFIED | https://www.typeform.com/developers/responses/reference/retrieve-responses/ and `samples/responses.synthetic.json` |
| a8 | The official responses example omits `response_id` on three of its four items (only `token` and `landing_id` are always there), so the adapter keys a response on `token` and falls back from `response_id` | VERIFIED | https://www.typeform.com/developers/responses/reference/retrieve-responses/, whose example `samples/responses.synthetic.json` follows in this |
| a8b | A live response carries `response_id` equal to `token` and `landing_id`, plus `response_type: "completed"`, `status: "final"`, `thankyou_screen_ref`, `calculated: { score }` and `variables: [{ key, type, number }]`; `hidden` lists every hidden field, empty string when not passed | VERIFIED | `samples/responses-pro-path.real.json` (captured 2026-10-20) |
| a9 | Responses submitted in roughly the last 30 minutes may not be returned; Typeform points to webhooks for real time | VERIFIED | https://www.typeform.com/developers/responses/reference/retrieve-responses/ |

## b. Pagination

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| b1 | Responses: `page_size` default 25, maximum 1000 | VERIFIED | https://www.typeform.com/developers/responses/reference/retrieve-responses/ |
| b2 | Responses: `before` and `after` are cursors ("a response ID used as a pagination cursor"), traverse the set in `submitted_at` order without repeats, and cannot be combined with `sort`; over 1000 responses the docs say to page with `since`/`until` or `before`/`after` | VERIFIED | https://www.typeform.com/developers/responses/reference/retrieve-responses/ |
| b3 | The response carries no "next cursor" key: the client takes the last item's identifier (`token`, see a8) as the next `before` and stops on an empty `items` array | UNVERIFIED | https://www.typeform.com/developers/responses/reference/retrieve-responses/ ; inferred from b2 and the example envelope; the docs do not say whether the cursor value is `token` or `response_id` (identical in the one item that has both). Confirm on a real capture |
| b4 | Forms list: `page` + `page_size` (max 200), envelope `total_items` + `page_count` | VERIFIED | https://www.typeform.com/developers/create/reference/retrieve-forms/ |

## c. Rate limits

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| c1 | Create and Responses APIs: two requests per second, per Typeform account | VERIFIED | https://www.typeform.com/developers/get-started/ |
| c2 | Over the limit the API answers HTTP 429 | UNVERIFIED | https://www.typeform.com/developers/get-started/ ; on 2026-10-20 a burst of 150 parallel `GET /forms/{id}` and 40 parallel `GET /responses` on a free account all answered 200, so the documented 2 req/s is not enforced as an immediate 429; the developer portal pages read (get-started, reference pages) never mention 429; it is the usual status but no Typeform page states it |
| c3 | Whether a 429 carries `Retry-After`, and any lockout period | UNVERIFIED | https://www.typeform.com/developers/get-started/ ; not documented anywhere found; the fetcher must pace itself at 2 req/s and back off exponentially |
| c4 | Error body shape (all endpoints): `{ code, description, details[] { code, description, field, help, in }, help }` | VERIFIED | https://www.typeform.com/developers/responses/reference/retrieve-responses/ (default error schema) |

## d. Field vocabulary

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| d1 | `fields[].type` enum: calendly, checkbox, contact_info, date, dropdown, email, file_upload, google_calendar, group, legal, long_text, matrix, multi_format, multiple_choice, nps, number, opinion_scale, payment, phone_number, picture_choice, ranking, rating, short_text, signature, statement, website, yes_no | VERIFIED | https://www.typeform.com/developers/create/reference/retrieve-form/ |
| d2 | `address` is NOT a field type in the published enum (address capture is part of `contact_info`, whose sub-fields are not described) | VERIFIED | https://www.typeform.com/developers/create/reference/retrieve-form/ (the enum has no `address`); sub-fields of `contact_info` UNVERIFIED |
| d3 | `group` and `matrix` nest child fields in `properties.fields`; `payment` and `group` cannot sit inside a group | VERIFIED | https://www.typeform.com/developers/create/reference/retrieve-form/ (description of `properties.fields`) |
| d4 | Choices live in `properties.choices[]` with `ref`, `label`, `attachment` (ranking, dropdown, multiple_choice, picture_choice, checkbox); `allow_multiple_selection`, `allow_other_choice`, `randomize` toggle behaviour | VERIFIED | https://www.typeform.com/developers/create/reference/retrieve-form/ |
| d5 | A choice also carries an `id` in a GET response (12-character, next to `ref` and `label`), and every field carries an `id` beside its `ref` | VERIFIED | `samples/form.real.json` (captured 2026-10-20) |
| d6 | Validations: `required`, `max_length`, `min_value`, `max_value`, `min_selection`, `max_selection` | VERIFIED | https://www.typeform.com/developers/create/reference/retrieve-form/ |
| d7 | `hidden` is an array of strings (hidden field names, filled from URL query parameters) | VERIFIED | https://www.typeform.com/developers/create/reference/retrieve-form/ |
| d8 | `variables` holds `score` (integer) and `price` (number) | VERIFIED | https://www.typeform.com/developers/create/reference/retrieve-form/ |
| d9 | `thankyou_screens[].type` is `thankyou_screen` or `url_redirect`; `properties.button_mode` is `reload`, `default_redirect` or `redirect` with `redirect_url` | VERIFIED | https://www.typeform.com/developers/create/reference/retrieve-form/ |

## e. Logic jumps (matrix row marked UNVERIFIED in the plan)

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| e1 | `GET /forms/{form_id}` exposes `logic[]` (plan: "third-party confirmation only") | VERIFIED | https://www.typeform.com/developers/create/reference/retrieve-form/ and https://www.typeform.com/developers/create/logic-jumps/ |
| e2 | `logic[].type` is `field` (with `ref` of the triggering field) or `hidden` (no `ref`); at most one definition per field and one `hidden` definition per form, all branches of a field in its `actions[]` | VERIFIED | https://www.typeform.com/developers/create/logic-jumps/ |
| e3 | `actions[].action` is one of `jump`, `add`, `subtract`, `multiply`, `divide`, `set`; `details.to` (`type` field, thankyou or outcome; `value` a ref or `default`), `details.target` (`type` variable) and `details.value` (`type` constant, variable or evaluation) | VERIFIED | https://www.typeform.com/developers/create/reference/retrieve-form/ |
| e4 | `condition.op` enum: begins_with, ends_with, contains, not_contains, lower_than, lower_equal_than, greater_than, greater_equal_than, is, is_not, equal, not_equal, always, on, not_on, earlier_than, earlier_than_or_on, later_than, later_than_or_on; `vars[].type` is field, hidden, variable, constant or choice | VERIFIED | https://www.typeform.com/developers/create/reference/retrieve-form/ |
| e5 | Conditions nest: `op` `and` or `or` with `vars` holding sub-conditions; `answered` for file uploads; choice conditions compare to the choice `ref` | VERIFIED | https://www.typeform.com/developers/create/logic-jumps/ ("Best Practices" and "File upload field"); note `and`, `or` and `answered` are absent from the OpenAPI `op` enum |
| e6 | Actions are evaluated in order and the first jump whose condition holds wins | VERIFIED | https://www.typeform.com/developers/create/logic-jumps/ ("Place conditions in the correct order") |
| e7 | One walkthrough example writes `"type": "jump", "jump": {...}` instead of `"action": "jump", "details": {...}`; the schema and every other example use the latter, so the adapter reads `action`/`details` | VERIFIED | https://www.typeform.com/developers/create/logic-jumps/ |
| e8 | Score and price calculations are logic actions (`add`, `subtract`, `multiply`, `divide`, `set` on `variables.score` or `variables.price`), and the result is returned per response as `calculated.score` and `variables[]` | VERIFIED | https://www.typeform.com/developers/create/reference/retrieve-form/ and `samples/responses.synthetic.json` |
| e8b | A logic jump is visible in the data only by absence: the Pro-path response holds answers for the four fields actually shown (name, email, plan, pro_details) and none for the skipped ones, and `calculated.score` is 10, the `add` the Pro choice triggered | VERIFIED | `samples/responses-pro-path.real.json` |
| e9 | A field rule's actions are stored in the order written: an `add` to `score`, a conditional `jump` and a final `always` jump (`"condition":{"op":"always","vars":[]}`) round-trip unchanged; a `hidden` rule carries no `ref` | VERIFIED | `samples/form.real.json` |

## f. Responses, answers and files

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| f1 | `answers[].type` enum: choice, choices, date, email, url, file_url, number, boolean, text, payment; the value sits under the key of that name (`choice.label`, `choices.labels[]`, `file_url`, ...) with `field { id, ref, type }` | VERIFIED | https://www.typeform.com/developers/create/reference/retrieve-form/ and `samples/responses.synthetic.json` |
| f2 | `dropdown` answers come back as `type: text`; `rating`, `opinion_scale` and `number` as `type: number`; `yes_no` and `legal` as `type: boolean` | VERIFIED | https://www.typeform.com/developers/responses/reference/retrieve-responses/ (example); `samples/responses.synthetic.json` |
| f2b | A `multiple_choice` answer is `{ type: "choice", choice: { id, ref, label } }` with the choice's own id and ref | VERIFIED | `samples/responses-pro-path.real.json` |
| f3 | Answer type of `phone_number`, `nps`, `matrix`, `contact_info`, `multi_format`, `signature`, `calendly`, `google_calendar` | UNVERIFIED | https://www.typeform.com/developers/create/reference/retrieve-form/ ; the `answers[].field.type` enum in the schema lists only 17 field types; these eight are not in it and no example shows them |
| f4 | `hidden` on a response is an object keyed by hidden field name | VERIFIED | https://www.typeform.com/developers/responses/reference/retrieve-responses/ |
| f5 | A `file_upload` answer is `file_url`: `https://api.typeform.com/forms/{form_id}/responses/{response_id}/fields/{field_id}/files/{filename}` | VERIFIED | https://www.typeform.com/developers/responses/reference/retrieve-responses/ (example); `samples/responses.synthetic.json` |
| f6 | That URL is the "Get a file from a response" endpoint and "requires your personal access token" (Bearer auth); `inline=true` switches to `Content-Disposition: inline` | VERIFIED | https://www.typeform.com/developers/responses/reference/get-a-file-from-a-response/ |
| f7 | File URLs do not expire on a timer; files live as long as the response does | UNVERIFIED | a moderator answer on the vendor's community forum only (https://community.typeform.com/typeform-developers-44/api-retrieve-response-file-2046); no reference page states it. Download during fetch regardless |
| f8 | A bulk "download all files uploaded by respondents for a form" endpoint exists | VERIFIED | https://www.typeform.com/developers/responses/reference/download-all-files-uploaded-by-respondents-for-a-form/ (listed in the reference navigation; not read further) |

## Verdict for the plan

Feasible as planned. The matrix's one UNVERIFIED claim (logic jumps, hidden fields and variables
are exposed by `GET /forms/{id}`) is VERIFIED from Typeform's own reference and walkthrough, so
the "third-party confirmation only" caveat can be dropped. The mapping holds: `logic[]` is an
ordered, first-match jump list per field, which becomes `steps` + `visibleWhen` when every jump
target is forward; `hidden[]` becomes `prefill`; `variables.score`/`price` arithmetic becomes a
`calculation` (or is reported where an action reads another variable).

Cut or defer:

- Answers of the eight field types whose answer shape is undocumented (f3) are imported as text
  and reported until a real capture pins them.
- `outcome` jump targets (quiz outcomes), `calendly`, `google_calendar`, `payment` and
  `signature` fields have no Sovrium equivalent: report, do not convert.
- The 429 shape (c2, c3) is undocumented: the fetcher self-paces at 2 requests per second per
  account and treats any 429 as "back off and retry" without relying on `Retry-After`.
- EU accounts need the base URL chosen by the operator (a1); the fetcher takes it as an option.
