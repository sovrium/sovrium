# Report Addresses API

> **Feature Area**: Admin - Reporting a problem (`GET /api/admin/reports/requests/:requestId`, `GET /api/admin/reports/runs/:runId`)
> **Schema**: `src/domain/models/api/admin/reports/` (the wire contract). No `AppSchema` option: what a report may carry is the engine's, not the app's
> **E2E Specs**: `specs/admin/reports/addresses.spec.ts`
> **Status**: `[x]` Complete
> **Depends on**: DEC-770 (a report is a prefilled address, never a submission), DEC-771 (the console obtains the address from these two reads) and DEC-787 (only an engine defect offers a report; a failure the operator can fix answers its fix)

---

## Overview

When Sovrium fails in a way it has no specific handling for, the failure is the engine's fault, and the useful thing to give the person running it is a bug report already filled in: the version, the install channel, the database, the error's class and a signature that files the same bug as one issue everywhere. `sovrium report --request-id <id>` prints that address on the terminal, from the failures the server keeps in its data directory.

The operator console needs the same address, in two places: under a records read that failed with an internal error, and on the page of an automation run the engine closed because it stopped with an internal error. A browser cannot build it — the signature and the in-repository frames are kept on the server, and the server never sends them in an error body — so the console asks the server for it.

These two reads answer that question and nothing else. They build the address offline from what was already kept and scrubbed, open no network connection, and file nothing: the operator opens the address, reads the prefilled form, and presses GitHub's own button, or does not.

---

## US-ADMIN-REPORTS-ADDRESSES: A prefilled bug report for a failure that is the engine's fault

**As a** Sovrium operator whose console has just shown me a failure Sovrium caused,
**I want to** obtain the prefilled bug report for that exact failure — the request that failed, or the run that stopped —
**so that** I can report it with the facts a maintainer needs, without copying a request id into a terminal on the server.

### The reads

| Route                                        | Answers 200 with `{ url }` when                                                                                                       | Answers 404 when                                                                                               |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| `GET /api/admin/reports/requests/:requestId` | the server kept an internal error under that request id (the last 50 are kept); `{ fix }` instead when it is one the operator can fix | nothing is kept under the id, the id is not one `X-Request-Id` admits, or the caller is not an admin           |
| `GET /api/admin/reports/runs/:runId`         | the run exists and the engine closed it because it stopped with an internal error (a defect)                                          | no run has the id, the run did not stop on an internal error, the id is no UUID, or the caller is not an admin |

`url` is `https://github.com/sovrium/sovrium/issues/new?template=bug.yml&…`, the address `sovrium report --request-id` prints for the same failure: titled `request: <error class> [sig:<8 hex>]` for a request and `automation: <error class> [sig:<8 hex>]` for a run, with the installation facts in their fields and in an `Environment:` block at the head of `steps`, and `logs` naming the request id or the run id, the error class and the in-repository frames the failure was kept with. It never sets `labels`, `assignees`, `milestone` or `projects`.

**A failure the operator can fix is not a bug report.** An internal error caused by the deployment rather than by Sovrium — a table the app declares missing from its database, a database that cannot be reached or has run out of room, a required environment variable that is not set — answers `200 { "fix": "<code>" }` instead of `{ url }`, never both. The codes are `database-schema-drift`, `database-unreachable`, `database-resources`, `missing-env` and `invalid-env`; the console turns each into what to do. Anything not recognised as one of them is the engine's and keeps its address.

**What an address never carries**: the error's message (it can hold driver text, schema names or a value), a secret, anything the run's trigger sent, record data, or a name the operator chose — the app's, an automation's, an action's, a table's or a field's. The address leaves the machine when it is opened, so it holds only what was scrubbed when the failure was kept.

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                                                                                          | Status |
| --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| ADMIN-REPORTS-ADDRESSES-001 | An admin reads the prefilled bug report address for an internal error the server answered, titled with its error class and signature and naming the request id                                                     | ✅     |
| ADMIN-REPORTS-ADDRESSES-002 | The request report address carries neither the error message nor a driver text                                                                                                                                     | ✅     |
| ADMIN-REPORTS-ADDRESSES-003 | A request id the server kept no internal error under, or one no request could carry, answers 404                                                                                                                   | ✅     |
| ADMIN-REPORTS-ADDRESSES-004 | A member and an anonymous caller both get 404 for a request report the admin can read — never 401 or 403                                                                                                           | ✅     |
| ADMIN-REPORTS-ADDRESSES-005 | An admin reads the prefilled bug report address for a run the engine closed because it stopped with an internal error, naming the run                                                                              | ✅     |
| ADMIN-REPORTS-ADDRESSES-006 | The run report address carries neither the error message nor anything the trigger sent                                                                                                                             | ✅     |
| ADMIN-REPORTS-ADDRESSES-007 | A run that failed on its own step, and a run id no run carries, answer 404                                                                                                                                         | ✅     |
| ADMIN-REPORTS-ADDRESSES-008 | A member and an anonymous caller both get 404 for a run report the admin can read — never 401 or 403                                                                                                               | ✅     |
| ADMIN-REPORTS-ADDRESSES-009 | The request report is titled `request: <error class> [sig:<8 hex>]`, naming where it failed rather than a start                                                                                                    | ✅     |
| ADMIN-REPORTS-ADDRESSES-010 | The run report is titled `automation: <error class> [sig:<8 hex>]`, and its logs carry the in-repository frames the failure was kept with, repository-relative                                                     | ✅     |
| ADMIN-REPORTS-ADDRESSES-011 | The run report names no automation, action, table or app: no name the operator chose reaches the public issue, and the run is named by its id                                                                      | ✅     |
| ADMIN-REPORTS-ADDRESSES-012 | A request that failed because a table the app declares is missing from its database answers `{ fix: "database-schema-drift" }` and no address, while an engine defect on the same server still answers its address | ✅     |
| ADMIN-REPORTS-ADDRESSES-013 | On SQLite too, a request that failed because a table the app declares is missing answers `{ fix: "database-schema-drift" }` and no address, while an engine defect on the same server still answers its address    | ✅     |

#### Which assertions discriminate

Every refusal criterion (`-003`, `-004`, `-007`, `-008`) reads a 200 on the same boot before the refusal it is named for. A refusal and a route that does not exist answer the same three digits, so without that positive control the refusals would pass with neither route mounted.

`-002` and `-006` can fail. The request's error is thrown with the message `Test error`; the run's defect is raised with `SOVRIUM_FAULT_INJECTION_DETAIL` appended to its message, a secret-shaped value, and its trigger sends a SKU. An address built from the error object instead of the kept, scrubbed failure carries one of them.

`-011` can fail: the app, its automation, the automation's action and the table it writes all have distinctive names, and the address is checked for each. `-012` and `-013` each read an engine defect's address on the same boot, so a read that answers `{ fix }` for everything fails them. `-013` is the SQLite half: that driver names a missing table only in its message, with no state code, so a classification that reads codes alone passes `-012` and fails `-013`.

`-007` is what keeps the run report to the engine's faults: a run whose own code threw is the author's failure, and reporting it to Sovrium's tracker would be noise.

### Implementation Notes

- **Build from the store, never from the request.** The request read is `findServerFailure(requestId)` plus `readIssueReportFacts()`, formatted exactly as `sovrium report --request-id` formats it (`formatIssueTitle('request', …)`, `bugReportFields(…, { logs: 'Request id: <id>\n<kept logs>' })`), so the console and the terminal give the same address for the same failure. The run read is the run row's `defect` (`errorClass`, `signature`, and the scrubbed frames kept with it) plus the same facts, titled `automation:`, with `logs` naming the run id, the class and the frames — never the automation's name, the trigger payload or the step's output.
- **Classify before answering (DEC-787).** The failure is kept with an operator `fix` code when `operatorFixOf` recognises its cause; the request read answers `{ fix }` for it, and the defect guard records no `defect` for a run that died on one, so the run read keeps answering 404 there.
- **One builder, two callers.** The CLI's `reportServerError` and the request read give the same address, so the two cannot drift apart.
- **Guard.** `requireAdminTier()` on `/api/admin/reports/*`. Both routes have a segment after `reports`, so the wildcard covers them, and there is no segment-less `/api/admin/reports` route to leave open.
- **A params decode failure is a 404**, as on the run detail read — a 400 would describe which ids are well formed.
- **The reads are entries of the admin read registry**: an entry is one route, its OpenAPI entry and its MCP tool, and a report address is useful to an operator's AI as much as to the console. They answer `Cache-Control: no-store`.
- **No network call, no write, no audit of the contents.** Building an address reads two local stores; nothing is sent anywhere.

### Implementation References

- **Wire contract**: `src/domain/models/api/admin/reports/report-address.ts` — `reportRequestParamsSchema`, `reportRunParamsSchema`, `reportAddressResponseSchema`
- **Kept failures**: `src/infrastructure/logging/issue-report-store.ts` (`findServerFailure`); the run's `defect` on `PersistedRun` (`defect_class`, `defect_signature`)
- **Read operations**: `src/application/use-cases/admin/reports-read-operations.ts`
- **Address builder**: `src/domain/kernel/url/issue-report-failure.ts`; installation facts `src/infrastructure/logging/issue-report-facts.ts`
- **The CLI twin**: `src/cli/commands/report.ts` (`--request-id`)
- **Consumers**: `ADMIN-DASHBOARD-ASYNC-STATE-035` (records read) and `ADMIN-DASHBOARD-AUTOMATIONS-RUNS-READING-010` (run page)
- **E2E Spec**: `specs/admin/reports/addresses.spec.ts`

### Regression Test

| Spec ID                              | Workflow                                                                                                                                           | Status |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `ADMIN-REPORTS-ADDRESSES-REGRESSION` | Read the report of a failed request and of a run that stopped on an internal error, find neither the message nor the payload, refuse everyone else | `[x]`  |

### Cross-References

- [DEC-770 and DEC-771](../../../decisions.md) — reporting a problem is a prefilled address; the console obtains it from these reads
- [`sovrium report`](../../../as-developer/cli/commands/report.md) — the terminal side of the same address
