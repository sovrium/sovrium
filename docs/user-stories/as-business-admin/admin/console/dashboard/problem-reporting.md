# US-ADMIN-CONSOLE-DASHBOARD-PROBLEM-REPORTING: Report a problem when nothing failed on screen

> **Feature Area**: Native Admin Dashboard — reporting a problem (the console page at `/report`, reached from the `⌘K` palette)
> **Schemas**: the page binds the two id-less report reads, whose wire contract is `src/domain/models/api/admin/reports/report-latest.ts` ([`US-ADMIN-REPORTS-INSTALLATION`](../../reports/installation.md)). Finding the entry by typing "help" needs the palette to match a group's name, a platform behaviour of the command palette specified in [`command-palette-config.md`](../../../../as-developer/pages/navigation/command-palette-config.md)
> **Config**: `src/admin/config/` — the page, its `$t:` copy, and a "Help" group in the console palette (`src/admin/config/components/console-shell.ts`). No sidebar entry: the palette and the error states are its ways in
> **E2E Specs**: `specs/admin/console/dashboard/problem-reporting.spec.ts`
> **Status**: `[x]` Complete
> **Decision**: DEC-791 item 4 (a console page rather than a palette option)

---

## Overview

The console offers a prefilled bug report where something failed on screen: under a read or a write that failed with an internal error, and on the page of a run the engine stopped. An operator may also see a glitch that left no error behind, or have a failed run on another page.

"Report a problem" is one console page, reached from the `⌘K` palette's Help group. It offers two reports, both read from the server and both opened in a new tab: the blank bug form prefilled with the installation's facts (always), and the report of the last internal error the server kept (when there is one). It files nothing: the operator reads the prefilled form on GitHub and submits it, or not.

The page is the console's own and follows its access rule: an admin reaches it; a member, like every caller the console does not admit, gets a `404`.

## US-ADMIN-CONSOLE-DASHBOARD-PROBLEM-REPORTING: A page to report a problem from anywhere in the console

**As a** Sovrium operator who saw something wrong that left no error on the page I am on,
**I want to** find "Report a problem" in the command palette and open, from that page, the bug form prefilled with my installation's facts or the report of the last internal error,
**so that** I can report it without a terminal on the server and without guessing what to include.

### Acceptance Criteria

| Spec ID                                      | Criterion                                                                                                                                                                                                          | Status |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| ADMIN-DASHBOARD-PROBLEM-REPORTING-001        | Typing "report" in the palette lists "Report a problem" in a group named "Help"; choosing it opens the page titled "Report a problem", which the sidebar does not list                                             | ✅     |
| ADMIN-DASHBOARD-PROBLEM-REPORTING-002        | Typing "help" in the palette lists the Help group with "Report a problem" in it                                                                                                                                    | ✅     |
| ADMIN-DASHBOARD-PROBLEM-REPORTING-003        | The page links "Report on GitHub", read by a screen reader as opening GitHub in a new tab and described as a public issue sent only on submit, to the installation report address the server answers, in a new tab | ✅     |
| ADMIN-DASHBOARD-PROBLEM-REPORTING-004        | When the server kept an internal error, the page also links "Report the last internal error" to that error's report address, in a new tab, and shows its request id with a control that copies it                  | ✅     |
| ADMIN-DASHBOARD-PROBLEM-REPORTING-005        | When the server kept no internal error, the page says so in a calm line, offers no last-error link, and keeps the "Report on GitHub" link                                                                          | ✅     |
| ADMIN-DASHBOARD-PROBLEM-REPORTING-006        | When the last-error read itself fails, the page says the report couldn't be prepared, offers no last-error link, and keeps the "Report on GitHub" link                                                             | ✅     |
| ADMIN-DASHBOARD-PROBLEM-REPORTING-007        | In French, the page is titled "Signaler un problème" and its palette group is "Aide"                                                                                                                               | ✅     |
| ADMIN-DASHBOARD-PROBLEM-REPORTING-008        | A signed-in member opening the page gets 404, with no console navigation                                                                                                                                           | ✅     |
| ADMIN-DASHBOARD-PROBLEM-REPORTING-REGRESSION | An operator finds "Report a problem" by typing "report" and "help", opens the installation report, then the last internal error's once the server kept one, and reads it in French, while a member is refused      | ✅     |

`-005` and `-006` keep asserting the installation link, so a page that drew nothing at all cannot pass them. Both answer the last-error read at the browser — `-005` with the `404` of a server that kept nothing, because every boot of a test run shares the data directory the server keeps its failures in, and `-006` with a `503` — so the page must ask for it from the browser, as every report link of the console does.

### Implementation Notes

- **Two reads, two links.** The installation read always answers an admin; the last-error read answers `404` when nothing is kept. A `404` there is the calm empty state, never a dead link; any other failure is the "couldn't be prepared" line. Neither changes the installation link.
- **Same anatomy as a failure notice.** The links carry the same new-tab note and description as the report link under a failed read, and the request id the same copy control.
- **Entry points.** The palette's Help group, and the console's error states. No sidebar entry.
- **Route inventory.** `src/docs/docs-structure.test.ts` reconciles the routes the manual names with the routes the console serves.

### Implementation References

- **Reads**: [`US-ADMIN-REPORTS-INSTALLATION`](../../reports/installation.md) — `GET /api/admin/reports/installation`, `GET /api/admin/reports/latest`
- **Palette**: `src/admin/config/components/console-shell.ts` (`type: 'command'`, `groups[]`)
- **Report parts**: `src/presentation/islands/parts/report-read.ts`, `report-problem-link.tsx`, `reported-failure.tsx`

### Cross-References

- [DEC-791](../../../../decisions.md) — item 4
- [`async-state.md`](./async-state.md) — the failure notice whose anatomy this page shares
