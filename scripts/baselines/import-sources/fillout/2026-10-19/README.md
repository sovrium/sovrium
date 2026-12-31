# Fillout (forms), snapshot 2026-10-19

Pins the Fillout REST API surfaces `sovrium import fetch` reads for a Fillout form. Kind served:
**forms**, but in practice **responses only**: the API exposes each question's id, label and type,
the submissions, calculations' results and URL parameters, and NOT the form's options, pages or
conditional logic (facts e2, e3).

Fetch surface (read-only):

- `GET https://api.fillout.com/v1/api/forms` (bare array, no pagination)
- `GET https://api.fillout.com/v1/api/forms/{formId}` (questions, calculations, urlParameters, scheduling, payments, quiz)
- `GET https://api.fillout.com/v1/api/forms/{formId}/submissions` (`limit` max 150, `offset`; `{ responses, totalResponses, pageCount }`)
- EU: `https://eu-api.fillout.com/v1/api`; self-hosted: the base URL shown in the API dashboard.
- Auth: `Authorization: Bearer <API key>` (Developer settings), or an OAuth access token.
- Rate limit: 5 calls per second per account or key; the 429 shape is undocumented.

Files:

- `facts.md`: every fact with a verdict, and the verdict for the plan.
- `samples/*.synthetic.json`: one job-application form and three submissions, built to the
  OpenAPI schemas (Fillout publishes no example payloads). File-answer values and their host are
  guesses and say so (facts f3, f4).

Real captures (`samples/*.real.json`, 2026-10-20) come from an unpublished `sovrium-fixture-fillout`
form, read with the organisation's Zite key (Fillout now lives inside Zite); the fake server
answers the real form list and the real 429.

Page contracts: None: this vendor has no page contract.
