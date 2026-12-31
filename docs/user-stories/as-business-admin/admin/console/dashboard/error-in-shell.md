# US-ADMIN-CONSOLE-DASHBOARD-ERROR-IN-SHELL: A console page that fails to draw answers inside the console

> **Feature Area**: Native Admin Dashboard — Data console shell (internal-error state)
> **Schemas**: no new `AppSchema` option. The console declares an ordinary `/500` page, as it declares its `/404`; the mounted console renders with its own scoped app, so that page answers console failures only. The page learns which request failed from the document the engine renders, not from a config token (DEC-791 item 6)
> **Config**: `src/admin/config/pages/` — the console's `/500` page (shell, heading, sentence, the request id, Back to Overview, the report and Reload)
> **E2E Specs**: `specs/admin/console/dashboard/error-in-shell.spec.ts`
> **Status**: `[x]` Complete
> **Decision**: DEC-791 item 6

---

## Overview

Every other console failure keeps the operator inside the console: a read that failed says so in its own place, a missing page answers « Page not found » inside the shell. A page that fails to draw does too.

The rule: when a **signed-in admin** opens a console page whose render fails with an internal error, the console answers `500` with its own error page inside the shell. It says the page couldn't load and that the data is unchanged, names the request id with a control that copies it, offers Back to Overview and Reload, and — when the failure is Sovrium's — the same "Report on GitHub" link, in the same pending, failed and expired states, as every console failure notice. A failure the deployment can fix shows what to do and no report.

**The public error page is the app's.** A visitor of the app who meets an internal error gets the app's own error page, naming the request id and linking no issue tracker. **A member never sees the console's error page**: the console does not exist for a caller it does not admit, so a failing console address answers them the bare `404` it answers for any console address.

## US-ADMIN-CONSOLE-DASHBOARD-ERROR-IN-SHELL: Answer a console page that fails to draw inside the console shell

**As a** Sovrium operator,
**I want to** land on a « This page couldn't load » page inside the console — its request id, a way back and a way to report it — when a console page fails to draw,
**so that** I know my data is safe, can try again, and can report the failure with the facts a maintainer needs.

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                                                                                                                      | Status |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| ADMIN-DASHBOARD-INTERNAL-ERROR-001        | A signed-in admin opening a console page whose render fails with an internal error gets 500 inside the console shell: "500", "This page couldn’t load", the sentence that the data is unchanged, the request id with "Copy request ID", Back to Overview and Reload            | ✅     |
| ADMIN-DASHBOARD-INTERNAL-ERROR-002        | That page links "Report on GitHub", in a new tab, to the report the request read answers for its request id, described as a GitHub issue sent only on submit                                                                                                                   | ✅     |
| ADMIN-DASHBOARD-INTERNAL-ERROR-003        | While the report is prepared the page holds a disabled "Preparing the report…" slot; a report read that fails says the report couldn't be prepared and links "Open a blank issue"; one answering 404 says the error is no longer kept; none of them links the prefilled report | ✅     |
| ADMIN-DASHBOARD-INTERNAL-ERROR-004        | A console page that fails because a table the app declares is missing from its database says what to do, keeps the request id and Reload, and offers no report and no sentence asking for one                                                                                  | ✅     |
| ADMIN-DASHBOARD-INTERNAL-ERROR-005        | A signed-in member opening the same failing console page gets 404, with no console navigation, no request id and no report                                                                                                                                                     | ✅     |
| ADMIN-DASHBOARD-INTERNAL-ERROR-006        | A visitor of the app whose page fails to draw still gets the app's own error page, naming the request id and linking no issue tracker, with nothing of the console's                                                                                                           | ✅     |
| ADMIN-DASHBOARD-INTERNAL-ERROR-007        | A direct request for the console error page by its own address answers 404, never 200, as the console not-found page does                                                                                                                                                      | ✅     |
| ADMIN-DASHBOARD-INTERNAL-ERROR-008        | A signed-in member whose console sign-in page fails to draw gets a 500 naming the request id, with no console shell and no report                                                                                                                                              | ✅     |
| ADMIN-DASHBOARD-INTERNAL-ERROR-009        | The error page offers Back to Overview, Search and Report on GitHub in one row, and one line says a report sends nothing yet                                                                                                                                                   | ✅     |
| ADMIN-DASHBOARD-INTERNAL-ERROR-010        | The error page is laid out once: its heading keeps the place the server drew it at when the report action adds the request ID line and Reload below it                                                                                                                         | ✅     |
| ADMIN-DASHBOARD-INTERNAL-ERROR-REGRESSION | An operator meets a console page that cannot draw, reads its request id, reports it, finds a setup fault's fix instead of a report, and a member and a visitor see nothing of it                                                                                               | ✅     |

The defect is a REAL internal error: the non-production fault seam `SOVRIUM_FAULT_INJECTION=page:<path>` makes the render of the request at that path throw, exactly as a bug in a page's render would. The setup fault of `-004` is a real one too: a table dropped under the running app. `-006` points the same seam at a public page, so a console error page served to a visitor would fail it.

### Implementation Notes

- **The request id reaches the page from the document.** The engine renders the console's `/500` with the request id stamped on the document it answers (a `<meta name="sovrium-request-id">` element, for instance), and the report island reads it there (`admin-report-link` in a request mode) and asks `GET /api/admin/reports/requests/:requestId` as every console failure does. No config token names the request: the page config carries the island and nothing request-specific.
- **Kept like any internal error.** The render failure is kept under its request id, so the report read finds it (the API half lives in the error-response contract story).
- **Only for the console.** The console's `/500` belongs to the console's scoped app, which the mounted console renders with; the app's own `/500`, and the platform default, keep answering visitors, request id only.
- **The fault seam** is non-production, read from the server's environment like `action:<automation>`, and refused when `NODE_ENV` is `production`.

### Implementation References

- **The error render**: `src/presentation/render/page/render-error-pages.tsx` (`renderPageByPath(app, '/500')`)
- **The mounted console render**: `src/presentation/api/admin/mounted-app-routes.ts`
- **Report parts**: `src/presentation/islands/admin/admin-report-link-island.tsx`, `src/presentation/islands/parts/report-read.ts`
- **The fault seam**: `src/domain/models/process-env/fault-injection.ts`

### Cross-References

- [DEC-791](../../../../decisions.md) — item 6
- [`not-found-in-shell.md`](./not-found-in-shell.md) — the console's other in-shell error page
- [`async-state.md`](./async-state.md) — the failure notice whose report states this page reuses
