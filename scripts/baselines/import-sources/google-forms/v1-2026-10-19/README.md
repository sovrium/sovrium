# Google Forms (Forms API v1), snapshot 2026-10-19

Pins the Google Forms API v1 surface `sovrium import fetch` reads for a **forms** import: the form
definition (items, sections, per-option branching, quiz grading) and its responses.

- **Kind**: forms.
- **Fetch surface**: `GET https://forms.googleapis.com/v1/forms/{formId}` and
  `GET https://forms.googleapis.com/v1/forms/{formId}/responses` (token pagination, up to 5000 per
  page). Uploaded files are Drive files, fetched with
  `GET https://www.googleapis.com/drive/v3/files/{fileId}?alt=media`.
- **Auth**: OAuth 2.0 bearer token, scopes `forms.body.readonly` and `forms.responses.readonly`
  (plus `drive.readonly` only when a file-upload question exists).
- **Limits**: per-minute quotas; 429 `RESOURCE_EXHAUSTED`, no documented `Retry-After`.
- **Offline input**: none.

Both samples are synthetic (Google publishes no full example body) and follow the REST reference
field by field; `facts.md` names every source. Branching lives on choice options only: the
section-level "go to" jump is not exposed (fact c4).

Page contracts: None: this vendor has no page contract.
