# Account Pending Erasure (read)

> **Feature Area**: API - Account Self-Service & GDPR Compliance
> **Implementation**: `src/presentation/api/auth/account-routes.ts` (pending-erasure read handler)
> **Schema**: `src/domain/models/api/auth/account/account.ts`
> **API Routes**: `GET /api/account/pending-erasure`
> **E2E Specs**: `specs/account/pending-erasure.spec.ts`

---

## Overview

`POST /api/account/delete` MUTATES the caller's erasure schedule (`{ confirm }`
schedules, `{ cancel }` clears). This companion **read** endpoint surfaces the
caller's OWN pending erasure as a rows envelope, so a UI can **display** the
pending state — and re-fetch it after an erase/cancel — without re-deriving it
from the mutation responses.

The console's GDPR pending-erasure table binds to this endpoint via a table
`dataSource.system`, and a fetch action's `onSuccess.refetch` re-queries it after
the erase/cancel POSTs. The grace-window date column renders `scheduledErasureAt`
with `format: 'relative-time'`.

Like its sibling account endpoints it operates **only on the authenticated
caller** — there is no `:userId` path parameter, so cross-account reads are
impossible by construction (no enumeration surface). An unauthenticated request
is rejected `401` (the same `unauthorized` envelope as export/delete).

---

## US-ACCOUNT-PENDING-ERASURE: Pending-Erasure Read

**As a** developer,
**I want to** expose an authenticated `GET /api/account/pending-erasure` endpoint
that returns the caller's OWN scheduled erasure (if any) as a `{ items }` rows
envelope,
**so that** a UI can bind a table to the caller's pending-erasure state and
refresh it after the erase/cancel mutations.

### API Request

```
GET /api/account/pending-erasure
Cookie: <session cookie>
```

### API Response — no pending erasure (200)

```json
{ "items": [] }
```

### API Response — a scheduled erasure (200)

```json
{
  "items": [
    {
      "id": "<caller user id>",
      "email": "caller@example.com",
      "scheduledErasureAt": "2026-07-06T12:00:00.000Z",
      "requestedAt": "2026-06-29T12:00:00.000Z",
      "gracePeriodDays": 7
    }
  ]
}
```

- **Exactly one item** while an erasure is scheduled (`scheduledErasureAt` set on
  the `auth.user` row); an **empty** array once it is cancelled or was never
  requested.
- `id` is the caller's user id — a **stable row id** for a table system
  binding (`idKey`) and `onSuccess.refetch`.
- `email` is the caller's OWN address — session-bound (not a PII leak), so the
  pending-erasure table can render whose account is scheduled for erasure.
- `requestedAt` is **derived**, not stored: scheduling always sets
  `scheduledErasureAt = requestedAt + gracePeriodDays`, so the request moment is
  recovered as `scheduledErasureAt − gracePeriodDays` (the `auth.user` table has
  no separate request-timestamp column).

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                 | Status |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------ |
| API-ACCOUNT-PENDING-ERASURE-001 | A caller with no scheduled erasure reads `200` + `{ items: [] }`                                                          | ✅     |
| API-ACCOUNT-PENDING-ERASURE-002 | A scheduled erasure surfaces exactly one item: `{ id, scheduledErasureAt (≈ now + 7d), requestedAt, gracePeriodDays: 7 }` | ✅     |
| API-ACCOUNT-PENDING-ERASURE-003 | Cancelling a pending erasure clears it: the next read is `{ items: [] }`                                                  | ✅     |
| API-ACCOUNT-PENDING-ERASURE-004 | An unauthenticated request returns `401` (no pending state leaks; the read is session-scoped, no id to anti-enumerate)    | ✅     |

### E2E spec ID → file mapping

| Spec ID range                                         | Spec file                               |
| ----------------------------------------------------- | --------------------------------------- |
| API-ACCOUNT-PENDING-ERASURE-001 .. -004 + -REGRESSION | `specs/account/pending-erasure.spec.ts` |

### Implementation References

- **Schema**: `src/domain/models/api/auth/account/account.ts` → `accountPendingErasureResponseSchema` / `accountPendingErasureItemSchema`
- **Route handler**: `src/presentation/api/auth/account-routes.ts`
- **Use case**: `src/application/use-cases/auth/account.ts`
- **Repository**: `src/application/ports/repositories/auth/account-repository.ts`

---

## Regression Tests

| Spec ID                                  | Workflow                                                                                | Status |
| ---------------------------------------- | --------------------------------------------------------------------------------------- | ------ |
| `API-ACCOUNT-PENDING-ERASURE-REGRESSION` | Anon is `401`; a caller reads empty, schedules (one pending item), then cancels (empty) | `[ ]`  |

---

## Coverage Summary

| User Story                 | Title                | Spec Count              | Status  |
| -------------------------- | -------------------- | ----------------------- | ------- |
| US-ACCOUNT-PENDING-ERASURE | Pending-Erasure Read | 4 @spec + 1 @regression | Covered |
| **Total**                  |                      | **5 tests**             |         |

---

## Cross-feature dependencies

- **Account deletion & erasure** (`US-ACCOUNT-ACCOUNT-DELETION`) — this read
  surfaces the schedule that `POST /api/account/delete { confirm }` sets and
  `{ cancel }` clears; scheduling revokes the caller's sessions, so a UI re-reads
  after re-authenticating.
- **Data-table system source** (`US-PAGES-DATA-COMPONENTS-DATA-TABLE-SYSTEM-SOURCE`)
  - **relative-time column** (`US-PAGES-DATA-COMPONENTS-DATA-TABLE-RELATIVE-TIME`)
  - **action onSuccess effects** (`US-PAGES-INTERACTIVITY-INTERACTIVE-PATTERNS-ACTION-EFFECTS`)
    — the consumers that bind to, render, and refresh this endpoint
