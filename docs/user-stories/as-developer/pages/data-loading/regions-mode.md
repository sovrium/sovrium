# Regions Mode

> **Feature Area**: Pages - Data Loading
> **Schema**: none: regions are compiled from the page's existing bindings; no key is added
> **API Routes**: every page, asked for its content only (`X-Sovrium-Partial: content`, or `?_partial=1`) or for its regions, in headers only (`X-Sovrium-Partial: regions` with `X-Sovrium-Tables` or `X-Sovrium-Regions`)
> **E2E Specs**: `specs/pages/data-loading/regions-mode.spec.ts`
> **Decision**: DEC-1673 and its amendments 1 to 4; DEC-1775 point 3 (opening a tab asks for its panel alone) and its amendment A1 (a write inside a tab set); ADR-067 D8, ADR-068 D5, ADR-073 D2

## US-PAGES-DATA-LOADING-REGIONS-MODE: In-app navigation shows the destination as soon as it can, and a write redraws only the regions that read what it changed

> **Status**: `[~]` Partial: criteria 001 to 018 are implemented (DEC-1673 amendments 2 to 4; 012 and 013 with DEC-1775 and its amendment A1); 019 and 020 are planned.

**As a** developer whose pages draw lists and records on the server beside forms and buttons that write,
**I want to** have in-app navigation show the destination as soon as it can, whatever the page draws around its content, and a write redraw only the parts of the page that read what it changed,
**so that** clicks and saves cost the server a fraction of a page, and nothing a reader is typing is ever replaced.

### How It Works

Nothing changes in the config. Every component of a page drawn from data (a list, a text bound to a record, a repeat, the sidebar's entries) is a region: the bound component itself with everything inside it, marked with an opaque id that names nothing. Which tables each region reads stays on the server.

**Navigation.** Following an in-app link asks the destination for its content only, and the page shows it as it arrives: the region's opening first, each slow section as soon as it is ready (the same sections a whole page sends late, see [streaming render](./streaming-render.md)). A page that draws its own banner or footer is reached in place too: its content-only answer carries them, and arriving on a page that draws none removes the ones on screen.

**After a write**, a page that draws at least one region sends one request: the tables the write's answer says it changed. The server answers the page's regions that read those tables, drawn exactly as the full page would draw them for that reader, and nothing else. A table the reader may not read counts as no table, and a request left with no table she reads is answered nothing. The request is made in headers; the same words written in an address are answered the whole page. Every such answer is the reader's alone, kept by no cache. The page swaps each one in place. A region holding text the reader typed and has not saved is swapped only once she saves or clears it, and carries `data-refresh-deferred="true"` meanwhile; a region whose text field holds her focus is swapped once the focus leaves it. Any other focus (a button she just pressed) does not hold a region back. No document load.

**While something is open over the page**, the part it was opened from waits, the page's main region as much as a region refreshed alone. A dialog, an alert dialog or a sheet is the reader's work in progress, whether she has typed in it yet or not: it stays open with all she typed, the part under it carries `data-refresh-deferred="true"`, and the other regions are redrawn meanwhile. Once it closes, saved or not, the part is drawn from its latest read, so nothing stale remains. The change that asked for the refresh may be anyone's: another person's, or an automation that updates the record a few seconds after a save.

**When a region cannot be drawn alone**, or the config changed since the page was drawn, the page refreshes its whole main region instead. An answer drawn for another reader is never swapped in: the page loads the address as a whole document.

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                                                                                                                                                              | Status |
| ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-REGIONS-001        | Following an in-app link to a page that draws its own banner shows that page and its banner in the same document, and leaving it removes the banner                                                                                                                    | ✅     |
| APP-PAGES-REGIONS-002        | Following an in-app link to a page whose section is slow shows the destination, in the same document, before that section has been read                                                                                                                                | ✅     |
| APP-PAGES-REGIONS-003        | After a button adds a record, the list of that table updates through one regions request whose answer holds that list alone, never the list of another table, with no document load                                                                                    | ✅     |
| APP-PAGES-REGIONS-004        | A region holding text the reader typed and has not saved is not redrawn until she clears it, and meanwhile says its refresh is deferred, while the other regions are redrawn                                                                                           | ✅     |
| APP-PAGES-REGIONS-005        | A region answer drawn for another reader than the page was drawn for is never swapped in: the page loads the address as a whole document                                                                                                                               | ✅     |
| APP-PAGES-REGIONS-006        | Each server-drawn region carries an opaque id, the same in every render and for every reader, and nothing a region carries says which tables it reads                                                                                                                  | ✅     |
| APP-PAGES-REGIONS-007        | A region answer shows a member exactly what her full page shows in that region: no field and no row she may not read                                                                                                                                                   | ✅     |
| APP-PAGES-REGIONS-008        | A regions answer asked once a write has been answered always holds that write, the reader's own or another person's                                                                                                                                                    | ✅     |
| APP-PAGES-REGIONS-009        | A reader gets only the parts that read tables she may read: a table she may not read, named in a regions request, counts as no table                                                                                                                                   | ✅     |
| APP-PAGES-REGIONS-010        | A regions request naming no table its reader may read draws nothing: an empty answer, kept by no cache                                                                                                                                                                 | ✅     |
| APP-PAGES-REGIONS-011        | A page asked for its regions in its address, not in headers, answers the whole page                                                                                                                                                                                    | ✅     |
| APP-PAGES-REGIONS-012        | Opening a tab of a tab set that is an address shows its panel through one request, whose answer carries that panel alone and none of the sections drawn outside the tab set                                                                                            | ✅     |
| APP-PAGES-REGIONS-013        | A write from inside an open tab of a tab set that is an address shows in its list through one request, keeps that tab open, the focus on the control pressed and the scroll where it was, and a write to a table the tab set does not read leaves the tab set as it is | ✅     |
| APP-PAGES-REGIONS-014        | A page whose own record changes while a dialog holding a form is open over it keeps that dialog open with all that was typed, says its refresh is deferred, and shows the change once the dialog is closed, with no document load                                      | ✅     |
| APP-PAGES-REGIONS-015        | A page whose own record changes while its sheet is being edited keeps what was typed in the sheet, and shows the change once the sheet is saved, both changes kept                                                                                                     | ✅     |
| APP-PAGES-REGIONS-016        | A page whose own record changes while a question asking for a typed name is open over it keeps that question open with the name typed, and shows the change once it is cancelled                                                                                       | ✅     |
| APP-PAGES-REGIONS-017        | A region refreshed alone waits while a dialog opened from it is open, keeping what was typed in it, while the other regions are redrawn, and is redrawn once the dialog is closed                                                                                      | ✅     |
| APP-PAGES-REGIONS-018        | Saving the form of a dialog a refresh waited for closes the dialog and shows both what was saved and the change that waited, with no document load                                                                                                                     | ✅     |
| APP-PAGES-REGIONS-019        | A question asked from a row of a data table, or a dialog another element opens for itself, stays open with what was typed when the page around it is refreshed, and the page shows the change once it is closed                                                        | [ ]    |
| APP-PAGES-REGIONS-020        | When what a refresh waited for closes, the focus is back on the control that opened it, in the page as redrawn                                                                                                                                                         | [ ]    |
| APP-PAGES-REGIONS-REGRESSION | A workshop's desk redraws only what a write changed, for its reader only, and its pages are reached in place, each as soon as it can show                                                                                                                              | ✅     |

### Related criteria held elsewhere

- **The content-only answer of a page whose record read fails is a 503**: `APP-PAGES-SYSTEM-RECORD-SSR-031`.
- **`reload: true` refreshes the main region in place**: the write-refresh actions story (DEC-1667 point 10: it asks for fresh data everywhere).
- **The in-app navigation partial carries the sidebar entries and the current mark**: `specs/pages/navigation/spa-navigation.spec.ts` (the shell regions are regions).

### Unit contracts (E2E cannot reach them)

- **The region id**: a digest of the page's path pattern, the component's place and its config, 16 base64url characters; a unit test holds it equal across two compilations of the same config and different when the component's config changes.
- **Regions do not nest**: a unit test over the compiler holds that a bound element inside a region belongs to it, and that an unbound container around a bound component is not a region.
- **A page that draws no region sends no regions request** after a write, and the page's own echo on its connection sends none (DEC-1673 amendment 1, point 18); a page holding nothing a write can redraw does not load the navigation code for one (amendment 3, point 34): unit tests of the browser's write entry point.
- **Focus**: a region whose text field holds the focus is swapped once the focus leaves it; a focused button or link does not defer, and the focus goes back to the same element of the new region. Held by the browser swap's unit tests, shared with the main region's refresh.
- **What is open over the page holds only the part it was opened from**: one opened from the sidebar or from another region holds nothing else, and a sheet opened from inside a dialog holds the part the dialog was opened from. The part hears it close although nothing inside the part changes then. Unit tests of the browser swap, shared with the main region's refresh (amendment 4).
- **An id the server does not know** (the config changed) is listed in `X-Sovrium-Regions-Missing`, and the browser falls back to the main region's refresh; unknown table names are ignored. Held by unit tests, since changing the config needs a watched server.
- **Limits**: more than 20 tables or ids answers `400`; the browser falls back to the main region's refresh.
- **No reload after a write**: a write whose navigation code cannot be loaded leaves the page as it is, and the code is asked for again at the next intent, request or write; a navigation that cannot load it loads the destination as a document, at most once per tab. Held by the unit tests of the click interceptor and of the write entry point (DEC-1673 amendment 3, point 34).
- **A request naming no table its reader may read runs no source of the page**, and every answer to a regions request, whatever its status, is `private, no-store`: unit tests of the answer (amendment 3, points 31 and 32).
- **Text a record holds is never taken for a region, the page's banner or footer, or its main region**: unit tests of the matcher (amendment 3, point 33).

### How it is built (DEC-1673 amendments 2 and 3)

- **A regions answer holds regions only.** It carries no data block: an island inside a redrawn region reads its own answer when it mounts.
- **The regions request sends no generation floor.** A write is counted before it is answered, so a read that follows its answer is never served an older kept answer; criterion 008 holds this.
- **A region the page does not draw for its reader is reported like an unknown id** (`X-Sovrium-Regions-Missing`), and the page refreshes its main region in place.
- **Text bound to the page's own record** is refreshed with the main region; it is not a region.
- **A page drawing its own banner or footer is always sent whole**, and is read again when the reader comes back to it.
- **Without its navigation code**, a page that cannot load it after a write stays as it is, the write saved, and shows it at the next navigation; it never loads its address again for a write.

### Planned

- **A question or a dialog an element draws for itself** (`APP-PAGES-REGIONS-019`). Only a dialog, an alert dialog, a sheet or a drawer placed on the page as a component of its own holds the part around it. A data table asking to confirm a row's action, or a dialog another element opens to create something, says nothing to the page, so a refresh of the whole main region closes it.
- **The focus after a refresh that waited** (`APP-PAGES-REGIONS-020`). It goes back to the control that opened the dialog; `APP-PAGES-DIALOG-011` holds it when no refresh was waiting.
- **Another person's change redraws a server-drawn list**: `APP-PAGES-ROW-EVENTS-009` ([row events](./row-events.md)).
- **A server-drawn list read from an endpoint is redrawn after a write that names no table**: `APP-PAGES-WRITE-REFRESH-ACTIONS-009` ([actions and reload](./write-refresh/actions-and-reload.md)).

### Not in this story

- **Streaming the page itself**: [streaming render](./streaming-render.md).
- **Remote changes** redrawing regions: not covered here; it goes through the same request.

### Implementation References

- **Decision**: DEC-1673; ADR-067 D8, ADR-068 D5; pattern `docs/architecture/patterns/write-refresh-contract.md`
- **Homes**: the region map in `src/domain/models/app/pages/data-plan/region-read-sets-service.ts`; region drawing in `src/presentation/render/page/region-render.ts`; the regions answer in `src/presentation/api/runtime/region-partial.ts`
- **Also**: `src/presentation/api/runtime/content-partial.ts`, `src/presentation/api/pages/page-partial.ts` (which pages answer a partial), `src/presentation/api/pages/page-render-pipeline.ts`, `src/presentation/api/pages/page-parts-answer.ts` (the partial in parts), `src/presentation/islands/navigation/spa-nav-refresh.ts` (the deferral rule, per region), `src/presentation/islands/runtime/apply-write-refresh.ts`, `src/presentation/api/admin/mounted-app-routes.ts`, `src/presentation/islands/runtime/channel-region-refresh.ts`
- **E2E Spec**: `specs/pages/data-loading/regions-mode.spec.ts`
- **Inspiration**: Turbo Streams and Phoenix LiveView (the server redraws only what changed), Rails' fragment caching keys, HTMX's out-of-band swaps by id.

---

## Coverage Summary

| User Story                         | Title                                                                                                                     | Spec Count            | Status  |
| ---------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | --------------------- | ------- |
| US-PAGES-DATA-LOADING-REGIONS-MODE | In-app navigation shows the destination as soon as it can, and a write redraws only the regions that read what it changed | 20                    | Partial |
| **Total**                          |                                                                                                                           | **20 + 1 regression** |         |
