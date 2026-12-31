# Webflow automation facts for `sovrium import` (site webhooks and forms)

Retrieved 2026-10-19.

Primary sources: the Data API v2 reference served as Markdown by `developers.webflow.com`
(base `https://developers.webflow.com/data/v2.0.0/`). No page is copied here.
The Logic sunset is the pages programme's fact and is linked, not re-researched:
[`../../../design-system-adapters/webflow/2.2.2/facts.md`](../../../design-system-adapters/webflow/2.2.2/facts.md).

## a. Logic

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| a1 | Webflow Logic flows can be exported or read | DISPROVED | pages facts row f6 (Logic disabled on all sites as of 2025-06-27): `../../../design-system-adapters/webflow/2.2.2/facts.md` |
| a2 | The Data API v2 has no endpoint for Logic flows | VERIFIED | https://developers.webflow.com/data/v2.0.0/llms.txt (no Logic entry in the reference index, 2026-10-19) |

## b. Site webhooks

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| b1 | `GET /v2/sites/{site_id}/webhooks` (scope `sites:read`, `Authorization: Bearer <token>`) returns `{webhooks: [{id, triggerType, url, workspaceId, siteId, filter, lastTriggered, createdOn}], pagination?}`; no paging parameters are documented | VERIFIED | https://developers.webflow.com/data/v2.0.0/reference/webhooks/list.md; `samples/list-webhooks.synthetic.json` |
| b2 | The list returns "App-created" webhooks; whether webhooks configured in the site dashboard (Site settings, Integrations) appear in it | UNVERIFIED | https://developers.webflow.com/data/v2.0.0/reference/webhooks/list.md ("List all App-created Webhooks registered for a given site"); no statement about dashboard ones. The import report must say a dashboard webhook may be missing |
| b3 | `filter` is only supported for `form_submission` and names the form: `{"name": "<form name>"}` | VERIFIED | https://developers.webflow.com/data/v2.0.0/reference/webhooks/create.md ("Only supported for the `form_submission` trigger type"); https://developers.webflow.com/data/v2.0.0/docs/working-with-webhooks.md; `samples/list-webhooks.synthetic.json` |
| b4 | Trigger types include form_submission, site_publish, page_created, page_metadata_updated, page_deleted, collection_item_created, collection_item_changed, collection_item_deleted, collection_item_published, collection_item_unpublished, ecomm_new_order, ecomm_order_changed, ecomm_inventory_changed, comment_created; only `form_submission` maps to a Sovrium trigger in v1 | VERIFIED | https://developers.webflow.com/data/v2.0.0/llms.txt (Webhooks > Events pages); https://developers.webflow.com/data/v2.0.0/docs/working-with-webhooks.md ("Event types" table) |
| b5 | At most 75 webhooks per trigger type per site; a failed delivery (non-200, redirect, TLS error, timeout) is retried 3 times, 10 minutes apart; repeated failures deactivate the webhook | VERIFIED | https://developers.webflow.com/data/v2.0.0/docs/working-with-webhooks ("Limits", "Webhook retries"); https://developers.webflow.com/data/v2.0.0/reference/webhooks/create.md |

## c. The `form_submission` payload and signature

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| c1 | The delivery is a POST with JSON `{triggerType: "form_submission", payload: {...}}` | VERIFIED | https://developers.webflow.com/data/v2.0.0/reference/webhooks/events/form-submission; `samples/form-submission-event.synthetic.json` |
| c2 | `payload` fields: `name` (form name), `siteId`, `data` (object keyed by field NAME), `schema` (list), `submittedAt`, `id` (documented as "the ID of the event"), `formId` (documented as "The ID of the form submission"), `formElementId` (nullable), `localeId` (nullable) | VERIFIED | https://developers.webflow.com/data/v2.0.0/reference/webhooks/events/form-submission |
| c3 | `payload.schema` items are `{fieldName, fieldType, fieldElementId}` with `fieldType` one of FormTextInput, FormTextarea, FormCheckboxInput, FormRadioInput, FormFileUploadInput | VERIFIED | https://developers.webflow.com/data/v2.0.0/reference/webhooks/events/form-submission |
| c4 | `id` versus `formId`: the reference's descriptions look swapped (`formId` is described as the submission id); which one is the FORM's id | UNVERIFIED | https://developers.webflow.com/data/v2.0.0/reference/webhooks/events/form-submission; the guide's two examples give different `formId` values for the same site. Key the Sovrium trigger on `name` + `formElementId` until a real delivery is captured |
| c5 | Values in `data` are not uniformly strings: the doc's example answers a phone number as a number | VERIFIED | https://developers.webflow.com/data/v2.0.0/reference/webhooks/events/form-submission; `samples/form-submission-event.synthetic.json` |
| c6 | Signed deliveries carry `x-webflow-timestamp` (Unix epoch ms) and `x-webflow-signature` (hex HMAC-SHA256 of `timestamp + ":" + JSON body`) | VERIFIED | https://developers.webflow.com/data/v2.0.0/docs/working-with-webhooks ("Validating request signatures") |
| c7 | Signing key: the webhook's own `secretKey` for webhooks created with a site token after 2025-04-14; the OAuth app's client secret for app-created ones | VERIFIED | https://developers.webflow.com/data/v2.0.0/docs/working-with-webhooks |
| c8 | Webhooks created in the Webflow dashboard carry NO signature headers | VERIFIED | https://developers.webflow.com/data/v2.0.0/docs/working-with-webhooks ("webhooks created through the dashboard will not include the request headers needed to validate request signatures") |
| c9 | Replay window: reject a delivery older than 5 minutes (300 000 ms) | VERIFIED | https://developers.webflow.com/data/v2.0.0/docs/working-with-webhooks |

## d. Forms API (could also feed the forms import)

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| d1 | `GET /v2/sites/{site_id}/forms` (scope `forms:read`) lists forms: `{forms: [{id, displayName, createdOn, lastUpdated, fields, responseSettings, siteId, siteDomainId, pageId, pageName, formElementId, workspaceId}], pagination: {limit, offset, total}}`, offset/limit, max 100 | VERIFIED | https://developers.webflow.com/data/v2.0.0/reference/forms/forms/list.md; `samples/list-forms.synthetic.json` |
| d2 | In the LIST response `fields` is an array of single-key objects `[{<fieldId>: {...}}]`; in `GET /v2/forms/{form_id}` it is one object keyed by field id | VERIFIED | https://developers.webflow.com/data/v2.0.0/reference/forms/forms/list.md and https://developers.webflow.com/data/v2.0.0/reference/forms/forms/get.md; `samples/list-forms.synthetic.json`, `samples/get-form.synthetic.json` |
| d3 | A form field is `{displayName, type, placeholder, userVisible}` with `type` one of Plain, Email, Password, Phone, Number | VERIFIED | https://developers.webflow.com/data/v2.0.0/reference/forms/forms/get.md |
| d4 | The Forms API exposes no validation, required flag, options of a select/radio, or conditional logic | VERIFIED | https://developers.webflow.com/data/v2.0.0/reference/forms/forms/get.md (the field object has only the four keys of d3) |
| d5 | Submissions: `GET /v2/sites/{site_id}/forms/{form_id}/submissions` (offset/limit, max 100) and `GET /v2/sites/{site_id}/form_submissions?elementId=` (all forms of a site, or one form across component instances), each `{formSubmissions: [{id, displayName, siteId, workspaceId, dateSubmitted, formResponse, localeId, formId}], pagination}` | VERIFIED | https://developers.webflow.com/data/v2.0.0/reference/forms/form-submissions/list-submissions.md; https://developers.webflow.com/data/v2.0.0/reference/forms/form-submissions/list-submissions-by-site.md; `samples/list-form-submissions.synthetic.json` |
| d6 | The path `GET /v2/forms/{form_id}/submissions` is documented | DISPROVED | the current reference documents the site-scoped paths of d5 only (https://developers.webflow.com/data/v2.0.0/llms.txt, Forms section) |
| d7 | A form is component-scoped: a form used in a component yields one form per instance, unified by `formElementId` | VERIFIED | https://developers.webflow.com/data/v2.0.0/reference/forms/form-submissions/list-submissions-by-site.md |

## e. Rate limits

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| e1 | The same Data API limits apply: 60 or 120 requests per minute by plan, 429 with `Retry-After` | VERIFIED | https://developers.webflow.com/data/v2.0.0/reference/rate-limits; `samples/error-429.synthetic.json` |

## f. Plan matrix rows marked ⚠

The Webflow automations row has no ⚠. Its claims are checked anyway:

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| f1 | Site webhooks (`form_submission`) are the only automation surface | VERIFIED | a1, a2, b1, b4; https://developers.webflow.com/data/v2.0.0/llms.txt |
| f2 | Logic was sunset on 2025-06-27 | VERIFIED | pages facts row f6; pages facts (`../../../design-system-adapters/webflow/2.2.2/facts.md`) |
| f3 | Only form webhooks become `form` triggers | VERIFIED | b4 (the other triggers have no Sovrium counterpart in v1; they are listed in the report); https://developers.webflow.com/data/v2.0.0/docs/working-with-webhooks.md |

## h. What the fake vendor server reproduces

| # | Fact | Verdict | Source |
| --- | --- | --- | --- |
| h1 | Each pinned form's submissions are served under its own form id, each `formResponse` keyed by exactly the field labels `samples/list-forms.synthetic.json` declares for that form (any other form id falls back to `samples/list-form-submissions.synthetic.json`) | VERIFIED | `samples/list-form-submissions-email-form.synthetic.json`, `samples/list-form-submissions-name-form.synthetic.json`, `samples/list-form-submissions-quote-request.synthetic.json` ; https://developers.webflow.com/data/v2.0.0/reference/forms/form-submissions/list-submissions.md |
| h2 | A second site, `6a1b2c3d4e5f6a7b8c9d0e1f`, holds one form, Member sign-up, with a field of type `Password` (d3), three submissions that answer it, and no webhook; it is a separate site so the first site's three forms and their counts stay as they are | VERIFIED | `samples/list-forms-member-site.synthetic.json`, `samples/list-form-submissions-member-sign-up.synthetic.json`, `samples/list-webhooks-member-site.synthetic.json` |
| h3 | A token without `sites:read` gets a 403 on the webhooks list in the v2 error envelope `{message, code, externalReference, details}`; the `code` value `missing_scopes` | UNVERIFIED | envelope: https://developers.webflow.com/data/reference/error-handling ; `samples/error-403.synthetic.json` is served only when a spec passes the fake server's `refuse` option |

## Verdict for the plan

- **Feasible and small.** `import fetch` lists the site's webhooks, keeps the
  `form_submission` ones, and reads `GET /v2/sites/{site_id}/forms` to resolve each
  `filter.name` to a form with its fields. Each becomes a Sovrium `form` trigger; the
  webhook's target URL is reported (it pointed at a third party), never re-used.
- **Report, do not guess**: dashboard-created webhooks may be absent from the list (b2), and
  the `id`/`formId` meaning is unclear (c4). Every non-form trigger type is listed under "not
  importable".
- **Forms import bonus (defer to the forms wave):** the Forms API gives names and five field
  types but no options, validation or logic (d3, d4); submissions are readable (d5). Worth a
  thin `webflow` forms adapter later, not in this wave.
- **Logic: nothing to import** (a1).
