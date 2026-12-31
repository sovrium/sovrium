# Report Without a Failure on Screen

> **Feature Area**: Admin - Reporting a problem (`GET /api/admin/reports/installation`, `GET /api/admin/reports/latest`)
> **Schema**: `src/domain/models/api/admin/reports/report-latest.ts` (the wire contract). No `AppSchema` option
> **E2E Specs**: `specs/admin/reports/installation.spec.ts`
> **Status**: `[x]` Complete
> **Depends on**: DEC-770 (a report is a prefilled address, never a submission), DEC-787 (only an engine defect offers a report) and DEC-791 (a report the console offers when nothing failed on screen)

---

## Overview

The console offers a prefilled bug report in two places, both failures on screen: a read that failed with an internal error, and the page of a run the engine stopped. For an operator who noticed something wrong anywhere else, the terminal has `sovrium report` and `sovrium report --last-error`.

These two reads give the console the same two things, and nothing more. They take no id, build an address offline from what the server keeps, open no network connection, and file nothing.

---

## US-ADMIN-REPORTS-INSTALLATION: A bug report when nothing failed on screen

**As a** Sovrium operator who saw something wrong that left no error on the page I am on,
**I want to** open the bug form already filled in with my installation's facts, or the report of the last internal error the server kept,
**so that** I can report it without a terminal on the server and without guessing which version and database I run.

### The reads

| Route                                 | Answers 200 when                                                                                      | Answers 404 when                                                                                          |
| ------------------------------------- | ----------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `GET /api/admin/reports/installation` | always, for an admin: `{ url }`, the blank bug form with this installation's facts                    | the caller is not an admin                                                                                |
| `GET /api/admin/reports/latest`       | the server kept an internal error that is Sovrium's to fix: `{ url, requestId }`, the most recent one | the server kept no internal error, kept only failures the operator can fix, or the caller is not an admin |

The installation address is `https://github.com/sovrium/sovrium/issues/new?template=bug.yml&…` with the version, the install channel, the database and the operating system in their fields and in an `Environment:` block at the head of `steps`. It has no title, no `logs`, and carries nothing about the app — no name, no table, no automation, no record.

The latest address is the very address `GET /api/admin/reports/requests/:requestId` answers for the `requestId` it names: the same failure, reported the same way, whichever road reached it.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                                    | Status |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-REPORTS-INSTALLATION-001 | An admin reads the blank bug form address prefilled with the version, the database and the `Environment:` block, with no title, no logs and no triage field set                                                              | ✅     |
| ADMIN-REPORTS-INSTALLATION-002 | The installation address names nothing the operator chose: not the app's name, a table's or an automation's                                                                                                                  | ✅     |
| ADMIN-REPORTS-INSTALLATION-003 | Once the server has answered internal errors, an admin reads the latest one's report: the most recent request id, exactly the address the request report read answers for it, and never a later failure the operator can fix | ✅     |
| ADMIN-REPORTS-INSTALLATION-004 | Before the server has kept any internal error, the latest report read answers 404, while the installation read answers its address on the same server                                                                        | ✅     |
| ADMIN-REPORTS-INSTALLATION-005 | A member and an anonymous caller get 404 for both reads an admin can read — never 401 or 403                                                                                                                                 | ✅     |

`-004` reads the installation address on the same boot, so a route that is not mounted cannot pass it. `-005` reads both 200s as the admin first, for the same reason.

### Implementation Notes

- **Same builder as the id reads.** The installation address is `bugReportFields` with the installation facts alone; the latest address is the request read's answer for the most recent kept failure whose classification is an engine defect, so the two cannot drift apart.
- **Guard.** Both routes sit under `/api/admin/reports/*`, behind `requireAdminTier()`. `Cache-Control: no-store`.
- **The admin read registry is the home**, as for the id reads: one route, its OpenAPI entry and its MCP tool each.
- **The console entry point** is the "Report a problem" page, reached from the `⌘K` palette's Help group ([`problem-reporting.md`](../console/dashboard/problem-reporting.md), DEC-791 item 4).

### Implementation References

- **Wire contract**: `src/domain/models/api/admin/reports/report-latest.ts` — `reportInstallationResponseSchema`, `reportLatestResponseSchema`
- **Kept failures**: `src/infrastructure/logging/issue-report-store.ts`
- **Read operations**: `src/application/use-cases/admin/reports-read-operations.ts`
- **The id reads**: [`addresses.md`](./addresses.md)

### Cross-References

- [DEC-770, DEC-771, DEC-787 and DEC-791](../../../decisions.md)
- [`sovrium report`](../../../as-developer/cli/commands/report.md) — the terminal side: `sovrium report` with no flag, and `--last-error`
