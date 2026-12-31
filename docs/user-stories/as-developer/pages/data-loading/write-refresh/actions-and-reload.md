# Write Refresh: Actions and Reload

> **Feature Area**: Pages - Data Loading
> **Schema**: none new; `onSuccess.reload` refreshes in place; `onSuccess.navigate` (`src/domain/models/app/pages/components/action-fetch.ts`, `action-response.ts`)
> **API Routes**: `/api/automations/:name/webhook` (its answer's receipt, pending or not, from US-PAGES-DATA-LOADING-WRITE-REFRESH); the page's own partial
> **E2E Specs**: `specs/pages/data-loading/write-refresh/actions-and-reload.spec.ts`
> **Decision**: DEC-1667 (points 9, 10, 12 and 13, amendment 2, point 5, and amendments 4 and 5); ADR-068
> **Status**: `[x]` Complete

## Overview

A button that calls an automation is how an app does anything beyond a plain save: mark an order delivered, plan a visit, send a quote. When the run changes what the page shows, authors write `reload: true`. Loading the whole document would lose the scroll position and the focus.

An action refreshes the page in place: `reload: true` swaps the page's main region from its partial instead of loading the document, a section someone is typing in is left alone until they are done, a run that answers early still refreshes the page when it ends, and a move to another page starts as soon as the answer arrives.

### What others do

- **Retool** re-runs the queries a button's success handler lists; the page is never reloaded.
- **Hotwire (Turbo)** answers a form with a stream of element replacements, or morphs the whole page in place, keeping scroll and focus.
- **htmx** swaps the targeted element and leaves the rest of the page untouched.

## US-PAGES-DATA-LOADING-WRITE-REFRESH-ACTIONS-AND-RELOAD: An action refreshes the page in place

**As a** developer whose page buttons call automations that change what the page shows,
**I want to** have `reload: true` refresh the page without loading the document, a run that answers early refresh it when it ends, and a move to another page happen at once,
**so that** the people using my app keep their place, their focus and what they were typing, with no change to my config.

### How It Works

| Action                                                                                                                                             | What the person sees                                                                                                              | Target                         |
| -------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| `onSuccess.reload: true`                                                                                                                           | the page's main region, shell regions and title drawn again from the page's partial; the scroll position and the focus kept       | 0 document loads               |
| `reload: true` when the partial cannot be had (its request fails or does not answer as a partial), or when the write changed the reader's language | one document load                                                                                                                 | 1 document load                |
| A region holding unsaved input when a refresh arrives                                                                                              | left as it is, marked `data-refresh-deferred="true"`, and drawn again once that input is saved or put back as it was              | what was typed is never erased |
| A webhook that answers before its run ends                                                                                                         | every element reading what the run writes is refreshed when the run's writes arrive (for up to 30 seconds; after that, read once) | 0 document loads               |
| `onSuccess.navigate` to a page of the app                                                                                                          | the destination drawn in place, starting on the answer                                                                            | 0 document loads               |

### Acceptance Criteria

| Spec ID                                    | Criterion                                                                                                                                                                                         | Status |
| ------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-WRITE-REFRESH-ACTIONS-001        | A button whose call to a webhook ends with reload draws the run's write in the main region in place, keeping the scroll position, with no document loaded                                         | ✅     |
| APP-PAGES-WRITE-REFRESH-ACTIONS-002        | When the page partial cannot be fetched, reload falls back to exactly one document load, which shows the run's write                                                                              | ✅     |
| APP-PAGES-WRITE-REFRESH-ACTIONS-003        | A reload does not redraw a region holding unsaved input, keeping what was typed, and redraws it once that input is put back                                                                       | ✅     |
| APP-PAGES-WRITE-REFRESH-ACTIONS-004        | A webhook that answers before its run ends shows the record its run created in the list on the page, with no document loaded                                                                      | ✅     |
| APP-PAGES-WRITE-REFRESH-ACTIONS-006        | A navigate after a webhook call draws the destination in place as soon as the answer arrives, with no document loaded                                                                             | ✅     |
| APP-PAGES-WRITE-REFRESH-ACTIONS-007        | An automation button sends a mutation id, and the record its run creates shows in the list on the page with no refresh configured                                                                 | ✅     |
| APP-PAGES-WRITE-REFRESH-ACTIONS-008        | Deciding a waiting run with a row action that declares no refresh removes it from the inbox read from the approvals endpoint, approved or turned down, with no document load                      | ✅     |
| APP-PAGES-WRITE-REFRESH-ACTIONS-009        | A button that changes the reader's account and declares no refresh shows her new name in a grid and in a server-drawn list read from the directory endpoint, with no document load                | ✅     |
| APP-PAGES-WRITE-REFRESH-ACTIONS-010        | A file added with an upload control that declares no refresh shows in a grid read from the bucket's endpoint, with no document load                                                               | ✅     |
| APP-PAGES-WRITE-REFRESH-ACTIONS-011        | On a page holding no island, a button that changes the reader's account and declares no refresh shows her new name in the list the server drew from the directory endpoint, with no document load | ✅     |
| APP-PAGES-WRITE-REFRESH-ACTIONS-012        | A button that changes the reader's account on a record's own page shows her new name in the text the server drew from the record, with no document load                                           | ✅     |
| APP-PAGES-WRITE-REFRESH-ACTIONS-013        | After the reader changes her own display name, her next move to another page of the app is drawn in place, with no document load                                                                  | ✅     |
| APP-PAGES-WRITE-REFRESH-ACTIONS-REGRESSION | A delivery day at the workshop: every button refreshes the page in place, keeps what the person was doing, and moves on at once                                                                   | ✅     |

### A write that names no table (DEC-1667 amendments 4 and 5)

A grid reads itself again after one of its own row actions, whatever the route answered (008). Anywhere else (a button, a form, an upload), an accepted write whose answer carries no receipt, or a receipt naming no table, is applied as a write that names no table: every element read from an endpoint or a read model is read again, and nothing bound to a table is (009, 010).

**What the server drew.** The page is read once, and each part the server drew from a read takes the place of the one on screen, never the whole main region. A part is left as it stands when it holds or sits in an island, a confirmation the reader has open, a message an action wrote, something typed and not saved, or the focus of a text field. A part left for what is typed in it stays as it stood until the next write or move.

**A write sent to another site** refreshes nothing by itself: no mutation id leaves the app's own origin. Its author ends the action with `reload: true` when the page shows what it changed.

**`reload: true` is honoured as written.** On a page whose navigation runs it draws the page again in place and waits for a part holding unsaved input (003). On a page with none (the operator console, a page whose navigation is off) it loads the document, with no check for typed text.

**Three cases of their own:**

- **011, a page with no island.** A page holding server-drawn parts and no island loads the lazy write runtime when a write names no table, and refreshes the same way.
- **012, a record's own page.** A write that names no table and says it is incomplete (a change to a person) draws the text of a record page again.
- **013, who a reader is.** The key a page answer names its reader with is made of who she is and what she may read or is drawn differently for (the person, her role, the roles she holds, her groups, her attributes, whether she is unrestricted, her address and its confirmation, her language, her two-step state, how she signed in), and never of her display name, her picture or her notification preferences. So her next move after she renames herself is drawn in place.

### Unit contracts (E2E cannot reach them)

- **The language exception** (`fetch-action-effects.test.ts`): a `reload: true` after a write that changed the reader's language loads the document once; any other reload swaps the partial.
- **The 30-second window** (`apply-write.test.ts`): a pending receipt applies every change event carrying its mutation id for 30 seconds, then reads every concerned element once and stops listening.
- **No timer before a move** (`action-outcome.test.ts`, `success-exit.test.ts`): the move starts in the task that handles the answer.

### Implementation References

- **Client**: `src/presentation/islands/runtime/fetch-action-effects.ts` (`location.reload()`), `runtime/refetch-server-rendered-region.ts`, `runtime/action-outcome.ts` (`NAVIGATE_DELAY_MS`), `runtime/success-exit.ts` (`LEAVE_DELAY_MS`), `runtime/client-core-runtime.ts`, the navigation swap `navigation/spa-nav-swap.ts`; `runtime/apply-write.ts`
- **Server**: `src/presentation/api/runtime/content-partial.ts`
- **Decision**: DEC-1667; ADR-068 D7
- **Pattern**: `docs/architecture/patterns/write-refresh-contract.md`, `docs/architecture/patterns/engine-navigation.md`
- **E2E Spec**: `specs/pages/data-loading/write-refresh/actions-and-reload.spec.ts`

---

## Coverage Summary

| User Story                                             | Title                                 | Spec Count            | Status   |
| ------------------------------------------------------ | ------------------------------------- | --------------------- | -------- |
| US-PAGES-DATA-LOADING-WRITE-REFRESH-ACTIONS-AND-RELOAD | An action refreshes the page in place | 12                    | Complete |
| **Total**                                              |                                       | **12 + 1 regression** |          |
