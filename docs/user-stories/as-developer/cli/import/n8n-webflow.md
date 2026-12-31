# `sovrium import` — n8n instances and Webflow forms

> **Feature Area**: CLI — migrate an app out of another tool: the workflows of an n8n instance, and a Webflow site's forms, submissions and form webhooks
> **Schema**: `src/domain/models/import/canonical-flow.ts`, `src/domain/models/import/canonical-form.ts`, `src/domain/models/import/import-report.ts` (the `automations` and `forms` sections)
> **E2E Specs**: `specs/cli/import/fetch.spec.ts`, `specs/cli/import/automations.spec.ts`, `specs/cli/import/forms.spec.ts`
> **Decision**: ADR-022 amendment A14; DEC-739
> **Siblings**: [fetch](./fetch.md), [automations](./automations.md), [forms](./forms.md)
> **Status**: `[x]` Complete

---

## Overview

Two sources reach Sovrium through their APIs rather than an export file: an n8n instance, whose public API lists every workflow, and a Webflow site, whose Forms API lists its forms and their submissions and whose webhooks API lists the form webhooks that were its last remaining automations once Webflow switched Logic off.

```bash
export N8N_API_KEY=n8n_api_…
sovrium import fetch n8n:https://acme.app.n8n.cloud
export WEBFLOW_TOKEN=…
sovrium import fetch webflow:580e63e98c9a982ac9b8b741
sovrium import .sovrium-imports/webflow-… --config app.yaml --write --apply
```

### n8n

- **The fetch reads only.** It lists the workflows a page at a time, following n8n's cursor, asks n8n to leave out each workflow's pinned test data, and sends only `GET` requests. The API key travels in a header and is never written (`-001`).
- **The instance URL is checked before anything is read.** Plain `http` is refused unless the host is the loopback address; a URL carrying a user name, a password or a query is refused. A refusal never repeats the URL, which may hold a secret (`-002`).
- **A snapshot converts like an export file.** The same workflows, fetched or exported with `n8n export:workflow`, give the same automations, TODOs and report (`-005`). A workflow archived in n8n is imported too, disabled like every other, and the report notes it (`-006`).

### Webflow

- **The fetch reads the site's webhooks, every form and every form's submissions**, page by page, into `raw/webhooks.json`, `raw/forms/page-*.json` and `raw/forms/<formId>/submissions-*.json` (`-003`). A token without the scope to list webhooks or forms does not stop the fetch: the refusal is recorded in `raw/sovrium-unread.json`, and the import reports it (`-004`).
- **A form becomes a table-bound form** writing to a generated `<form>_responses` table, and its submissions are seeded as that table's records (`-009`). A Password field is never imported, neither the field nor any answer it received (`-010`).
- **A `form_submission` webhook becomes one disabled automation** triggered by the imported form, whose HTTP step posts the submission. The report says the webhook now fires from Sovrium, so the one in Webflow should be deleted once the automation is switched on. Webflow Logic is listed as not imported, because Webflow's Data API has no endpoint for it (`-007`).

### A URL that is a credential is never written

A Zapier catch hook, an n8n webhook path, a Webflow webhook's target, or any URL with a token, key, secret or signature in its query lets whoever holds it call the endpoint. An imported HTTP step pointing at one reads it from `$env.<NAME>` instead; the import declares `NAME` in `env[]`, not required, and the report tells the operator to set it, naming only the host. The literal URL appears nowhere in the written config (`-008`).

### Inspiration

- **n8n's own export** strips credentials but keeps pinned test data, which can hold customer records; asking the API to exclude it keeps that data out of the snapshot.
- **Zapier's and Make's own migration guides** tell users to rotate every catch-hook URL after an export, because the URL is the secret; never writing it keeps it out of a config that is committed.

---

## US-CLI-IMPORT-N8N-WEBFLOW: Move My n8n Workflows and Webflow Forms Without Leaking Their Secrets

**As a** developer leaving n8n or Webflow,
**I want to** fetch an n8n instance's workflows and a Webflow site's forms, submissions and form webhooks, and convert them into disabled automations and table-bound forms,
**so that** nothing has to be exported by hand, and no URL that works as a password ends up in my config.

### Configuration

```bash
sovrium import fetch n8n:https://acme.app.n8n.cloud --out ./n8n-snapshot
sovrium import ./n8n-snapshot --config app.yaml --write
sovrium import fetch webflow:580e63e98c9a982ac9b8b741 --out ./webflow-snapshot
sovrium import ./webflow-snapshot --config app.yaml --write --apply
```

### Acceptance Criteria

| Spec ID                    | Criterion                                                                                                                             | Status |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-IMPORT-N8N-WEBFLOW-001 | Fetching an n8n instance snapshots every page of its workflows with GET requests only, following the cursor and excluding pinned data | ✅     |
| CLI-IMPORT-N8N-WEBFLOW-002 | An n8n URL over plain http off the loopback host, or carrying a user name, a password or a query, is refused without being repeated   | ✅     |
| CLI-IMPORT-N8N-WEBFLOW-003 | Fetching a Webflow site writes its webhooks, its form pages and each form's submission pages                                          | ✅     |
| CLI-IMPORT-N8N-WEBFLOW-004 | A Webflow site whose webhooks cannot be listed is still fetched, and the snapshot records what was not read                           | ✅     |
| CLI-IMPORT-N8N-WEBFLOW-005 | An n8n snapshot converts into the same automations and report as the same workflows exported to a file                                | ✅     |
| CLI-IMPORT-N8N-WEBFLOW-006 | A workflow archived in n8n is imported disabled, and the report notes it was archived                                                 | ✅     |
| CLI-IMPORT-N8N-WEBFLOW-007 | A Webflow form webhook becomes a disabled automation triggered by the imported form, posting to a URL read from the environment       | ✅     |
| CLI-IMPORT-N8N-WEBFLOW-008 | An HTTP step whose URL is a credential reads it from an environment variable the import declares, and the URL is written nowhere      | ✅     |
| CLI-IMPORT-N8N-WEBFLOW-009 | Webflow forms become forms writing to their own responses tables, and their submissions are seeded as records                         | ✅     |
| CLI-IMPORT-N8N-WEBFLOW-010 | A Webflow Password field is never imported, neither the field nor any answer it received                                              | ✅     |

### Regression Tests

The criteria are steps of the regressions of the files that hold them: `CLI-IMPORT-FETCH-REGRESSION`, `CLI-IMPORT-AUTOMATIONS-REGRESSION` and `CLI-IMPORT-FORMS-REGRESSION`.

### Implementation References

- **Fetchers**: `src/infrastructure/egress/import/n8n.ts`, `src/infrastructure/egress/import/webflow-forms.ts`.
- **Adapters**: `n8n-snapshot-adapter-service.ts`, `webflow-form-adapter-service.ts`, and the webhook flows beside them.
- **Credential URLs**: `capability-url-service.ts`, applied to every imported HTTP step whatever its source.
- **Fixtures**: the n8n and Webflow contracts under `scripts/baselines/import-sources/{n8n,webflow}/`, served by the fake vendor server.

---

## Coverage Summary

| User Story                | Title                                                                 | Spec Count | Status   |
| ------------------------- | --------------------------------------------------------------------- | ---------- | -------- |
| US-CLI-IMPORT-N8N-WEBFLOW | Move My n8n Workflows and Webflow Forms Without Leaking Their Secrets | 10         | Complete |
