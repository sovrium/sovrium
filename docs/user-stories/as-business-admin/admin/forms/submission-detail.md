# US-ADMIN-FORMS-SUBMISSION-DETAIL: Read a single form submission with optional body reveal & inline audit

> **Feature Area**: Admin Dashboard API — Forms / Submissions
> **Schemas**:
>
> - API detail — `src/domain/models/api/admin/forms/submission-detail.ts`
> - API shared (envelope) — `src/domain/models/api/admin/envelope/admin-envelope.ts`
> - API shared (audit emit) — `src/domain/models/api/admin/audit-log/action-catalog.ts` (`form.submission.detail.queried`, `form.submission.body.revealed`)
>
> **API Routes**:
>
> - `GET /api/admin/forms/:formName/submissions/:submissionId` — detail with `?audit=N`, `?reveal=true`
>
> **E2E Specs**: `specs/admin/forms/submission-detail.spec.ts`
> **Status**: `[x]` Complete
> **Sibling stories**: [`US-ADMIN-FORMS-SUBMISSIONS-LIST`](./submissions-list.md), [`US-ADMIN-FORMS-SUBMISSIONS-BULK`](./submissions-bulk.md). The Resolved decisions section below carries D6 and D7 for the three.

---

## Overview

The DETAIL endpoint surfaces a single submission with two opt-in flags:

1. **`?audit=N` (ADR-012 D6)** — inlines the last `N` audit-log entries for this submission under `_admin.recentAuditTrail`. Cap: 1-50; over-max returns 400.
2. **`?reveal=true` (ADR-012 D7)** — admin-only flag that, when combined with `ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED=true`, surfaces the submission's `body` field. Reveal emits `form.submission.body.revealed` with severity `critical`.

### Vision alignment (docs/vision/VISION.md)

A self-hosted, configuration-driven application platform must let its operators inspect a specific form submission for triage AND preserve a chain-of-custody contract for any reveal. This endpoint is the operator's first compliance-grade read flow: bodies are off by default, the env var is operator-controlled (never a schema key, per ADR-069), and every reveal is auditable. This is what GDPR / SOC2 chain-of-custody looks like in practice.

---

## US-ADMIN-FORMS-SUBMISSION-DETAIL: Read a single form submission with optional body reveal & inline audit

> **Three personas** — same endpoint, three role contexts. RBAC tiers: minimum `auditor` for read; admin only for body reveal. The story narrative below covers the admin tier; the operator and auditor tiers consume the same default detail shape (without the body) and receive 403 when they request `?reveal=true`.

**As a** Sovrium admin, **I want to** read a single submission's detail with optional inline audit trail and gated body reveal, **so that** I can investigate a flagged submission end-to-end (metadata + recent audit trail + on-demand body) without context-switching to two other dashboards.

**As a** Sovrium operator, **I want to** read the same default detail (metadata + envelope, body absent), **so that** I can triage user-reported submission failures without admin-tier reveal permissions and without seeing PII the operator tier should not access.

**As a** Sovrium auditor, **I want to** read the default detail and request the inline audit trail (`?audit=N`), **so that** my SOC2 / GDPR review can correlate this submission with all `form.submission.*` audit-log entries scoped to it without a second round-trip.

### API Contract

| Endpoint                                               | Method | Auth             | Notes                                                                                                                                                                                                                                                                        |
| ------------------------------------------------------ | ------ | ---------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/admin/forms/:formName/submissions/:submissionId` | GET    | admin / operator | Detail. `?audit=N` (max 50) inlines `_admin.recentAuditTrail`; `?reveal=true` requires admin + `ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED=true` to populate `body`. Reveal emits `form.submission.body.revealed` (severity: `critical`). Anti-enum 404. `Cache-Control: no-store`. |

The endpoint runs in both runtime modes (`postgres` and `sqlite-aio`).

### Response shape — detail with both opt-ins

```jsonc
{
  "id": "1a2b3c4d-5e6f-7a8b-9c0d-e1f2a3b4c5d6",
  "formName": "contact-us",
  "submittedAt": "2026-05-09T08:14:32.000Z",
  "status": "received",
  "body": {
    "name": "Alice Johnson",
    "email": "alice@example.com",
    "message": "Hi, I have a question about your pricing.",
  },
  "_admin": {
    "auditTrailCount": 3,
    "lastModifiedBy": null,
    "deletedAt": null,
    "metadata": {
      "ipAddress": "203.0.113.7",
      "userAgent": "Mozilla/5.0 ...",
      "sourceUrl": "https://example.com/contact",
    },
    "recentAuditTrail": [
      // Up to N audit-log entries scoped to this submission
    ],
  },
}
```

### Acceptance Criteria

| Spec ID                                  | Criterion                                                                                                                                                                                                                                                                                                                                                                                                               | Status |
| ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-FORM-SUBMISSIONS-DETAIL-001        | `admin` role receives 200 with canonical detail shape                                                                                                                                                                                                                                                                                                                                                                   | ✅     |
| ADMIN-FORM-SUBMISSIONS-DETAIL-002        | `operator` role receives 200 with the same shape                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| ADMIN-FORM-SUBMISSIONS-DETAIL-004        | Unauthenticated caller receives 404 (anti-enum)                                                                                                                                                                                                                                                                                                                                                                         | ✅     |
| ADMIN-FORM-SUBMISSIONS-DETAIL-005        | Default detail (no flags) returns `_admin` block with `body` absent and `recentAuditTrail` absent                                                                                                                                                                                                                                                                                                                       | ✅     |
| ADMIN-FORM-SUBMISSIONS-DETAIL-006        | `?reveal=true` with env unset/false returns 403 `{ error: 'body-capture-disabled' }` (admin role)                                                                                                                                                                                                                                                                                                                       | ✅     |
| ADMIN-FORM-SUBMISSIONS-DETAIL-007        | `?reveal=true` with env=true and admin role returns 200 with `body` populated; emits `form.submission.body.revealed` (severity critical)                                                                                                                                                                                                                                                                                | ✅     |
| ADMIN-FORM-SUBMISSIONS-DETAIL-008        | `?reveal=true` with env=true and operator role returns 403 `body-capture-disabled` (admin-only reveal)                                                                                                                                                                                                                                                                                                                  | ✅     |
| ADMIN-FORM-SUBMISSIONS-DETAIL-010        | `?audit=51` returns 400 (over max, locked at 50)                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| ADMIN-FORM-SUBMISSIONS-DETAIL-011        | Every successful call emits `form.submission.detail.queried`                                                                                                                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-FORM-SUBMISSIONS-DETAIL-012        | `?reveal=false` (and `0`, or any value other than `true` and `1`) reveals nothing: no `body`, no `form.submission.body.revealed` event. The detail reads `reveal` exactly as the submissions list does                                                                                                                                                                                                                  | ✅     |
| ADMIN-FORM-SUBMISSIONS-DETAIL-013        | The detail's `_admin` block names who sent the submission and the record it created, as the list does, and lists in `runs` every automation run it started (`id`, `automation`, `status`): the run of a `form` trigger on this form for this submission and the run a record trigger started for the record it created, each a run `GET /api/admin/automations/runs/:runId` answers, and never another submission's run | ✅     |
| ADMIN-FORM-SUBMISSIONS-DETAIL-REGRESSION | Operator submits form, admin reveals body with env=true, audit log shows the reveal entry                                                                                                                                                                                                                                                                                                                               | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                                       | Spec file                                     |
| ----------------------------------------------------------------------------------- | --------------------------------------------- |
| ADMIN-FORM-SUBMISSIONS-DETAIL-001 .. 013 + ADMIN-FORM-SUBMISSIONS-DETAIL-REGRESSION | `specs/admin/forms/submission-detail.spec.ts` |

### Implementation References

- **API Schema (detail)**: `src/domain/models/api/admin/forms/submission-detail.ts`
- **API Shared (`_admin` envelope)**: `src/domain/models/api/admin/envelope/admin-envelope.ts`
- **API Shared (audit emit catalog)**: `src/domain/models/api/admin/audit-log/action-catalog.ts` (`form.submission.detail.queried`, `form.submission.body.revealed`)
- **E2E Spec**: `specs/admin/forms/submission-detail.spec.ts`

---

## Out of scope (sibling stories)

- **Submission list** — `US-ADMIN-FORMS-SUBMISSIONS-LIST` (sibling).
- **Submission bulk read** — `US-ADMIN-FORMS-SUBMISSIONS-BULK` (sibling). Bulk NEVER includes `body` regardless of env.
- **Body capture for table records** — records are NOT bodies in the D7 sense (they are the canonical domain data; access is governed by table-level permissions, not by the dashboard env var).

---

## Implementation Notes

- **`?audit=N` consumes the audit-log read API** — the handler issues a follow-up read against `/api/admin/audit-log` filtered by `resourceId=:submissionId`; the items are surfaced as opaque `unknown[]` at the API contract level (consumers parse them against the audit-log endpoint's response schema). This avoids coupling forms-submissions schemas to audit-log schema versioning.
- **`Cache-Control: no-store`**, with or without `?audit=N`.
- **Reveal is admin-only** — operator and auditor calling `?reveal=true` get the SAME 403 `body-capture-disabled` payload (same code, same status). This is intentionally indistinguishable from the env-disabled case so admin UIs render the same banner without leaking which gate failed.
- **403 (NOT 404) for body-capture-disabled** — the route exists for the caller's tier; the operator's policy is the gate. 403 with stable error code lets admin UIs render a "Body capture disabled" banner.
- **Reveal audit emit** — `form.submission.body.revealed` with `severity: critical`, actor populated, resource = the revealed submission. ONE emit per reveal (NOT one per body field).

---

## Resolved decisions — D6, D7 and D8

The three ADR-012 decisions the submission reads share.

### D6 — `?audit=N` inline-audit-trail opt-in

- Query parameter name: `audit` (singular, not `auditTrail`, not `with_audit`).
- Value type: positive integer 1-50. Over-max: 400 invalid query (NOT silent clamping).
- Default behavior: omitted means no inline trail (the field is ABSENT from the response, not `null`, not `[]`).
- Response location: `_admin.recentAuditTrail` (under the envelope's optional namespace).
- Item shape: opaque `unknown[]` at the API contract level — the consumer parses each entry against the audit-log endpoint's response schema. This avoids coupling forms-submissions schemas to audit-log schema versioning.
- Cache-Control: `no-store`, with or without `?audit=N`.

### D7 — `ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED` env var

- Env var name: `ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED`. Generic (not `ADMIN_FORM_BODIES_ALLOWED`) because the same flag governs forms / webhooks / emails / any future sensitive-body domain.
- Default: `false` (no body capture). Explicitly `false` in `.env.example` so the deploy-time decision is opt-in.
- Behavior matrix:

  | env var     | role     | endpoint | `?reveal=true` | result                                                                              |
  | ----------- | -------- | -------- | -------------- | ----------------------------------------------------------------------------------- |
  | unset/false | any      | list     | n/a            | body field absent (always)                                                          |
  | unset/false | any      | detail   | absent         | body field absent                                                                   |
  | unset/false | admin    | detail   | true           | 403 `{ error: 'body-capture-disabled' }`                                            |
  | true        | any      | list     | n/a            | body field absent (lists never reveal)                                              |
  | true        | any      | detail   | absent         | body field absent                                                                   |
  | true        | admin    | detail   | true           | 200 with body populated; emits `form.submission.body.revealed` (severity: critical) |
  | true        | operator | detail   | true           | 403 `body-capture-disabled` (admin-only reveal)                                     |
  | true        | auditor  | detail   | true           | 403 `body-capture-disabled` (admin-only reveal)                                     |
  | unset/false | any      | bulk     | n/a            | body field absent (always)                                                          |
  | true        | any      | bulk     | n/a            | body field absent (bulk never reveals)                                              |

- 403 (NOT 404) is intentional: the route exists for the caller's tier; the operator's policy is the gate. 403 with stable error code lets admin UIs render a "Body capture disabled" banner.
- Reveal audit emit: `form.submission.body.revealed` with `severity: critical`, actor populated, resource = the revealed submission. One emit per reveal (NOT one per body field).

The AI body reveal follows the same pattern with `AI_AUDIT_CAPTURE_BODIES_ALLOWED`.

### D8 — the `_bulk` URL convention

See [`US-ADMIN-FORMS-SUBMISSIONS-BULK`](./submissions-bulk.md): `POST /api/admin/<domain>/<resource>/_bulk { ids: string[] }`, 100 ids at most, order preserved, missing ids dropped silently, a single audit event per request.
