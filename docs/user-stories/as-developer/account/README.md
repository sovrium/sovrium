# Account & Privacy (GDPR)

> **Feature Area**: API - Account Self-Service & GDPR Compliance
> **Implementation**: `src/presentation/api/auth/` (account routes)
> **Schema**: `src/domain/models/api/auth/account/account.ts`
> **API Routes**: `GET /api/account/export`, `POST /api/account/delete`, `GET /api/account/pending-erasure`
> **E2E Specs**: `specs/account/` (one file per story below)

---

## Overview

Sovrium provides authenticated, self-service account endpoints that let end users
exercise their GDPR data-subject rights without operator intervention:

- **Data export** (`GET /api/account/export`) — GDPR Art. 15 (right of access) and
  Art. 20 (right to data portability). Returns the caller's complete personal-data
  footprint as a structured, machine-readable JSON document.
- **Account deletion** (`POST /api/account/delete`) — GDPR Art. 17 (right to
  erasure). Schedules an irreversible erasure after a 7-day grace period, with an
  explicit confirmation step and a cancellation window.
- **Immediate account deletion** (`POST /api/auth/delete-user`) — the same
  erasure at once, confirmed by a single-use link mailed to the account. On by
  default when email is configured; `auth.immediateAccountDeletion: false`
  closes it.

Both endpoints operate **only on the authenticated caller**. There is no
`:userId` path parameter — the user id is never client-supplied — so
cross-account access is impossible by construction. This matches the project's
anti-enumeration convention (return `404` for any attempt to reach another
user's data; `401` for unauthenticated requests).

These endpoints back the "assistance with data subject rights" obligation a data
processing agreement carries (GDPR Art. 28).

---

## User Stories

| File                        | User Story                          | Title                                          |
| --------------------------- | ----------------------------------- | ---------------------------------------------- |
| `data-export.md`            | `US-ACCOUNT-DATA-EXPORT`            | Account Data Export                            |
| `account-deletion.md`       | `US-ACCOUNT-ACCOUNT-DELETION`       | Account Deletion & Erasure                     |
| `erasure-coverage.md`       | `US-ACCOUNT-ERASURE-COVERAGE`       | Erasure Coverage                               |
| `erasure-files.md`          | `US-ACCOUNT-ERASURE-FILES`          | Erasure of Files                               |
| `erasure-failures.md`       | `US-ACCOUNT-ERASURE-FAILURES`       | Erasure Failures                               |
| `pending-erasure.md`        | `US-ACCOUNT-PENDING-ERASURE`        | Pending-Erasure Read                           |
| `organization-lifecycle.md` | `US-ACCOUNT-ORGANIZATION-LIFECYCLE` | Export, closure and erasure of an organisation |
| `organization-closing.md`   | `US-ACCOUNT-ORGANIZATION-CLOSING`   | Closing an organisation with work under way    |
| `immediate-deletion.md`     | `US-ACCOUNT-IMMEDIATE-DELETION`     | Immediate Account Deletion                     |
| `late-writes.md`            | `US-ACCOUNT-LATE-WRITES`            | Writes Under Way During an Erasure             |
| `avatar-upload.md`          | `US-ACCOUNT-AVATAR-UPLOAD`          | Account Avatar                                 |

---

## Coverage Summary

| User Story                    | Title                              | Spec Count               | Status  |
| ----------------------------- | ---------------------------------- | ------------------------ | ------- |
| US-ACCOUNT-DATA-EXPORT        | Account Data Export                | 27 @spec + 1 @regression | Covered |
| US-ACCOUNT-ACCOUNT-DELETION   | Account Deletion & Erasure         | 32 @spec + 1 @regression | Covered |
| US-ACCOUNT-ERASURE-COVERAGE   | Erasure Coverage                   | 49 @spec + 1 @regression | Covered |
| US-ACCOUNT-ERASURE-FILES      | Erasure of Files                   | 16 @spec + 1 @regression | Covered |
| US-ACCOUNT-ERASURE-FAILURES   | Erasure Failures                   | 8 @spec + 1 @regression  | Covered |
| US-ACCOUNT-PENDING-ERASURE    | Pending-Erasure Read               | 4 @spec + 1 @regression  | Covered |
| US-ACCOUNT-IMMEDIATE-DELETION | Immediate Account Deletion         | 13 @spec + 1 @regression | Covered |
| US-ACCOUNT-LATE-WRITES        | Writes Under Way During an Erasure | 7 @spec + 1 @regression  | Covered |
| US-ACCOUNT-AVATAR-UPLOAD      | Account Avatar                     | 10 @spec + 1 @regression | Covered |
| **Total**                     |                                    | **173 tests**            |         |

---

## Cross-feature dependencies

- **Authentication** — both endpoints require an authenticated session
  (`Auth.requireSession`); deletion revokes all of the caller's sessions.
- **Records API / Authorship metadata** (`US-RECORDS-API-AUTHORSHIP-METADATA`) —
  the export aggregates every table record where `created_by = caller`; the
  erasure purge physically removes those same records.
- **Activity monitoring / Audit log** — deletion writes
  `account.deletion.scheduled` and `account.deletion.completed` audit events.
