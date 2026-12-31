# Client-side Navigation Between App Pages

> **Feature Area**: Pages - Navigation Components
> **Schema**: none: engine behaviour, with no configuration key

---

## Overview

A link that loads a whole document is simple and always correct, but it makes every table and board start from nothing on every visit: a reader moving between two pages they use all day watches the same skeleton redraw the same rows each time.

Every page of an app swaps its `<main id="main-content">` element in place of a document load, with no configuration. The document, the island runtime and the client's query cache survive the swap, so rows the reader has already seen are on screen at once on return and refresh in the background. A static build (`sovrium build`) swaps between its own pages.

The sidebar component sits INSIDE `<main id="main-content">`, so it is re-rendered by the server with each destination and carries the right `aria-current` mark.

### Component Types Covered

| Component | Schema Type | Purpose                                  |
| --------- | ----------- | ---------------------------------------- |
| Sidebar   | `sidebar`   | Navigation whose links are content swaps |

---

## US-PAGES-NAVIGATION-SPA-NAVIGATION: Client-side Navigation Between App Pages

**As a** developer,
**I want to** turn a click on an in-app link into a swap of the page's content region,
**so that** readers move between pages without a reload and keep the rows they have already loaded on screen.

### Configuration

```yaml
pages:
  - name: deals
    path: /deals
    components:
      - type: sidebar
        props:
          id: app-sidebar

        groups:
          - label: Workspace
            items:
              - label: Deals
                href: /deals
              - label: Reports
                href: /reports
      - type: table
        dataSource:
          table: deals
        columns:
          - field: name
            label: Deal
```

### The wire contract

- The client fetches the destination with the request header `X-Sovrium-Partial: content`.
- The server runs the same authentication, 404 and redirect path as for the full page, and answers the OUTER `<main id="main-content">` element with `X-Sovrium-Partial: content` (the echo), a percent-encoded `X-Sovrium-Title`, `X-Sovrium-Density` (the zone density step), and `X-Sovrium-Needs-Client: 1` when the destination needs `/assets/client.js`.
- Every page response carries `Vary: X-Sovrium-Partial`, so a shared cache never serves a partial for a full request.
- The server declines the partial (full HTML, no echo) when the destination declares `page.scripts`, `page.presence: true`, or `page.layout.sidebar`, because each lives outside the swapped region.
- The client loads the document in full when the echo is missing, the response was redirected, the response is not OK, or the current document holds a record-bound layout sidebar or presence host outside the region.

### Acceptance Criteria

| Spec ID               | Criterion                                                                                                                                                                                                                          | Status |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-SPA-NAV-001 | A sidebar click swaps the content region for the destination without reloading the document                                                                                                                                        | ✅     |
| APP-PAGES-SPA-NAV-002 | The document title becomes the destination page title                                                                                                                                                                              | ✅     |
| APP-PAGES-SPA-NAV-003 | The current-entry mark moves to the destination entry                                                                                                                                                                              | ✅     |
| APP-PAGES-SPA-NAV-004 | Browser back and forward re-swap the content region in the same document                                                                                                                                                           | ✅     |
| APP-PAGES-SPA-NAV-005 | Rows already loaded on a table or board are on screen at once on return, then refreshed in the background                                                                                                                          | ✅     |
| APP-PAGES-SPA-NAV-006 | A destination answering an error to the partial request is loaded as a whole document instead                                                                                                                                      | ✅     |
| APP-PAGES-SPA-NAV-007 | A destination declaring scripts, presence or a layout sidebar is loaded as a whole document                                                                                                                                        | ✅     |
| APP-PAGES-SPA-NAV-008 | Modified clicks, new-tab links, data-no-spa links, and console or API links are never intercepted                                                                                                                                  | ✅     |
| APP-PAGES-SPA-NAV-010 | A destination that needs the client runtime gets it exactly once after a swap                                                                                                                                                      | ✅     |
| APP-PAGES-SPA-NAV-011 | An edit still waiting to auto-save is saved when a navigation unmounts the grid                                                                                                                                                    | ✅     |
| APP-PAGES-SPA-NAV-012 | An amount committed with Enter on an auto-saving grid is saved when the reader clicks away at once                                                                                                                                 | ✅     |
| APP-PAGES-SPA-NAV-013 | An amount committed with Enter on a manually-saved grid is saved when the reader clicks away at once                                                                                                                               | ✅     |
| APP-PAGES-SPA-NAV-014 | A stage picked from a select cell is saved when the reader clicks away at once                                                                                                                                                     | ✅     |
| APP-PAGES-SPA-NAV-015 | A checkbox ticked in a grid cell is saved when the reader clicks away at once                                                                                                                                                      | ✅     |
| APP-PAGES-SPA-NAV-016 | A committed edit whose save is still in flight when the grid is swapped away is saved                                                                                                                                              | ✅     |
| APP-PAGES-SPA-NAV-017 | The same committed edit with no navigation after it is saved within a second                                                                                                                                                       | ✅     |
| APP-PAGES-SPA-NAV-018 | A form placed with formRef on a page reached by a swap follows its onSuccess redirect                                                                                                                                              | ✅     |
| APP-PAGES-SPA-NAV-019 | A form placed with formRef on a page reached by a swap shows its onSuccess message in place                                                                                                                                        | ✅     |
| APP-PAGES-SPA-NAV-020 | A formRef form writing to a table from a page reached by a swap writes one row, posts no document and announces the write                                                                                                          | ✅     |
| APP-PAGES-SPA-NAV-021 | Every inline runtime on a page reached by a swap works there                                                                                                                                                                       | ✅     |
| APP-PAGES-SPA-NAV-022 | After swapping back and forth three times, one action has exactly one effect                                                                                                                                                       | ✅     |
| APP-PAGES-SPA-NAV-023 | A sidebar swaps the content region by default                                                                                                                                                                                      | ✅     |
| APP-PAGES-SPA-NAV-024 | A sidebar's fetched entries stay on screen across a swap, drawn from what the document already fetched, then refreshed in the background                                                                                           | ✅     |
| APP-PAGES-SPA-NAV-026 | A swap from a page whose fetched entry is current to an authored entry in the same group, or in another group, marks the destination entry, and a swap between two fetched entries moves the mark                                  | ✅     |
| APP-PAGES-SPA-NAV-027 | On a page with no sidebar and no island, an in-app link swaps the content region: one partial request, the document kept, the title and the focus moved to the destination, and no island script downloaded before the click       | ✅     |
| APP-PAGES-SPA-NAV-028 | Holding the pointer or the keyboard focus on an in-app link for 65 ms fetches the destination once, marked `X-Sovrium-Prefetch: 1`, and the click then swaps with no further request                                               | ✅     |
| APP-PAGES-SPA-NAV-029 | A prefetch is not a visit: with analytics on, holding the pointer on a link sends no page view, and the click that swaps to it sends exactly one, for the destination                                                              | ✅     |
| APP-PAGES-SPA-NAV-030 | While a navigation waits on the server, the content region is marked busy at once and a progress bar appears after 100 ms; both are gone once the destination is swapped in                                                        | ✅     |
| APP-PAGES-SPA-NAV-032 | After a sign-out or a sign-in made on the page without loading a new one, a click never shows a page fetched ahead for the previous reader, even a click made the moment the change is answered, and lands where a full load lands | ✅     |
| APP-PAGES-SPA-NAV-033 | After a sign-out in another tab of the same browser, a click in the first tab never shows a page it fetched ahead for the previous reader                                                                                          | ✅     |
| APP-PAGES-SPA-NAV-034 | A sign-out made on the page before any link is pointed at, on a page that has already sent many requests, still makes the next click load the whole page as the signed-out visitor                                                 | ✅     |
| APP-PAGES-SPA-NAV-035 | Back and forward to a page seen in this tab show it at once, its islands drawn from what they already read, before any answer, and read it again behind                                                                            | ✅     |
| APP-PAGES-SPA-NAV-036 | A click on a link to a page seen in this tab shows it at once, and the page the second read answers replaces it when it changed and the reader has not touched the page                                                            | ✅     |
| APP-PAGES-SPA-NAV-037 | When the second read answers the same page, the page on screen is left untouched                                                                                                                                                   | ✅     |
| APP-PAGES-SPA-NAV-038 | Once the reader has touched a page shown from memory, a changed second read does not replace it, and her next visit shows the fresh page at once                                                                                   | ✅     |
| APP-PAGES-SPA-NAV-039 | After the reader writes to a table on another page, by a form or by an edit in a grid, a page she saw that lists that table is never shown from memory, and arrives with the change                                                | ✅     |
| APP-PAGES-SPA-NAV-040 | After a sign-out made on the page, a page kept for the previous reader is never shown again, not even by the back and forward buttons                                                                                              | ✅     |
| APP-PAGES-SPA-NAV-041 | When the page’s live connection is closed because the session ended elsewhere, a page kept for that reader is never shown again                                                                                                    | ✅     |
| APP-PAGES-SPA-NAV-042 | When the page’s live connection is closed because the reader’s access changed, a page kept for her is never shown again, and her next visit is answered with her current access                                                    | ✅     |
| APP-PAGES-SPA-NAV-043 | Pages shown from memory are held in the tab’s memory only, never in local storage, session storage, IndexedDB or the Cache Storage                                                                                                 | ✅     |
| APP-PAGES-SPA-NAV-044 | A page declaring scripts is never shown from memory: going back to it loads it again as a whole document, and its script runs again                                                                                                | ✅     |
| APP-PAGES-SPA-NAV-045 | On a first visit, a page that has not arrived after 100 ms is drawn dimmed under a progress bar, and one that arrives sooner shows neither                                                                                         | ✅     |
| APP-PAGES-SPA-NAV-046 | An answer marked never to be stored is never shown from memory on back or forward, while a page seen beside it is                                                                                                                  | ✅     |
| APP-PAGES-SPA-NAV-047 | After the reader’s access changes with no live connection to say so, the second read of a page shown from memory loads the address in full, even once she has touched the page                                                     | ✅     |
| APP-PAGES-SPA-NAV-048 | When the browser changes account through requests a tab never sees, before that tab’s first link, the page the tab opened on is never shown to the new reader                                                                      | ✅     |
| APP-PAGES-SPA-NAV-049 | After the browser’s session changes through requests this tab never heard, nothing the tab kept is shown, not even for a moment, and the next navigation loads in full                                                             | ✅     |
| APP-PAGES-SPA-NAV-050 | When the second read of a signed-in reader’s page shown from memory cannot reach the server, the page is not left on screen: the address loads as a whole document                                                                 | ✅     |
| APP-PAGES-SPA-NAV-051 | After a sign-out made from a page outside in-page navigation, another tab’s next navigation loads in full and never shows a page it kept                                                                                           | ✅     |

### Every page, prefetch and feedback (`-027` to `-030`, DEC-1638)

In-page navigation is not something a page turns on: every page of the app takes part, sidebar or not, and the engine alone decides when a link loads the whole document instead (the cases listed in the wire contract above, plus `data-no-spa` on a link). A page that takes part says so on its root element, `<html data-sovrium-navigation>`; a page of the operator console never carries it, because the console has its own navigation.

- **What a page pays for it.** A small click interceptor, its own script, loaded on every page that takes part; the code that fetches and swaps loads on the first hover, focus or click of an app link. A page with no island downloads no island script for navigation (`-027`). Taking part adds at most one script request and one `modulepreload` link to a page, beyond what it loads without navigation: the interceptor is one file, and the code it shares with the fetch-and-swap engine is not a second chunk fetched up front (held by the performance check's `modulepreloads` rows rather than by a spec).
- **Prefetch.** Holding the pointer or the keyboard focus on an app link for 65 ms, or touching it, fetches the destination once with `X-Sovrium-Prefetch: 1` (a page cannot set the browser's own `Sec-Purpose` header on a fetch). A prefetched page is kept 30 seconds; one prefetch is in flight at a time and at most five are kept. A prefetch is skipped when the browser asks to save data, on a 2g connection and in low-data mode (held by the prefetch policy's unit test, which no browser can emulate reliably).
- **A prefetch is not a visit (`-029`).** Nothing a visit records happens on a prefetch: the page-view beacon and a record page's recent-items entry run when the page is swapped in, not when it is fetched. The server writes nothing for a page answer.
- **Feedback (`-030`).** The content region gets `aria-busy="true"` the moment a navigation starts and a progress bar (`role="progressbar"`) after 100 ms, so a fast navigation shows no bar. Both go when the destination is in. A page already seen shows at once (`-035`).
- **The sidebar stays correct across a swap.** It is drawn inside the content region, so the server redraws it with each destination: an entry shown only inside its section appears and leaves with the section, and the current mark moves (`APP-PAGES-SIDEBAR-CURRENT-006`).

### A change of account (`-032` to `-034`, DEC-1638)

Pages fetched ahead are fetched as whoever is signed in at that moment, so nothing kept may outlive that reader.

- **On the page (`-032`).** A sign-in, a sign-up, a sign-out, an impersonation, a switch of organisation or a verification made from the page, by whichever form, button or menu, drops every page fetched ahead, stops fetching ahead, and makes the next click load the whole document as the new reader. The spec drives it with the page's own controls on purpose: a « Log Out » button with no `onSuccess` and a sign-in form with no redirect, neither of which loads a document. A sign-out sent outside the page (another tab, `page.request`) is `-033`'s case. The positive control in the same test: before the change, the page held under the pointer is swapped in with no request of its own. The click follows the change as soon as its answer starts to arrive, so the change counts from the moment it is sent.
- **Early, on a busy page (`-034`).** A change made before the reader has pointed at any link, on a page that has already sent more requests than the browser keeps on record, still counts. The spec shrinks that record to 20 entries and fills it, so the case stays fast. Its positive control is the same busy page without the sign-out: the page held under the pointer is swapped in.
- **In another tab (`-033`).** A change of account in any tab of the same browser drops what every other tab of the app kept for the previous reader, and their next in-app click loads the whole document. The page already on screen there stays as it was drawn until that click, as on any website.
- **Access of the same reader.** A page fetched ahead is held at most 30 seconds, in the tab that fetched it, and is never shown to another reader. Every answer from the server applies the reader's current access ("not found" when it was withdrawn).

### A page already seen, shown from memory (`-035` to `-051`, DEC-1668)

The engine keeps, in the tab's memory only, the last 20 pages the reader has seen in it: the partial the server answered for each, never a copy of the page as it stood on screen. The pages fetched ahead of a click (`-028`) are entries of the same store, so there is one place to forget.

- **A revisit (`-035` to `-038`).** Back, forward, and a click on a link to a kept page swap it in at once, before any answer, and its islands draw from the answers they already hold (no skeleton). The content region carries `data-revisit="pending"`, and the engine reads the page again behind, as the current reader. The same answer leaves the nodes untouched (`unchanged`). A different answer replaces the page (`swapped`), keeping the scroll position and the focus, unless the reader has started interacting since the page was shown: then the page stays as she is reading it (`kept`) and the fresh answer is the one her next visit shows. Interacting is a pointer press, a key press, a wheel or a touch anywhere in the document, or focus moving into the region; a hover and a scroll by the browser do not count. An answer that is not a partial (an error, a redirect) loads the address as a whole document.
- **Scroll and forms.** Back and forward bring the scroll position the page had when it was left; a link starts at the top. A form comes back as the server drew it: unsaved typing is never brought back from memory.
- **Forgotten after a write (`-039`).** A write's receipt names the tables it changed, and every kept page reading one of them is dropped; a write that carries no receipt drops every kept page.
- **Forgotten when the reader may have changed (`-040` to `-042`, `-033`).** An account change made on the page or in another tab of the same browser, and a live connection of the page closed with `4401` (session ended) or `4001` (access changed), empty the whole store, and the next navigation loads the whole document. Each kept page also names the reader it was drawn for.
- **Only while the browser holds the same session (`-046` to `-051`, DEC-1668).** Each kept page names the reader and the session it was drawn for. A second cookie, the session mark, is set and cleared by the server with the session cookie and expires with it; unlike the session cookie, the page can read it. Before any navigation uses something kept, the engine compares the mark with the one the store was filled under, and when they differ it forgets everything and loads the whole document (`-049`, `-051`). When the second read finds the session ended or the reader's access changed, the address loads in full, even once she has touched the page (`-047`). A page drawn for a signed-in reader is never left on screen when its second read cannot reach the server (`-050`). An answer marked never to be stored (an invitation, a two-step code, a page unlocked by a password, a page drawn back after a form) is never kept (`-046`), and the page a tab opened on is only ever handed back to the reader it was drawn for (`-048`). A document the browser restores from its back-forward cache forgets everything; Playwright's Chromium has that cache turned off, so a unit test of the engine holds it.
- **Memory only (`-043`).** Nothing is written to local storage, session storage, IndexedDB or the Cache Storage: closing the tab forgets everything.
- **Never kept (`-044`).** A page declaring `scripts`, `presence` or a layout sidebar loads as a whole document every time, back and forward included.
- **The first visit (`-045`).** The region is marked busy at once; at 100 ms a page that has not arrived is drawn dimmed and the progress bar shows. A page that arrives sooner shows neither.
- **No configuration.** 20 pages, 1 MB per page and 100 ms are the engine's.

### Implementation Notes

- **A swap is told apart from a reload by a marker.** Every positive criterion plants `window.__spaMarker` before the click and requires both the partial request and the surviving marker, so a full load that lands on the right page can never pass one.
- **`-005` holds the return visit's records read unanswered by a route**; the rows must already be visible and no skeleton (`tr[data-skeleton-row]` for the grid, the `Loading kanban board...` status for the board) may be drawn. The held read itself proves the background refetch was sent. The client marks the leaving page's inactive queries stale rather than removing them.
- **A swap runs the swapped region's inline scripts, once each (`-018` to `-022`).** A `formRef` form, a guest comment form, a placed toast, a reorderable list, a folding sidebar and a favourite star each ship an inline `<script>`; parsed through a `<template>`, it would arrive inert and the form would fall back to a native POST. `-022` swaps to each page three times and then counts one comment request, one reorder toast and one favourite write. The save-for-later control is only drawn on a form's own page, which carries no app sidebar, so `-021` reaches it from the sidebar link without asserting a swap.
- **A static build swaps between its own pages (`CLI-COMMANDS-BUILD-019`, `-020`, DEC-1638).** A static host answers no partial request, so a built page fetches the destination's whole document and swaps in its content region, provided the document belongs to the same build (it carries the same app marker and a `<main id="main-content">`); anything else loads in full.
- **`-008` asserts absences, so it carries a positive control as its last step** — a plain in-app link in the same app must produce a partial request.
- **The navigation island host is emitted OUTSIDE `<main id="main-content">`** (`<span hidden data-island="spa-nav" data-island-props='{"regionId":"main-content","scope":"app"}'>`), so the swap never unmounts its own controller.
- **A pending debounced cell edit is flushed before the grid unmounts** (`-011`); the spec clicks away straight after typing, inside the fixed 500 ms auto-save wait, so the edit is still pending at the click.
- **A committed edit is saved even when the reader leaves at once** (`-012` to `-017`). Enter on a text cell (auto-saving and manually-saved grids), a select pick and a checkbox tick each start their save before the click on a sidebar entry, and that save is not cancelled when the swap unmounts the grid. `-016` holds the save on the network until the swap has finished, so the race is certain rather than left to timing; `-017` is the control with no navigation. Each criterion reads both the stored value and a moved `updated_at`, then loads the grid again from scratch.
- **`sovrium:navigated` is dispatched after every swap**, so custom scripts can follow the address.
- **The sidebar is re-rendered with each destination**, so its own scroll position starts again on each navigation.
- **A sidebar's fetched entries survive a swap (`-024`, DEC-807 amendment).** The sidebar still arrives with each destination, but a group's `source` entries are kept per document, keyed by the source's endpoint: the swapped-in sidebar draws them at once from what this document already fetched, then refreshes them in the background, as `-005` does for a table's rows. The spec holds the refresh unanswered, so a sidebar that waits for the network fails rather than passes; a full document load starts with an empty cache.
- **One island runtime per document** depends on how the binary builds its islands, so it is pinned in the binary packaging tier as `CLI-PACKAGING-ASSET-015` rather than here.

### Implementation References

- **Manual**: `src/domain/models/app/pages/components/component-types/layout/sidebar-client-navigation.docs.md`
- **Visited-page store**: `src/presentation/islands/navigation/spa-nav-page-store.ts`; the reader signals in `spa-nav-account.ts`; the feedback in `spa-nav-feedback.ts`
- **Interactivity detection**: `src/presentation/render/page/page-interactivity.ts` → `hasInteractiveFeatures` (decides `X-Sovrium-Needs-Client`)
- **Main region**: `src/presentation/render/page/page-main.tsx` → `MainShell`
- **Related story**: `docs/user-stories/as-developer/pages/navigation/sidebar-client-current.md` (the `sovrium:navigated` contract)

---

## Regression Tests

| Spec ID                          | Workflow                                                                                                               | Status |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------- | ------ |
| `APP-PAGES-SPA-NAV-REGRESSION-1` | A reader moves around a workspace without reloading, keeps their rows, and still gets full loads where they are needed | `[x]`  |

---

## Coverage Summary

| User Story                         | Title                                    | Spec Count            | Status   |
| ---------------------------------- | ---------------------------------------- | --------------------- | -------- |
| US-PAGES-NAVIGATION-SPA-NAVIGATION | Client-side Navigation Between App Pages | 48                    | Complete |
| **Total**                          |                                          | **48 + 1 regression** |          |
