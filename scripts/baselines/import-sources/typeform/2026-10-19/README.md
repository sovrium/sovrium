# Typeform (forms), snapshot 2026-10-19

Pins the Typeform Create API form definition and the Responses API, the two read surfaces
`sovrium import fetch` uses for a Typeform form. Kind served: **forms** (definition, logic jumps,
hidden fields, score/price variables, and the responses that become records).

Fetch surface (read-only):

- `GET https://api.typeform.com/forms` (list, `page` + `page_size` max 200)
- `GET https://api.typeform.com/forms/{form_id}` (fields, logic, hidden, variables, screens, settings)
- `GET https://api.typeform.com/forms/{form_id}/responses` (`page_size` max 1000, `before`/`after` cursors)
- `GET https://api.typeform.com/forms/{form_id}/responses/{response_id}/fields/{field_id}/files/{filename}` (file answers, token required)
- Auth: `Authorization: Bearer <personal access token>`, scopes `forms:read` + `responses:read`.
- EU accounts: `https://api.eu.typeform.com` or `https://api.typeform.eu` (see facts a1).
- Rate limit: 2 requests per second per account; the 429 shape is undocumented (facts c2, c3).

Files:

- `facts.md`: every fact with a verdict, and the verdict for the plan.
- `samples/list-forms.synthetic.json`, `samples/form.synthetic.json`: built to the published schema
  (no official example has populated fields). The form and `samples/responses.synthetic.json`
  share their field ids, so the two can be joined.
- `samples/form.real.json`, `samples/list-forms.real.json`, `samples/responses-empty.real.json`:
  captures from the `sovrium-fixture-intake` sandbox form (subdomain and workspace id scrubbed).
  The fake server keeps the synthetic form, which also covers groups and file uploads.
- `samples/responses-pro-path.real.json`: one real response through the Pro logic path
  (account subdomain and network id scrubbed).
- `samples/responses.synthetic.json`: four responses in the documented envelope, one with a `file_url`.

Page contracts: None: this vendor has no page contract.
