# US-ADMIN-CONSOLE-DASHBOARD-SHELL-SPA: Content-only (SPA) navigation of the data console

> **Feature Area**: Native Admin Dashboard — Data console shell (navigation)
> **Schemas** (presentation-layer):
>
> - Application reference — `src/application/use-cases/admin/dashboard-surface-routes.ts` (the `/_admin/*` route resolver the partial endpoint reuses)
> - Presentation reference — the persistent shell (`wrapInShell`) + the `#admin-surface-content` region the SPA module swaps
>
> **API Routes**: the `/_admin/*` handlers have a partial-render mode — a request carrying header `X-Sovrium-Partial: content` (primary) OR query-param `?_partial=1` (fallback) returns ONLY the inner HTML of `#admin-surface-content` (no shell/sidebar/`<html>` wrapper). It reuses the shell's `resolveAccess`, so an anonymous / non-admin partial request gets the SAME canonical anti-enumeration 404 (S1). The partial mode is a response variant of these routes.
> **E2E Specs**: `specs/admin/console/dashboard/shell-spa.spec.ts`
> **Status**: `[x]` Complete

---

## Overview

The console has an **SPA feel**: clicking an `/_admin/*` nav link (or a ⌘K result) swaps ONLY the `#admin-surface-content` region; the persistent chrome (sidebar + ⌘K palette + breadcrumb actions) stays mounted; there is no full document reload; and back/forward + refresh + deep-link work.

This is the navigation contract of the **pure operational data console** shell — it carries no config-editing behavior of its own; it is the content-swap mechanism the Data-tab pages (records / runs / submissions / accounts / analytics) compose with.

### Progressive enhancement

The SPA module is a **progressive enhancement**: the sidebar links stay real `<a href="/_admin/{family}">`, so the console still works without JS (full reload). The partial-render mode is invisible to a no-JS client.

### Anti-enumeration (standing rule S1)

The partial endpoint reuses the shell's `resolveAccess`, so an anonymous / non-admin partial request returns the SAME canonical **404** as the full-document request — never 401/403, never content (S1 anti-enumeration).

### Vision alignment (docs/vision/VISION.md)

A self-hosted operator console should feel as fast as a hosted SaaS dashboard without shipping a heavy SPA framework or sacrificing deep-linkability. Content-only navigation gives the console a single-page feel (persistent chrome, no reflow, hydrated islands) while every surface stays a real, refreshable, deep-linkable URL — and the unauthorized path stays a flat 404.

---

## US-ADMIN-CONSOLE-DASHBOARD-SHELL-SPA: Navigate the data console SPA-style: swap content, keep the chrome, preserve URLs and access control

**As a** Sovrium admin, **I want to** click console nav links (or ⌘K results) and have only the content region swap — with the sidebar, ⌘K palette, and breadcrumb staying mounted, the URL + history kept in sync, deep-links/refresh rendering the full shell, and unauthorized partial requests 404ing — **so that** the data console feels like a fast single-page app while every surface stays a real, refreshable, deep-linkable, access-controlled URL.

### Behavior contract

| Concern               | Contract                                                                                                                           |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| Content swap          | A nav-link click swaps only `#admin-surface-content`; the persistent sidebar node is preserved (not re-created)                    |
| Partial fetch         | Navigation issues a partial request (`X-Sovrium-Partial: content` / `?_partial=1`) returning content-only HTML and updates the URL |
| History               | Back restores the previous surface; forward re-applies it — both by content swap with the correct active row                       |
| Deep-link / refresh   | A direct hit / hard refresh renders the FULL shell, not the partial fragment                                                       |
| Anti-enumeration (S1) | The partial endpoint 404s for anonymous and non-admin callers — identical to full-document behavior, never 401/403                 |
| Island hydration      | An island in the swapped surface is hydrated and interactive after the swap (no dead SSR skeleton)                                 |
| Graceful fallback     | A non-OK partial response falls back to a full navigation to the same URL; the ⌘K palette uses the SPA path                        |
| Focus + scroll        | After a swap, focus moves to the new content region and scroll resets to top                                                       |

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| ADMIN-DASHBOARD-SHELL-SPA-001        | Clicking a nav link swaps content without re-creating the persistent sidebar node                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                | ✅     |
| ADMIN-DASHBOARD-SHELL-SPA-002        | Nav issues a partial fetch (content-only response) and updates the URL                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           | ✅     |
| ADMIN-DASHBOARD-SHELL-SPA-003        | URL + history: back restores the previous surface, forward re-applies it, with the correct active row                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | ✅     |
| ADMIN-DASHBOARD-SHELL-SPA-004        | Deep-link / refresh renders the FULL shell, not the partial fragment                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | ✅     |
| ADMIN-DASHBOARD-SHELL-SPA-005        | The partial endpoint 404s for anonymous and non-admin callers (header + query-param forms), never 401/403                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        | ✅     |
| ADMIN-DASHBOARD-SHELL-SPA-006        | An island in the swapped surface is hydrated and interactive after the swap                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      | ✅     |
| ADMIN-DASHBOARD-SHELL-SPA-007        | Graceful fallback to full nav on a non-OK partial; the ⌘K palette uses the SPA path                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              | ✅     |
| ADMIN-DASHBOARD-SHELL-SPA-008        | After a swap, focus moves to the new content region and scroll resets to top                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | ✅     |
| ADMIN-DASHBOARD-SHELL-SPA-009        | No hardcoded config credential appears in the rendered HTML of any admin surface. Redaction is a property of the SHELL, so every page inherits it. Owned here rather than by [`US-ADMIN-CONFIG-SCHEMA`](../../config/schema.md) so the invariant survives that page being deleted                                                                                                                                                                                                                                                                                                                                                                | ✅     |
| ADMIN-DASHBOARD-SHELL-SPA-010        | The swap replaces only the CONTENTS of `#admin-surface-content`: the region NODE survives (proven by a sentinel on the region itself, not only on the sidebar), it still draws exactly two children (the chrome bar first, the body wrapper second), and its `data-admin-content` marker is intact. `-001`'s sidebar sentinel cannot see this: a swap implemented as `region.replaceWith(fresh)` keeps the sidebar alive and still destroys the region, taking the scroll position, the focus target and the bar's sticky containing block with it. The distinction became load-bearing when the body moved into an inner wrapper beside the bar | ✅     |
| ADMIN-DASHBOARD-SHELL-SPA-011        | After a swap the chrome bar is still `position: sticky` AND flush with the top of the scrolling column. Both readings are taken, since `sticky` survives on an element whose containing block moved, and "flush at scroll 0" is trivially true for a `static` bar. The SIDEBAR, which lives outside the swapped region, re-derives exactly ONE `aria-current="page"` row from the new URL, while the breadcrumb INSIDE the region repaints with the surface: the two mechanisms answer "where am I" from opposite sides of the swap boundary                                                                                                     | ✅     |
| ADMIN-DASHBOARD-SHELL-SPA-012        | No console route family carries a scheme toggle in its chrome (neither `admin-scheme-toggle` nor the retired `design-system-scheme-toggle`), because the theme has one home, the account menu, which every route family draws                                                                                                                                                                                                                                                                                                                                                                                                                    | ✅     |
| ADMIN-DASHBOARD-SHELL-SPA-013        | Clicking the sidebar entry for the address ALREADY on screen is a no-op: no partial fetch is issued for it, and a DIFFERENT entry's partial, seen by the same recorder, is the positive control. A console tab that is part of the address is carried by it (`?tab=insights`), so a sidebar entry, which names the surface's route and no tab, is a different address: clicking it from a tab is a navigation the address shows, and Back returns to the tab with its figures. The selection is never lost silently: the invisible same-address swap that once took a client-only tab selection with it cannot happen to it                      | ✅     |
| ADMIN-DASHBOARD-SHELL-SPA-REGRESSION | An admin navigates the console SPA-style end to end (404 gate, content swap + partial fetch, back/forward, hydration, focus/scroll, deep-link refresh, fallback)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | ✅     |

| ADMIN-DASHBOARD-SHELL-SPA-014 | The language switch **survives an SPA swap** and never walks the operator out of the mount. **Part one**: the control is stamped on its own DOM node, a sidebar navigation swaps the surface, and the node is asserted to be the SAME one, distinguishing "it still works" from "the page reloaded and a fresh control was built", which is exactly the difference the IIFE makes and which no behavioural check can see. Then it is opened and its options are still populated. **Part two** is the mount prefix: a console navigation dropping `/_admin` leaves for the HOST app, which answers 200 rather than 404, so the exit is silent and reads as the console having broken. No option links to a bare `/fr/`, and after the gesture the address is inside the mount with the sidebar still on screen | ✅ |
| ADMIN-DASHBOARD-SHELL-SPA-015 | Session-bound markers arriving in the region the shell SWAPS are filled, not left blank. `hydrateSessionBindings` is idempotent by construction (the markers carry the TEMPLATE, never the resolved value, precisely so a surface that mounts late can ask again), and the swap asks. The console root's own greeting is `Welcome[, $session.name]`, so an operator arriving home by sidebar navigation is greeted by name | ✅ |
| ADMIN-DASHBOARD-SHELL-SPA-016 | The document title follows the swap. A swap that leaves the previous surface's title standing is invisible on screen and wrong everywhere a title is actually read (the tab strip, a bookmark, the history entry the swap itself pushes), so the destination's title is compared against the one a full load of that same surface produces, rather than against a literal no one would notice drifting | ✅ |
| ADMIN-DASHBOARD-SHELL-SPA-017 | A console document carries exactly one navigation island host, the console's own: its sidebar adds no app navigation beside it, on arrival and after a swap. Two controllers would both answer every sidebar click; the console's sidebar therefore opts out of the app navigation explicitly, since an app sidebar swaps its pages by default | ✅ |
| ADMIN-DASHBOARD-SHELL-SPA-018 | Theme lives in the account menu alone, as radio items with System checked by default, and no header control repeats it | ⏳ |
| ADMIN-DASHBOARD-SHELL-SPA-019 | Sign out in the account menu is a neutral item: red is kept for what destroys something | ⏳ |

### E2E spec ID → file mapping

| Spec ID range                                                       | Spec file                                         |
| ------------------------------------------------------------------- | ------------------------------------------------- |
| ADMIN-DASHBOARD-SHELL-SPA-001 .. -019 + -REGRESSION + -REGRESSION-2 | `specs/admin/console/dashboard/shell-spa.spec.ts` |

### Implementation References

- **Application (route resolver reused by the partial mode)**: `src/application/use-cases/admin/dashboard-surface-routes.ts`
- **Presentation (persistent shell + `#admin-surface-content` swap target)**: the `wrapInShell` shell + the SPA client-nav module (`src/presentation/islands/navigation/spa-nav-swap.ts`)
- **E2E Spec**: `specs/admin/console/dashboard/shell-spa.spec.ts`

### Platform behaviour, not configuration

The SPA content-swap mechanism this US specifies — the partial-render response variant (`X-Sovrium-Partial: content` / `?_partial=1` returns only the inner HTML of `#admin-surface-content`), the client-side `pushState`/`popstate` History wiring, the post-swap island re-hydration, the focus + scroll reset, and the graceful full-nav fallback — is a **runtime rendering optimization of the shell itself**, NOT a shape any Sovrium config component declares. There is **no honest config analog**: a config author already gets deep-linkable, refreshable URL surfaces (the destinations the swap moves between), but the _swap mechanism_ is a platform-level progressive enhancement, not a `dataSource` / `action` / component the config language expresses. The destinations the SPA swaps between are themselves config; only the swap _transport_ is platform.

---

## Out of scope

- The sidebar nav contents — `US-ADMIN-CONSOLE-DASHBOARD-DATA-NAV` (this US asserts the swap MECHANISM, not the nav contents).
- The data pages themselves (records / runs / submissions / accounts / analytics) — their own US.
- Runtime config editing — config is code-only; the console has no editing surface to navigate to.

## Dependencies

- **`US-ADMIN-DASHBOARD-SYSTEM-CONFIG-MOUNT`** — the console must be auto-mounted at `/_admin` for the SPA shell to exist.
- **`US-ADMIN-DASHBOARD-LOGIN`** — admins reach the console (and thus the SPA shell) via the operator sign-in.
- **`US-ADMIN-CONSOLE-DASHBOARD-DATA-NAV`** — the Data-only sidebar whose links the SPA swaps.

## Implementation Notes

- The partial-render mode is a RESPONSE VARIANT of the `/_admin/*` handlers (content-only when the partial header/param is present), reusing `resolveAccess` so the unauthorized path is the same canonical 404 (S1).
- The SPA module is progressive enhancement: links stay real `<a href>` so the console works without JS (full reload).
- **The console's addresses follow its labels.** The swaps these criteria drive land on `/_admin/records`, `/_admin/runs`, `/_admin/submissions` and so on; the `/_admin/tables`-style addresses answer a 301 to them (owned by `US-ADMIN-CONSOLE-DASHBOARD-DATA-NAV`, `-039`/`-040`). A sidebar row lives in a collapsible group that starts shut unless it holds the current page, so a criterion that clicks a row in another group unfolds that group first — unfolding is chrome state and fetches nothing, so it cannot disturb a criterion counting partial requests (`-013`).
- **The fixture declares every family it visits.** A page whose feature the host does not declare answers 404, and a 404 carries no chrome to measure — so the route-family sweep of `-012` boots a host declaring tables, forms, an automation, an agent, a bucket, a link and a connection.
