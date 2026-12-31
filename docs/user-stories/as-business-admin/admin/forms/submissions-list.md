# US-ADMIN-FORMS-SUBMISSIONS-LIST: List form submissions for a single form

> **Feature Area**: Admin Dashboard API — Forms / Submissions
> **Schemas**:
>
> - API list — `src/domain/models/api/admin/forms/submissions-list.ts`
> - API shared (envelope) — `src/domain/models/api/admin/envelope/admin-envelope.ts`
> - API shared (cursor) — `src/domain/models/api/cursor-pagination.ts`
> - API shared (audit emit) — `src/domain/models/api/admin/audit-log/action-catalog.ts` (`form.submission.list.queried`)
>
> **API Routes**:
>
> - `GET /api/admin/forms/:formName/submissions` — list (cursor-paginated)
>
> **E2E Specs**: `specs/admin/forms/submissions-list.spec.ts`
> **Status**: `[x]` Complete
> **Sibling stories**: [`US-ADMIN-FORMS-SUBMISSION-DETAIL`](./submission-detail.md), [`US-ADMIN-FORMS-SUBMISSIONS-BULK`](./submissions-bulk.md). The decisions the three share (D6, D7, D8) are in the **Resolved decisions** section of `submission-detail.md`.

---

## Overview

The LIST endpoint is cursor-paginated, filterable by status, date range and `include_deleted`, and carries the `body` field only when an admin asks for it under the detail endpoint's own reveal gate (DEC-612). Each item carries optional metadata (`ipAddress`, `userAgent`, `sourceUrl`).

### Vision alignment (docs/vision/VISION.md)

A self-hosted, configuration-driven application platform must let its operators inspect what users have submitted to the forms the configuration declared. Without this list endpoint, "configuration-driven" stops at the form definition: the runtime that received submissions is a black box. This list is the entry point of the operator's submissions-triage flow (list → drill into one → optional reveal) .

---

## US-ADMIN-FORMS-SUBMISSIONS-LIST: List form submissions for a single form

> **Three personas** — same endpoint, three role contexts. RBAC tiers: minimum `auditor` for list. The story narrative below covers the admin tier; the operator and auditor tiers consume the identical response shape.

**As a** Sovrium admin, **I want to** browse submissions for a single form with cursor pagination and lifecycle/date/soft-delete filters, **so that** I can triage failed submissions, audit recent activity, and identify spam patterns without dumping the database.

**As a** Sovrium operator, **I want to** read the same submissions list, **so that** I can correlate user-reported bugs with the submissions that produced them (e.g. "the contact form failed for me at 3pm") without admin-tier permissions.

**As a** Sovrium auditor, **I want to** read the submissions list with metadata only (no field bodies), **so that** my SOC2 / GDPR review documents what was submitted, when, and from where, without exposing the contents of those submissions to my read-only tier.

### API Contract

| Endpoint                                 | Method | Auth             | Notes                                                                                                                                                                                                                                                                                                                                 |
| ---------------------------------------- | ------ | ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/admin/forms/:formName/submissions` | GET    | admin / operator | Cursor-paginated list. Supports `?status`, `?from`, `?to`, `?include_deleted`, `?limit` (max 200), `?cursor`. Anti-enum 404 for non-admin tiers and unauthenticated callers. `Cache-Control: no-store`. Emits `form.submission.list.queried` audit event on success (severity: `info`). `body` is present only under the reveal gate. |

The endpoint runs in both runtime modes (`postgres` and `sqlite-aio`) . Reads from the `form_submissions` table.

### Response shape (canonical)

```jsonc
{
  "items": [
    {
      "id": "1a2b3c4d-5e6f-7a8b-9c0d-e1f2a3b4c5d6",
      "formName": "contact-us",
      "submittedAt": "2026-05-09T08:14:32.000Z",
      "status": "received",
      // body is absent unless the reveal gate passes
      "_admin": {
        "auditTrailCount": 3,
        "lastModifiedBy": null,
        "deletedAt": null,
        "metadata": {
          "ipAddress": "203.0.113.7",
          "userAgent": "Mozilla/5.0 ...",
          "sourceUrl": "https://example.com/contact",
        },
      },
    },
  ],
  "nextCursor": "eyJpZCI6IjFhMmIzYzRkLi4uIn0=",
}
```

### Field table (canonical submission — list view)

| Field                       | Type             | Source                                                 | Constraint                                                                 |
| --------------------------- | ---------------- | ------------------------------------------------------ | -------------------------------------------------------------------------- |
| `id`                        | UUID string      | `form_submissions.id`                                  | RFC 4122 v4                                                                |
| `formName`                  | slug             | `form_submissions.form_name`                           | Matches `/^[a-z0-9-]+$/`; equals the `app.forms[].name` of the parent form |
| `submittedAt`               | ISO 8601 UTC     | `form_submissions.submitted_at`                        | ISO 8601 datetime                                                          |
| `status`                    | enum             | `form_submissions.status`                              | One of `'received' \| 'processing' \| 'done' \| 'failed' \| 'spam'`        |
| `_admin.auditTrailCount`    | non-neg integer  | COUNT of audit entries with `resource.id = submission` | From shared envelope                                                       |     | `_admin.lastModifiedBy` | actor or null | last audit-log actor for this submission | From shared envelope |
| `_admin.deletedAt`          | ISO 8601 or null | `form_submissions.deleted_at`                          | Null when active                                                           |
| `_admin.metadata.ipAddress` | string?          | `form_submissions.ip_address`                          | Optional — absent for server-to-server submissions                         |
| `_admin.metadata.userAgent` | string?          | `form_submissions.user_agent`                          | Optional                                                                   |
| `_admin.metadata.sourceUrl` | string?          | extracted from request headers at submit time          | Optional                                                                   |

### Acceptance Criteria

| Spec ID                                | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    | Status |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| ADMIN-FORM-SUBMISSIONS-LIST-001        | `admin` role receives 200 with cursor-paginated envelope                                                                                                                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| ADMIN-FORM-SUBMISSIONS-LIST-002        | `operator` role receives 200 with the same shape                                                                                                                                                                                                                                                                                                                                                                                                                                                             | ✅     |
| ADMIN-FORM-SUBMISSIONS-LIST-004        | Unauthenticated caller receives 404 (anti-enum)                                                                                                                                                                                                                                                                                                                                                                                                                                                              | ✅     |
| ADMIN-FORM-SUBMISSIONS-LIST-005        | Cursor pagination works: page 1 returns N items + `nextCursor`; page 2 with `?cursor=…` returns the next slice                                                                                                                                                                                                                                                                                                                                                                                               | ✅     |
| ADMIN-FORM-SUBMISSIONS-LIST-006        | `?status=failed` returns only submissions whose status is `failed`                                                                                                                                                                                                                                                                                                                                                                                                                                           | ✅     |
| ADMIN-FORM-SUBMISSIONS-LIST-007        | `?include_deleted=true` includes soft-deleted submissions; default false omits them. The default is the flag left out: any value given, `false` included, is read as true                                                                                                                                                                                                                                                                                                                                    | ✅     |
| ADMIN-FORM-SUBMISSIONS-LIST-008        | Each item carries `_admin` block; `body` field is absent on every list item                                                                                                                                                                                                                                                                                                                                                                                                                                  | ✅     |
| ADMIN-FORM-SUBMISSIONS-LIST-009        | Successful call emits `form.submission.list.queried` (resource.type === `form.submission`)                                                                                                                                                                                                                                                                                                                                                                                                                   | ✅     |
| ADMIN-FORM-SUBMISSIONS-LIST-010        | `?q=` finds a submission beyond the first page by its SUBMITTER, whom no rendered column shows                                                                                                                                                                                                                                                                                                                                                                                                               | ✅     |
| ADMIN-FORM-SUBMISSIONS-LIST-011        | `?q=` also matches the submission `id` an operator pastes from a support ticket or an audit-log `resource.id`                                                                                                                                                                                                                                                                                                                                                                                                | ✅     |
| ADMIN-FORM-SUBMISSIONS-LIST-012        | `appliedQuery` is present on every response and `null` when no term applied; empty means "no search"                                                                                                                                                                                                                                                                                                                                                                                                         | ✅     |
| ADMIN-FORM-SUBMISSIONS-LIST-013        | The submitted `body` is NEVER searched: a body substring returns zero rows for a caller who cannot reveal it                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| ADMIN-FORM-SUBMISSIONS-LIST-014        | `?q=` composes with `?status` as AND, and a member still receives the anti-enumeration 404 with a term present                                                                                                                                                                                                                                                                                                                                                                                               | ✅     |
| ADMIN-FORM-SUBMISSIONS-LIST-015        | Any value given to `?include_deleted` is read as true, `false` included, and shows soft-deleted rows; leaving the parameter out hides them                                                                                                                                                                                                                                                                                                                                                                   | ✅     |
| ADMIN-FORM-SUBMISSIONS-LIST-016        | An admin who asks for answers, where body capture is allowed, reads each submission's own answers in the list                                                                                                                                                                                                                                                                                                                                                                                                | ✅     |
| ADMIN-FORM-SUBMISSIONS-LIST-017        | A list read that shows answers writes one critical audit event naming the form, however many rows it returns                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |
| ADMIN-FORM-SUBMISSIONS-LIST-018        | A reader who may not see answers gets the list without them, never a refusal and never a reveal event                                                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| ADMIN-FORM-SUBMISSIONS-LIST-019        | An admin gets no answers where body capture is off, and asking with reveal set to false shows none                                                                                                                                                                                                                                                                                                                                                                                                           | ✅     |
| ADMIN-FORM-SUBMISSIONS-LIST-020        | The list reports how many submissions its filters match, the same figure on every page                                                                                                                                                                                                                                                                                                                                                                                                                       | ✅     |
| ADMIN-FORM-SUBMISSIONS-LIST-021        | Search never matches an answer, even while the answers are shown                                                                                                                                                                                                                                                                                                                                                                                                                                             | ✅     |
| ADMIN-FORM-SUBMISSIONS-LIST-022        | Each submission's `_admin` block names who sent it (`submitter`: the signed-in account's name, else its email, else the guest email; absent for an anonymous submission, and never an address or a hash), the record it created in its `submitTo` table (`linkedRecord`, `{ table, id }`, or null when it created none) and how many automation runs it started (`runCount`, counting the form's own trigger and the record trigger on the record it created), read for the whole page in one grouped lookup | ✅     |
| ADMIN-FORM-SUBMISSIONS-LIST-023        | Each submission carries `_admin.answersPreview`, its first three answer-carrying fields in the form's order as "Label: value · Label: value · Label: value", each value cut at 40 characters. Under the same gate as the answers themselves: on a page that does not reveal, every value reads "•••" and no answer is anywhere in the response; on a revealing page the values are the submission's own, and the read still writes exactly one critical audit event                                          | ✅     |
| ADMIN-FORM-SUBMISSIONS-LIST-REGRESSION | Operator submits the form publicly, lists submissions, sees their entry with `_admin` envelope and no body                                                                                                                                                                                                                                                                                                                                                                                                   | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                                                   | Spec file                                    |
| ------------------------------------------------------------------------------- | -------------------------------------------- |
| ADMIN-FORM-SUBMISSIONS-LIST-001 .. 023 + ADMIN-FORM-SUBMISSIONS-LIST-REGRESSION | `specs/admin/forms/submissions-list.spec.ts` |

### Server-side submission search (`?q=`) — AC10..AC14

The inbox is cursor-paginated and its grid renders exactly two columns (Status,
Received), so a client-side filter over the page it holds can answer almost nothing. The search is what answers "did Alice ever contact us?".

`?q=` matches the SUBMITTER'S IDENTITY — the account `email` and `name` behind
`form_submissions.submitter_user_id` — plus the submission `id`. Neither is a
rendered column, which is why the response echoes `appliedQuery`.

**The body is a security boundary, not a scoping preference.** `body` is
withheld from every list response and revealed only by the detail endpoint under
`?reveal=true` AND `ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED=true` AND an admin role
(ADR-012 D7) — so an OPERATOR can list submissions they may not read. So `q` never matches body content, shown or withheld. AC13 pins that.

Also excluded: `status` (has `?status`), `submittedAt` (bounded by `?from`/`?to`),
`formName` (constant — the path already scopes to one form), `submitter_ip_hash`
(a hash; an operator typing a real IP gets zero rows and concludes, wrongly, that
nothing came from it), `user_agent` (a machine string where `Mozilla` matches
nearly everything).

Honest limit, stated because it fails SOFT: an ANONYMOUS submission has no
`submitter_user_id`, so only its `id` is searchable. A term that is somebody's
e-mail address will not surface the anonymous rows that merely CONTAIN that
address in their unsearched body.

Not to be confused with the `?search` of `GET /api/admin/forms`
— that one belongs to the forms CATALOG and filters form names and titles.

### Answers in the list, and a total — AC16..AC21 (DEC-612)

An inbox that can only show status and received time makes an admin open every
submission to read what it said. The list therefore carries the detail endpoint's reveal gate, with its three conditions:
`?reveal=true`, `ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED=true`, an admin role.

Two things are deliberately different from the detail:

1. **The audit unit is the read.** One critical `form.submission.bodies.revealed`
   event per revealed list read, naming the form. Twenty-five events for one
   page view would drown the one that matters.
2. **A failed gate withholds, it does not refuse.** The inbox is readable by
   read-only tiers, and a console that asks for answers must keep rendering for
   them. The page answers without bodies and says `bodiesRevealed: false`.

`q` never searches a body (AC13, and AC21 with the answers shown): the rule is about the haystack, not about who is looking.

`total` lets a pager number pages ("26–30 of 30") instead of inferring a total
from the rows it holds.

### Implementation References

- **API Schema (list)**: `src/domain/models/api/admin/forms/submissions-list.ts`
- **API Shared (`_admin` envelope)**: `src/domain/models/api/admin/envelope/admin-envelope.ts`
- **API Shared (cursor pagination)**: `src/domain/models/api/cursor-pagination.ts`
- **API Shared (audit emit catalog)**: `src/domain/models/api/admin/audit-log/action-catalog.ts` (`form.submission.list.queried`)
- **Route handler**: `src/presentation/api/admin/forms-routes.ts`
- **E2E Spec**: `specs/admin/forms/submissions-list.spec.ts`

---

## Out of scope (sibling stories)

- **Submission detail with body reveal** — `US-ADMIN-FORMS-SUBMISSION-DETAIL` (sibling).
- **Bulk read** — `US-ADMIN-FORMS-SUBMISSIONS-BULK` (sibling). The list uses cursor pagination; bulk uses a `_bulk` POST URL with an explicit id array.
- **`/api/admin/forms` (list of forms)** — `US-ADMIN-FORMS-LIST` (sibling story). Cross-form submission listing (across all forms) is not in scope.

---

## Implementation Notes

- **Resource type `form.submission` (dotted compound)** — submission is a sub-resource of form. The list audit emits `resource.type === 'form.submission'`. This mirrors `automation.run`, `bucket.file` and `auth.session`.
- **`_admin.metadata` is OPTIONAL on the envelope** — it carries domain-specific extras. Forms-submissions populates `ipAddress` / `userAgent` / `sourceUrl` when available; absent fields drop from the response (not null).
- **Bodies in lists follow the detail's gate (DEC-612)** — `?reveal=true` AND `ADMIN_DETAIL_CAPTURE_BODIES_ALLOWED=true` AND an admin-equivalent account role. A revealed page writes ONE critical `form.submission.bodies.revealed` event on resource `form.submission` / id = the form name — the audit unit is the read, not the row. A caller failing the gate is answered 200 without bodies and `bodiesRevealed: false`; the detail keeps its named 403. `reveal` parses STRICTLY (`booleanFlag`): `?reveal=false` is false.
- **`?include_deleted=false` is not the default** — the default of ADMIN-FORM-SUBMISSIONS-LIST-007 is the flag left out. The schema reads any non-empty value as true, so an explicit `false` shows soft-deleted rows; ADMIN-FORM-SUBMISSIONS-LIST-015 holds that reading.
- **`total`** — the count of submissions matching `status`/`from`/`to`/`include_deleted`/`q`, cursor and limit set aside; identical on every page of one query.
- **Cache-Control**: `no-store` (cursor pagination invalidation across cursors is harder than worth).
- **One audit event per HTTP call**: a single `form.submission.list.queried` event, cursor continuations included.
