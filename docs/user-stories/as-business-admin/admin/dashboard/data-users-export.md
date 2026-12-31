# US-ADMIN-DASHBOARD-DATA-USERS-EXPORT: Export everything the instance holds about one person

> **Feature Area**: Native Admin Dashboard — one account's page (`/_admin/users/<id>`)
> **Schemas**:
>
> - API — `src/domain/models/api/auth/account/account.ts` (`accountExportResponseSchema`)
> - API — `src/domain/models/api/admin/audit-log/action-catalog.ts` (the `user.data.exported` action)
> - Config reference — `src/admin/config/pages/data/users-account.ts` (the account page's Export data button)
>
> **API Routes**: `GET /api/admin/users/:userId/export` (admin-only)
> **E2E Specs**: `specs/admin/dashboard/data-users-export.spec.ts`
> **Status**: `[x]` Complete

## Overview

A person exports her own data from her account. An access request that covers fields her role may
not read, or a person who cannot sign in any more, is answered by an operator. This story gives the
operator the same archive, read with an administrator's reach, and records each export in the audit
log.

## US-ADMIN-DASHBOARD-DATA-USERS-EXPORT: Export one person's data as an operator

**As a** business admin answering a data-access request,
**I want to** download, from a person's account page, everything the instance holds about her, including the fields her own role may not read,
**so that** I can answer the request completely, and the audit log shows who exported whom and when.

### Behaviour

**The same archive as the person's own export.** The operator export answers
the body `GET /api/account/export` answers: profile, sessions, linked accounts
with every secret left out, the records she authored, her form submissions,
her audit trail and her AI conversations, facts, activity, tool calls and chat
attachments. One thing differs: the records she authored carry every field,
including those her role may not read.

**What it still leaves out.** The value of a write-only field, which no door
reads back, the operator's included; the secrets of linked accounts; and rows
somebody else authored, even when they name her. Whether a row is about a
person cannot be told from the configuration, and those rows hold other
people's data; the operator finds them from the records explorer.

**Administrators only, and audited.** Anyone else receives 404, for any
person, herself included: her own export stays on her account page. A missing
account is 404 for an administrator too. Every export writes one
`user.data.exported` entry naming the operator, the person and the time. The
archive is built for the request and never kept on the server.

**From the console.** The account page offers **Export data**, which downloads
a JSON file named after the person's address.

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                                                                                                     | Status |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DASHBOARD-DATA-USERS-EXPORT-001        | An administrator exporting a nurse receives the self-service export format with her profile, and her one shift report carries the supervisor's assessment her own role may not read, while neither her write-only payroll account nor a colleague's report naming her appears | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-EXPORT-002        | The nurse asking for her own export through the operator route receives 404 and no archive, and an administrator asking for an account that does not exist receives 404, while the administrator exports the nurse                                                            | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-EXPORT-003        | One operator export writes exactly one `user.data.exported` audit entry whose actor is the administrator, whose resource is the nurse's account, and which carries its time                                                                                                   | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-EXPORT-004        | The nurse's account page offers the administrator Export data, which downloads a JSON file named after her address                                                                                                                                                            | ✅     |
| ADMIN-DASHBOARD-DATA-USERS-EXPORT-REGRESSION | An operator answers a nurse's access request from the console, both exports are audited, and the nurse cannot use the operator route                                                                                                                                          | ✅     |

### Implementation References

- **Self-service export**: `src/presentation/api/auth/account-routes.ts` (`handleExport`, `withheldFieldNames`)
- **Account page**: `src/admin/config/pages/data/users-account.ts`
- **E2E Spec**: `specs/admin/dashboard/data-users-export.spec.ts`

## Out of scope

- **Erasure** — the GDPR tools (`US-ADMIN-DASHBOARD-GDPR`, `/api/account/delete`).
- **Rows that only name the person** — found from the records explorer.
