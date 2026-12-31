# US-ADMIN-FORMS-SUBMISSIONS-BULK: Bulk-fetch form submissions by id array

> **Feature Area**: Admin Dashboard API — Forms / Submissions
> **Schemas**:
>
> - API bulk — `src/domain/models/api/admin/forms/submissions-bulk.ts`
> - API shared (envelope) — `src/domain/models/api/admin/envelope/admin-envelope.ts`
> - API shared (audit emit) — `src/domain/models/api/admin/audit-log/action-catalog.ts` (`form.submission.bulk.queried`)
>
> **API Routes**:
>
> - `POST /api/admin/forms/:formName/submissions/_bulk` — bulk fetch by id array
>
> **E2E Specs**: `specs/admin/forms/submissions-bulk.spec.ts`
> **Status**: `[x]` Complete
> **Sibling stories**: [`US-ADMIN-FORMS-SUBMISSIONS-LIST`](./submissions-list.md), [`US-ADMIN-FORMS-SUBMISSION-DETAIL`](./submission-detail.md). The Resolved decisions section in `submission-detail.md` carries D6 and D7; D8 (the `_bulk` URL convention) is below.

---

## Overview

The BULK endpoint accepts up to 100 submission ids in a POST body, returns the matching submissions in REQUEST order with the `_admin` envelope, and DELIBERATELY never includes `body` regardless of env var state. Its URL follows the `_bulk` convention (ADR-012 D8).

### Vision alignment (docs/vision/VISION.md)

A self-hosted, configuration-driven application platform must let its operators read several specific submissions in one round-trip without paginating the cursor list. This is the bulk-read shape: an explicit id array → an envelope-wrapped item array in the same order, with a single audit emit per request. Operators auditing a list of flagged submission ids (e.g. from a sibling spam-detection report) can hydrate them all at once.

---

## US-ADMIN-FORMS-SUBMISSIONS-BULK: Bulk-fetch form submissions by id array

> **Three personas** — same endpoint, three role contexts. RBAC tiers: minimum `auditor` for read; bulk NEVER reveals body regardless of env var or role. The story narrative below covers the admin tier; the operator and auditor tiers consume the identical response shape.

**As a** Sovrium admin, **I want to** bulk-fetch up to 100 submissions in one network call by passing an explicit id array, **so that** I can hydrate a list of flagged submissions (from a sibling spam-detection or compliance report) without paginating the cursor list.

**As a** Sovrium operator, **I want to** read the same bulk shape, **so that** I can correlate user-reported issues against a known set of submission ids without writing my own loop over the detail endpoint.

**As a** Sovrium auditor, **I want to** read the same bulk shape with metadata only (no field bodies), **so that** my SOC2 / GDPR review can hydrate a date-range list of submissions in one round-trip without exposing the contents of those submissions to my read-only tier.

### API Contract

| Endpoint                                       | Method | Auth             | Notes                                                                                                                                                                                                                                                                                         |
| ---------------------------------------------- | ------ | ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/admin/forms/:formName/submissions/_bulk` | POST   | admin / operator | Bulk read by id array. Body: `{ ids: string[] }` (1-100 UUIDs). Order preserved; missing ids drop silently. >100 returns 400 `too-many-ids`. NEVER includes `body` field regardless of env. Emits ONE `form.submission.bulk.queried` per request (NOT one-per-id). `Cache-Control: no-store`. |

The endpoint runs in both runtime modes (`postgres` and `sqlite-aio`).

### Request body

```jsonc
{
  "ids": [
    "1a2b3c4d-5e6f-7a8b-9c0d-e1f2a3b4c5d6",
    "2b3c4d5e-6f7a-8b9c-0d1e-2f3a4b5c6d7e",
    "3c4d5e6f-7a8b-9c0d-1e2f-3a4b5c6d7e8f",
  ],
}
```

### Response shape — bulk

```jsonc
{
  "items": [
    /* admin-envelope items in REQUEST order; missing ids dropped silently */
    {
      "id": "1a2b3c4d-5e6f-7a8b-9c0d-e1f2a3b4c5d6",
      "formName": "contact-us",
      "submittedAt": "2026-05-09T08:14:32.000Z",
      "status": "received",
      "_admin": {
        "auditTrailCount": 3,
        "lastModifiedBy": null,
        "deletedAt": null,
        "metadata": { "ipAddress": "203.0.113.7" },
      },
    },
    // ... more items in request order
  ],
}
```

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                          | Status |
| -------------------------------------- | -------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-FORM-SUBMISSIONS-BULK-001        | `admin` role receives 200 with `{ items: [...] }` for a valid id array                             | ✅     |
| ADMIN-FORM-SUBMISSIONS-BULK-002        | `operator` role receives 200 with the same shape                                                   | ✅     |
| ADMIN-FORM-SUBMISSIONS-BULK-004        | Unauthenticated caller receives 404 (anti-enum)                                                    | ✅     |
| ADMIN-FORM-SUBMISSIONS-BULK-005        | Items appear in REQUEST order; missing/unknown ids drop silently from the response                 | ✅     |
| ADMIN-FORM-SUBMISSIONS-BULK-006        | Empty `ids` array returns 400 (a meaningful bulk read needs at least one id)                       | ✅     |
| ADMIN-FORM-SUBMISSIONS-BULK-007        | 101+ ids return 400 `{ error: 'too-many-ids' }`                                                    | ✅     |
| ADMIN-FORM-SUBMISSIONS-BULK-008        | Single `form.submission.bulk.queried` audit entry emitted per call (NOT one per id)                | ✅     |
| ADMIN-FORM-SUBMISSIONS-BULK-REGRESSION | Operator submits 3 forms, bulk-fetches all 3 by id array, sees them in request order with envelope | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                                   | Spec file                                    |
| ------------------------------------------------------------------------------- | -------------------------------------------- |
| ADMIN-FORM-SUBMISSIONS-BULK-001 .. 008 + ADMIN-FORM-SUBMISSIONS-BULK-REGRESSION | `specs/admin/forms/submissions-bulk.spec.ts` |

### Implementation References

- **API Schema (bulk)**: `src/domain/models/api/admin/forms/submissions-bulk.ts`
- **API Shared (`_admin` envelope)**: `src/domain/models/api/admin/envelope/admin-envelope.ts`
- **API Shared (audit emit catalog)**: `src/domain/models/api/admin/audit-log/action-catalog.ts` (`form.submission.bulk.queried`)
- **E2E Spec**: `specs/admin/forms/submissions-bulk.spec.ts`

---

## Out of scope (sibling stories)

- **Submission list / detail** — `US-ADMIN-FORMS-SUBMISSIONS-LIST` and `US-ADMIN-FORMS-SUBMISSION-DETAIL` (siblings).
- **Body reveal in bulk** — explicitly out of scope; bulk NEVER reveals body regardless of env var or role. Reveal is per-resource on the detail endpoint so each reveal produces ONE audit entry.
- **Bulk mutation** — this story is read-only.

---

## Implementation Notes

- **The handler** validates `ids.length` (1-100), runs a single SELECT WHERE id = ANY($1), preserves request order via a Map lookup, drops missing ids silently.
- **Single emit per request** — the audit emit is per-request, NOT per-id. `metadata.idCount` carries the requested count (and `metadata.foundCount` the response count) so operators can audit drop ratios. Emitting one per id would burst the audit log on bulk reads.
- **Body field unconditionally absent** — bulk read is the canonical "list-like" read shape: just like the LIST endpoint, the body field is unconditionally absent regardless of `ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED`. Reveal lives only on the per-resource detail endpoint.
- **Cache-Control**: `no-store` (body-driven URL; reverse proxies couldn't match on URL anyway).
- **Order preservation** — items in the response array match the order of ids in the request. Missing or unknown ids drop silently (no `notFound: []` field — operators detect drops via `request.ids.length` vs `response.items.length` comparison).

---

## Resolved decisions

### D8 — `_bulk` URL convention

- URL shape: `POST /api/admin/<domain>/<resource>/_bulk` (underscore prefix).
- Method: POST (NOT GET) — long id arrays exceed safe URL length; POST body avoids reverse-proxy URL truncation.
- Request body: `{ ids: string[] }`. Min 1, max 100; over-max returns 400 `{ error: 'too-many-ids' }`.
- Response shape: `{ items: AdminItem[] }`. Order preserved per request. Missing ids drop silently (no `notFound: []` field — operators detect drops via length comparison).
- Cache-Control: `no-store` (body-driven URL; reverse proxies couldn't match on URL anyway).
- Audit emit: ONE `<domain>.<resource>.bulk.queried` per request, NOT one per id.
