# US-ADMIN-FORMS-LIST: List configured forms with operator-grade extras

> **Feature Area**: Admin Dashboard API — Forms
> **Schemas**:
>
> - API — `src/domain/models/api/admin/forms/list.ts`
> - API shared (`_admin` envelope) — `src/domain/models/api/admin/envelope/admin-envelope.ts`
> - API shared (cursor pagination) — `src/domain/models/api/cursor-pagination.ts`
> - API shared (audit emit) — `src/domain/models/api/admin/audit-log/action-catalog.ts` (`form.list.queried`, `form.detail.queried`)
> - Public counterpart (extended, never duplicated) — `src/domain/models/api/forms/forms.ts` (`formSummarySchema`)
> - Route handler — `src/presentation/api/admin/forms-routes.ts`
>
> **API Routes**:
>
> - `GET /api/admin/forms`
> - `GET /api/admin/forms/:formName`
>
> **E2E Specs**: `specs/admin/forms/list.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

`GET /api/admin/forms` lists every form the app declares, and `GET /api/admin/forms/:formName` reads one. Forms come from the app schema's `app.forms[]` array, decorated with runtime aggregates; they are not rows of a table.

1. **`?include_deleted`** is accepted and changes nothing here (ADR-012 D2). Four admin lists declare it (automation runs, forms, form submissions and buckets) and only the form submissions list honours it. Forms are declared in the configuration, so none can be soft-deleted: `true`, `false` and no parameter answer the same forms.
2. **The `_admin` block** is the shared `_admin: { lastModifiedBy, deletedAt, metadata? }` of `envelope/admin-envelope.ts` (ADR-012 D3). Forms are not mutated through the API, so `lastModifiedBy` is null on every row and the dashboard renders "—" for the actor pill. `auditTrailCount` is the count of audit-log entries whose `resource.type='form'` and `resource.id=<formName>`. Domain extras (submission count, field count, last submission timestamp) nest under `_admin.metadata.*`; they do NOT expand the shared block.
3. **Audit codes** are per endpoint: `form.list.queried` and `form.detail.queried`, in the singular `form.*` namespace of `form.submission.received` and `form.submission.deleted`.

### Why the list and the detail are one story

The detail endpoint shares the `_admin` envelope shape, RBAC tier, and audit-trail-count derivation, and together they are the form-triage flow ("list configured forms → drill into one form's submission throughput"). It answers 404 for unknown form names (anti-enumeration, NOT 400).

### Vision alignment (docs/vision/VISION.md)

A configuration-driven application platform must let its operators answer "which of my configured forms are receiving traffic, and which are silently misconfigured (zero submissions over 30 days)?" without scrolling through the app schema YAML. Sovrium's forms surface is the platform's main customer-data-entry pipeline; operators need a single tile that lists every configured form with a submission count, a "last submitted" timestamp, and a link to drill into the form's submissions surface. This endpoint is that tile.

---

## US-ADMIN-FORMS-LIST: List configured forms with operator-grade extras

> **Three personas** — same endpoint, three role contexts. RBAC tiers are set by ADR-012; the operator and auditor tiers read the identical response shape.

**As a** Sovrium admin, **I want to** list every configured form with cursor pagination, filter by free-text search over title and name, see the operator-grade `_admin` block on every item (with submission count and last-submission timestamp under `metadata`), **so that** I can spot which forms are silently misconfigured (zero submissions over their availability window) without scrolling through the app schema YAML.

**As a** Sovrium operator, **I want to** read the same list and per-form detail, **so that** I can include form throughput summaries in weekly status reports and decide which form needs an availability-window extension based on submission volume.

**As a** Sovrium auditor, **I want to** read the same shape my admins and operators see, **so that** my SOC2 / GDPR review documentation reflects the exact set of forms that produced the audit-log entries I am cross-checking.

### API Contract

| Endpoint                     | Method | Auth             | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ---------------------------- | ------ | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `/api/admin/forms`           | GET    | admin / operator | Returns the canonical `FormsListResponse` shape (cursor-paginated, items extended with `_admin`). Anti-enumeration 404 for any non-admin tier or unauthenticated. `Cache-Control: no-store` (cursor-paginated; per ADR-012 §"Cache-Control conventions"). Emits `form.list.queried` audit event on success per HTTP call (one emit, NOT one-per-cursor). Accepts cursor pagination (`?cursor`, `?limit` 1..200 default 50), filter (`?search`), and `?include_deleted`, accepted without a 400 and without effect (forms cannot be soft-deleted). The endpoint runs in both runtime modes (`postgres` and `sqlite-aio`). |
| `/api/admin/forms/:formName` | GET    | admin / operator | Returns a single `FormAdminItem`. 404 for any non-admin tier, unauthenticated, or when the form name does not match any entry in `app.forms[]` (anti-enum — same contract as the list). Emits `form.detail.queried`. `Cache-Control: no-store`. The path parameter is the kebab-case form name (matches `formNameSchema` from the public `/api/forms/:name` endpoint).                                                                                                                                                                                                                                                   |

### Response shape — list (canonical)

```jsonc
{
  "items": [
    {
      // ── public fields (extended verbatim from formSummarySchema) ──────────
      "id": 1,
      "name": "contact",
      "title": "Contact Us",
      "path": "/contact",
      "accessLevel": "public",
      "isOpen": true,
      // ── operator extras ────────────────────────────────────────────────
      "_admin": {
        "auditTrailCount": 5,
        "lastModifiedBy": null,
        "deletedAt": null,
        "metadata": {
          "fieldCount": 4,
          "submissionCount": 142,
          "lastSubmissionAt": "2026-05-08T09:23:11.000Z",
        },
      },
    },
    // ... up to ?limit (default 50) more items
  ],
  "nextCursor": null,
}
```

| Field                                      | Type                        | Source                                                                         | Constraint                                                                                                                                  |
| ------------------------------------------ | --------------------------- | ------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `items`                                    | array of `FormAdminItem`    | Cursor-paginated subset of `app.forms[]`                                       | Length ≤ `?limit` (default 50, max 200). Ordered ascending by `name` (stable for cursor pagination — names are unique within an app schema) |
| `items[].id`                               | positive int                | `app.forms[].id` (assigned at app-load time)                                   | Public schema field — extended verbatim                                                                                                     |
| `items[].name`                             | kebab-case string           | `app.forms[].name`                                                             | Public schema field — extended verbatim. Matches the regex `/^[a-z][a-z0-9-]*$/`                                                            |
| `items[].title`                            | string                      | `app.forms[].title`                                                            | Public schema field — extended verbatim                                                                                                     |
| `items[].path`                             | string / undefined          | `app.forms[].path`                                                             | Public schema field — extended verbatim. Custom public path; omitted when only the canonical `/forms/{name}` is served                      |
| `items[].accessLevel`                      | enum                        | Resolved from `app.forms[].access`                                             | Public schema field — extended verbatim. One of `public` / `authenticated` / `role-restricted`                                              |
| `items[].isOpen`                           | boolean                     | Derived from `app.forms[].availability` and current time                       | Public schema field — extended verbatim                                                                                                     |
| `items[]._admin.auditTrailCount`           | non-negative int            | `count(*) over audit_log where resource.type='form' AND resource.id=name`      | Same shape across every admin list                                                                                                          |
| `items[]._admin.lastModifiedBy`            | `actorSchema` / null        | Latest mutating audit-log row's `actor` block                                  | null on every row (forms are config-time, not mutated through the API)                                                                      |
| `items[]._admin.deletedAt`                 | ISO 8601 datetime / null    | Always `null` (forms cannot be soft-deleted)                                   | Always present, and always `null`                                                                                                           |
| `items[]._admin.metadata.fieldCount`       | non-negative int            | `app.forms[].fields.length`                                                    | Domain-specific extras nest under `metadata`, never alongside the canonical block                                                           |
| `items[]._admin.metadata.submissionCount`  | non-negative int            | `count(*) over form_submissions where form_name = items[].name`                | Total lifetime submissions for the form (does NOT scale with the request period; the dashboard always shows lifetime)                       |
| `items[]._admin.metadata.lastSubmissionAt` | ISO 8601 datetime / null    | `max(submitted_at) over form_submissions where form_name = items[].name`       | Null when the form has never received a submission                                                                                          |
| `nextCursor`                               | opaque base64 string / null | Encoded `(name)` of the last item — forms are sorted by name, names are unique | `null` signals stream end. Non-null is opaque — clients must NOT parse it (per `cursor-pagination.ts` contract)                             |

### Response shape — detail (single item, same `_admin` envelope)

```jsonc
{
  "id": 1,
  "name": "contact",
  "title": "Contact Us",
  "path": "/contact",
  "accessLevel": "public",
  "isOpen": true,
  "_admin": {
    "auditTrailCount": 5,
    "lastModifiedBy": null,
    "deletedAt": null,
    "metadata": {
      "fieldCount": 4,
      "submissionCount": 142,
      "lastSubmissionAt": "2026-05-08T09:23:11.000Z",
    },
  },
}
```

The detail endpoint is structurally identical to a single list item; the OpenAPI doc names it `FormsDetailResponse` so client SDKs differentiate the two response surfaces, but the runtime types are equal.

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                                                                                           | Status |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-FORMS-LIST-001        | `admin` role receives 200 with the canonical cursor envelope (parses against `formsListResponseSchema`)                                                                                                             | ✅     |
| ADMIN-FORMS-LIST-002        | `operator` role receives 200 with the same canonical shape                                                                                                                                                          | ✅     |
| ADMIN-FORMS-LIST-004        | Unauthenticated caller receives 404 (not 401/403) per anti-enumeration                                                                                                                                              | ✅     |
| ADMIN-FORMS-LIST-005        | Cursor pagination round-trips: first page returns `nextCursor`, applying that cursor returns the next batch, and the final page returns `nextCursor: null`                                                          | ✅     |
| ADMIN-FORMS-LIST-006        | Every item carries `_admin: { lastModifiedBy, deletedAt, metadata? }`, the **D3 consumption**. `auditTrailCount >= 0`; `lastModifiedBy` is null in v1; `deletedAt` is null on every form                            | ✅     |
| ADMIN-FORMS-LIST-007        | `?include_deleted=false` is accepted without a 400 and answers the same list as no parameter: the same forms, in the same order                                                                                     | ✅     |
| ADMIN-FORMS-LIST-008        | `?include_deleted=true` is accepted without a 400 and changes nothing: the same forms, in the same order, every `_admin.deletedAt` null, because a form is declared in the configuration and cannot be soft-deleted | ✅     |
| ADMIN-FORMS-LIST-009        | `?search=<q>` filters by case-insensitive substring match on `title` AND `name` (matches in either field qualify); empty result set returns `items: []` with HTTP 200 (NOT 404)                                     | ✅     |
| ADMIN-FORMS-LIST-011        | `GET /api/admin/forms/:formName` returns a single item with the same `_admin` block; emits `form.detail.queried` once per call; returns 404 for unknown form names (anti-enum)                                      | ✅     |
| ADMIN-FORMS-LIST-012        | A form declaring a `description` carries it on its `GET /api/admin/forms` item, word for word, and a form declaring none carries no `description` key                                                               | ✅     |
| ADMIN-FORMS-LIST-REGRESSION | Operator workflow: list configured forms → drill to one form's detail → audit log shows BOTH `form.list.queried` AND `form.detail.queried` entries scoped to the operator's actor id                                | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                              | Spec file                        |
| -------------------------------------------------------------------------- | -------------------------------- |
| ADMIN-FORMS-LIST-001 .. ADMIN-FORMS-LIST-011 + ADMIN-FORMS-LIST-REGRESSION | `specs/admin/forms/list.spec.ts` |

### Implementation References

- **API Schema (list)**: `src/domain/models/api/admin/forms/list.ts`
- **API Shared (`_admin` envelope)**: `src/domain/models/api/admin/envelope/admin-envelope.ts`
- **API Shared (cursor pagination)**: `src/domain/models/api/cursor-pagination.ts`
- **API Shared (audit emit catalog)**: `src/domain/models/api/admin/audit-log/action-catalog.ts` (`form.list.queried`, `form.detail.queried`)
- **Public counterpart (extended, never duplicated)**: `src/domain/models/api/forms/forms.ts` (`formSummarySchema`)
- **Route handler**: `src/presentation/api/admin/forms-routes.ts`
- **E2E Spec**: `specs/admin/forms/list.spec.ts`

---

## Out of scope

- **A public list endpoint** `/api/forms`: there is no public form-definition JSON contract of any kind. The public form routes (`GET /forms/:name`, `GET /forms/:name/embed`) serve rendered `text/html`, never a JSON form definition. `formSummarySchema` is the shared shape this admin endpoint extends.
- **Form submissions** (`GET /api/admin/forms/:name/submissions`): [`US-ADMIN-FORMS-SUBMISSIONS-LIST`](./submissions-list.md) and its siblings. This story gives submission aggregates only.
- **Form analytics** (completion rate, submissions per day): [`US-ADMIN-FORMS-ANALYTICS`](./analytics.md).
- **Form mutations** (create, update, delete forms via the API): forms are config-time entities defined in `app.forms[]`.

---

## Implementation Notes

- **The envelope is imported, never redeclared**: `adminEnvelopeSchema` from `envelope/admin-envelope.ts`; domain-specific extras (`fieldCount`, `submissionCount`, `lastSubmissionAt`) nest under `_admin.metadata.*`.
- **Schema reuse from the public shape**: the admin item schema is `formSummarySchema` extended with `_admin`. **Do not duplicate the canonical fields here.**
- **Cursor encoding for forms**: forms are sorted ascending by `name` (kebab-case is total-ordered, names are unique within an app schema). The cursor encodes the last seen `name`; a non-null cursor signals "fetch all forms with `name > <last>`".
- **One audit event per HTTP call**: a single `form.list.queried` event, regardless of how deep into the cursor stream the operator paginates.
- **`Cache-Control: no-store`** on the list and on the detail: neither answer is kept.
- **Both engines**: `app.forms[]` is in memory and the `form_submissions` aggregates run on PostgreSQL and SQLite alike.
- **`metadata.submissionCount` is a real `count(*)`** over `form_submissions` filtered by `form_name`; cursor pagination caps the response at 200 items and the index on `(form_name, submitted_at)` serves the count.

---

## Resolved decisions

| #   | Decision                                                                                                                                                                                                                               | Source                    |
| --- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------- |
| D2  | `?include_deleted`, `false` by default, is declared by four admin lists: automation runs, forms, form submissions and buckets. Only the form submissions list honours it; it has no effect here, because forms cannot be soft-deleted. | ADR-012 D2                |
| D3  | `_admin` namespace shape — `{ lastModifiedBy, deletedAt, metadata? }`, with `fieldCount`, `submissionCount` and `lastSubmissionAt` under `metadata`.                                                                                   | ADR-012 D3                |
| C1  | RBAC: `auditor` is the minimum tier — read is allowed for all three admin tiers (list AND detail).                                                                                                                                     | ADR-012                   |
| C2  | Anti-enumeration 404 for non-admin tiers, unauthenticated callers, AND unknown form names on the detail endpoint                                                                                                                       | ADR-012                   |
| C3  | `Cache-Control: no-store` on the list and on the detail                                                                                                                                                                                | Cache-Control conventions |
| C4  | Action codes `form.list.queried` AND `form.detail.queried` (singular `form.` namespace)                                                                                                                                                | ADR-012 D10               |
| C5  | Cursor pagination via `src/domain/models/api/cursor-pagination.ts` — opaque base64 cursor, `nextCursor: null` signals stream end. Limit 1..200, default 50.                                                                            | cursor-pagination.ts      |
| C6  | Schema reuse rule — the admin item extends `formSummarySchema` with `_admin` and NEVER redefines the canonical fields.                                                                                                                 | Schema reuse              |
