# Tally (forms), snapshot 2026-10-19

Pins the Tally REST API surfaces `sovrium import fetch` reads for a Tally form, and the
`FORM_RESPONSE` webhook payload. Kind served: **forms** (blocks, pages, conditional logic, hidden
and calculated fields, and the submissions that become records).

The plan marked the Tally API as unverified: it exists, with a published OpenAPI document
(https://developers.tally.so/api-reference/openapi.json).

Fetch surface (read-only):

- `GET https://api.tally.so/forms` (`page`, `limit` max 500; `{ items, page, limit, total, hasMore }`)
- `GET https://api.tally.so/forms/{formId}` (form, `settings`, `blocks[]` including `CONDITIONAL_LOGIC`)
- `GET https://api.tally.so/forms/{formId}/questions`
- `GET https://api.tally.so/forms/{formId}/submissions` (`page`, `limit` max 500, `hasMore`)
- Auth: `Authorization: Bearer <API key>`; the key has every permission of its user (no scopes).
- Send `tally-version: 2025-02-01` or later: older keys otherwise get the pre-pagination array (facts a3, a4).
- Rate limit: 100 requests per minute, 429 when exceeded.

Files:

- `facts.md`: every fact with a verdict, and the verdict for the plan.
- `samples/list-forms.synthetic.json`: three forms in the `2025-02-01` envelope.
- `samples/form.synthetic.json`, `samples/questions.synthetic.json`, `samples/submissions.synthetic.json`:
  one event-registration form built to the OpenAPI schemas (no official example exists), with
  pages, a multiple choice, hidden and calculated fields, and two logic rules (one nested group).
- `reference/openapi-excerpt.json`: the schemas the import reads, copied from the OpenAPI document.

Real captures (`samples/*.real.*`, 2026-10-20) come from a free sandbox account: a DRAFT form
created with `POST /forms` from the synthetic layout, the form list, the empty questions and
submissions of a draft, and a 429. The fake server keeps the synthetic form and its 429 now
answers the real plain-text body.

Page contracts: None: this vendor has no page contract.
