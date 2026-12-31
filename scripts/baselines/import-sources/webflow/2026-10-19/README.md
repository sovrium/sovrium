# Webflow (automations) — import source contract

Pins the only automation surface Webflow still has: **site webhooks**, and in particular the
`form_submission` trigger, which `sovrium import` turns into a Sovrium `form` trigger. Webflow
Logic (its workflow builder) was sunset on 2025-06-27 and has nothing to import (pages facts
row f6). Retrieved 2026-10-19 from the Data API v2 reference.

Kind: **automations**. The same endpoints could also feed a later **forms** import: the Forms
API lists each site form with its fields and its submissions (see `facts.md` section c).

- **Fetch (online)** — `https://api.webflow.com`, `Authorization: Bearer <token>` (site token
  or OAuth Data Client token): `GET /v2/sites/{site_id}/webhooks` (scope `sites:read`),
  `GET /v2/sites/{site_id}/forms`, `GET /v2/forms/{form_id}`,
  `GET /v2/sites/{site_id}/forms/{form_id}/submissions` (scope `forms:read`, offset/limit,
  max 100).
- **Runtime contract** — the `form_submission` delivery Webflow POSTs to a URL:
  `{triggerType, payload: {name, siteId, data, schema, submittedAt, id, formId, formElementId}}`,
  signed with `x-webflow-timestamp` + `x-webflow-signature` (HMAC-SHA256 of
  `timestamp:body`). Sample: `samples/form-submission-event.synthetic.json`.

Every fact with its verdict and source: [`facts.md`](facts.md).

Page contracts: [`../../../design-system-adapters/webflow/2.2.2/`](../../../design-system-adapters/webflow/2.2.2/facts.md)
— shares the vendor; its row f6 holds the Logic sunset.
