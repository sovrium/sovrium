# US-ADMIN-CONSOLE-DASHBOARD-NOT-FOUND-IN-SHELL: A missing console page answers inside the console

> **Feature Area**: Native Admin Dashboard — Data console shell (not-found state)
> **Schemas** (no new key — the console declares an ordinary `/404` page):
>
> - `src/domain/models/app/pages/page.ts` — a page at `/404`, the app's own not-found page
>
> **Config**: `src/admin/config/pages/not-found.ts` — the console's `/404` page (shell, an empty state: heading, description, a link back to the Overview and the search)
> **E2E Specs**: `specs/admin/console/dashboard/not-found-in-shell.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

Every console state — empty, loading, a read that failed — keeps the operator inside the shell. A missing page does too.

The rule: when a **signed-in admin** requests a path under the console's mount that matches no console page, the engine renders the console's own `/404` page through the same mounted render every console page takes — the host app's name, the mount's base path, the caller's capabilities and language — and answers **404**. The console declares that page like any other (`path: '/404'`): the shell, then an empty state — a "404" mark, a "Page not found" heading, one sentence saying what happened — and two ways on: a "Back to Overview" link to the mount root and a "Search" button that opens the command palette, so the page the operator meant is one query away.

**For an anonymous caller the console does not exist** (S1): a mounted path they cannot reach answers the bare 404, with no console chrome and no console text, so a stranger cannot tell a console page from a missing one. A direct request for `/_admin/404` also answers 404, never 200.

## US-ADMIN-CONSOLE-DASHBOARD-NOT-FOUND-IN-SHELL: Answer a missing console page inside the console shell

**As a** Sovrium operator,
**I want to** land on a "Page not found" page inside the console — sidebar and all, with a link back to the Overview and the search — when I open a console address that does not exist,
**so that** a stale bookmark costs me one click or one query, not a trip back through the browser history.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                                                                                                                                                                                                                       | Status |
| ------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| ADMIN-DASHBOARD-NOT-FOUND-001        | A signed-in admin opening a console address that matches no page gets 404 inside the console shell, with a Page not found heading and two ways on: a Back to Overview link and a Search button that opens the command palette                                                                                                                                                                   | ✅     |
| ADMIN-DASHBOARD-NOT-FOUND-002        | An anonymous visitor opening the same address gets the bare 404, with no console navigation and no console text                                                                                                                                                                                                                                                                                 | ✅     |
| ADMIN-DASHBOARD-NOT-FOUND-003        | A direct request for the console not-found page by its own address answers 404, never 200                                                                                                                                                                                                                                                                                                       | ✅     |
| ADMIN-DASHBOARD-NOT-FOUND-004        | The console 404 draws the same resolved chrome as any console page (the engine version in the sidebar and the operator in the account footer) and shows an administrator no read-only notice                                                                                                                                                                                                    | ✅     |
| ADMIN-DASHBOARD-NOT-FOUND-005        | A signed-in member or viewer opening any console address (a page that exists or one that does not) gets the same bare 404, with no console navigation and nothing naming the app, so the two cannot be told apart; its actions fit a session that exists: "Go to the app" (to the app, never to `/_admin`) and "Sign out", never "Sign in"; signed out, the same address offers "Sign in" again | ✅     |
| ADMIN-DASHBOARD-NOT-FOUND-REGRESSION | An operator follows a stale console link, lands on Page not found inside the shell, opens the search from it, returns to the Overview, while a stranger sees no console                                                                                                                                                                                                                         | ✅     |

### Implementation References

- **Mounted render**: the console mount's page resolution — the same path every mounted console page takes (host identity, base path, capabilities, language)
- **Anonymous gate**: the S1 anti-enumeration 404 for unreachable mounted paths
- **Config**: the console's `/404` page in `src/admin/config/pages/`

## Out of scope

- An app's own `/404` page outside the console, which renders for its own unknown paths.
- A record that does not exist under an existing console page (`/_admin/runs/<unknown id>`): that page's own not-found handling.

## Dependencies

- **`US-ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT`** — the mount this page renders through.
