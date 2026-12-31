# Streaming Render

> **Feature Area**: Pages - Data Loading
> **Schema**: none: the engine decides what is sent first; no key is added, in the schema or the environment
> **E2E Specs**: `specs/pages/data-loading/streaming-render.spec.ts`
> **Decision**: DEC-1672 and its amendment 1; DEC-1857 (what 002 and 004 claim when a read misses its allowance); DEC-1775 point 2 (six reads at once) and its amendment A1 (one width for the whole page); ADR-067 D4 and D5; ADR-073 D7

## US-PAGES-DATA-LOADING-STREAMING-RENDER: A signed-in page arrives frame first, then each section as soon as its data is read

> **Status**: `[~]` Partial: 014, 015 and 016 are planned (DEC-1672 amendment 1); every other criterion is implemented. A page starts six reads at once, and the six count every read of the page, the lists nested in one component included (DEC-1775 and its amendment A1).

**As a** developer whose pages mix fast tables with a slow source (an automation, an outside service),
**I want to** have the engine send the page's frame and every ready section at once, and each slow section as soon as its data is read,
**so that** a reader sees the page and can use it right away, without anything moving under her hand and without me changing the config.

### How It Works

Nothing changes in the config. When a signed-in reader opens a page, the engine starts every read of the page together. It decides the status first: the page's visibility, the sign-in, any redirect, the page's own record, every header and the title. Then it sends the frame (the banner, the sidebar, the navigation) and every section whose data is ready, in the page's order, and sends each remaining section as soon as it and every section above it are ready. A page whose data is all read within 50 ms arrives in one piece.

**Which sections arrive late.** A section is sent after the first part when it is a top-level component of the page's main region whose rows the server draws from a system source (an automation, a read model, an endpoint). A section bound to the app's own tables is read before the page starts: that read is the engine's own and short. So is anything that can decide the page's status: a record bound by a component, whose absence is the page's 404. An article, a collection page and a page declaring its own main region are sent whole. A figure, a chart or a grid reading a slow source holds the first part, for up to five seconds (criterion 014).

**In the page's order, always.** Sections never arrive out of order and nothing is placed by a script: each part is ordinary HTML the browser draws where it lands. So a late section never moves what is above it, never takes the reader's focus or scroll, and a reader without JavaScript still gets every section.

**While a section is on its way**, one line after the last part received says « Loading the rest of this page… ». It is not announced, and it disappears as soon as the next part arrives.

**Islands start when their part arrives**, from the data that part carries, and never read what a part carried. A figure's read that only feeds its island gets a brief allowance past the draw (at least 50 ms, never past 1 s from its start); a read still running then is left out of that part, and the island joins it once, through one batched read, instead of reading it again. Criterion 015 is for other people's changes reaching the part already on screen while a later one is on its way.

**Failures.** A page whose own record cannot be read still answers 503, one whose record is missing 404, decided before anything is sent and without reading any section. A section whose read fails after the page has started arriving shows its own error with Retry; the page has already answered 200 and the rest of it is unchanged.

**`HEAD`** answers the status and headers its `GET` answers, with no body, and calls no late section's source. A page whose 404 comes from a record bound by a component answers it 404 too (criterion 013).

**Visitors get the whole page.** A visitor's page is sent in one piece, so the page cache keeps it and its entity tag revalidates it. Static sites built with `sovrium build` are whole too.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                              | Status |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-STREAMING-001        | While one section's read is still running, a signed-in reader already sees the page's frame, its heading and the sections above that section                                                                           | ✅     |
| APP-PAGES-STREAMING-002        | An island drawn above a section whose read is still running is mounted before that section arrives, and reads nothing the page carried, at most once joining a read the first part left out                            | ✅     |
| APP-PAGES-STREAMING-003        | A section that arrives late is drawn in its place, below the sections above it and above the footer, and neither moves the reader's scroll nor takes her focus                                                         | ✅     |
| APP-PAGES-STREAMING-004        | An island inside a section that arrives late mounts when its section arrives, from the data that section carries, and the visit reads nothing the page carried                                                         | ✅     |
| APP-PAGES-STREAMING-005        | A section whose read fails after the page has started arriving shows its own error with Retry while the page answers 200 and keeps everything else                                                                     | ✅     |
| APP-PAGES-STREAMING-006        | A page whose own record read fails answers 503 and a page whose record is missing answers 404, without calling any of their sections' sources                                                                          | ✅     |
| APP-PAGES-STREAMING-007        | A page streamed in parts holds as many executable inline scripts as the same page sent whole: streaming adds none                                                                                                      | ✅     |
| APP-PAGES-STREAMING-008        | A visitor's page is sent whole: its slow section is in the first answer, and the page's entity tag revalidates it with 304                                                                                             | ✅     |
| APP-PAGES-STREAMING-009        | A signed-in reader without JavaScript gets every section of a page whose section arrives late                                                                                                                          | ✅     |
| APP-PAGES-STREAMING-010        | The first part of a signed-in reader's page already names its reader and session mark, and the page is never shareable                                                                                                 | ✅     |
| APP-PAGES-STREAMING-011        | A HEAD request answers the page's status and headers without reading any of its sections                                                                                                                               | ✅     |
| APP-PAGES-STREAMING-012        | While a section is on its way, a line says the rest of the page is loading, without announcing it, and it is gone once the page is complete                                                                            | ✅     |
| APP-PAGES-STREAMING-013        | A page whose record is bound by one of its components answers a HEAD request with the status its GET answers, 404 for a missing record, without calling any late section's source                                      | ✅     |
| APP-PAGES-STREAMING-014        | A figure reading a slow source does not hold the page: the frame and the other sections arrive first, the figure fills in when its read answers, and the source is read once                                           | ⏳     |
| APP-PAGES-STREAMING-015        | While a late section is still on its way, another person's change already shows in the part of the page that has arrived                                                                                               | ⏳     |
| APP-PAGES-STREAMING-016        | A reader with four draws of a page already waiting on its slow source gets every further draw answered at once, 200 with that section saying it could not load, and the source is read four times, not once per draw   | ⏳     |
| APP-PAGES-STREAMING-017        | A page of eight sections, each read from a slow source, starts six of their reads at once and the next one only when one is answered, and still draws every section in its place                                       | ✅     |
| APP-PAGES-STREAMING-018        | A page with a planned read, a section holding four lists and seven more sections, each list read from a slow source, never has more than six of those reads in flight at once, and still draws every list in its place | ✅     |
| APP-PAGES-STREAMING-REGRESSION | A sales review page arrives frame first and section by section, for its reader only, with every section in its place                                                                                                   | ✅     |

### Related criteria held elsewhere

- **A page whose own record read fails answers 503 with Retry; a missing or refused record 404 alike; a section's failed read its own error**: `APP-PAGES-SYSTEM-RECORD-SSR-028` to `-032`.
- **A static site holds every page whole, with its data block**: `specs/cli/commands/build.spec.ts` and `APP-PAGES-DATA-PLAN` (DEC-1670 point 11).
- **`Server-Timing` on a signed-in page answer**: `OBS-SERVER-TIMING-001` (on a streamed answer its phases time what happened before the first byte).
- **gzip for HTML answers**: `ADMIN-ECO-PAGE-WEIGHT-010` (a streamed answer is compressed whatever its size, each part flushed).

### Unit contracts (E2E cannot reach them)

- **The head phase owns the headers**: a unit test holds that no section renderer can set the status, a header, a cookie or the title.
- **A reader who leaves**: closing the connection ends the run: nothing more is sent and the planned reads still running are interrupted; a late section already started finishes and its document is discarded, as an automation run started as a section's source always does.
- **A failed section's log line** names the request id and the section (its position, then its region id once regions carry one), so an operator can match it to a reader's report.
- **A section past its deadline** (its read gives up at 8 s; one not drawn at 9 s is sent as its own failure) draws its error; held by a unit test of the runner with a test clock, not by a wall-clock E2E.
- **A defect while drawing a part** draws that section's error and closes the document; never half a tag.
- **Compression flushes each part**: a unit test of the encoder wrapper holds that each part's bytes leave before the next part is written.

### Not in this story

- **The content-only partial and regions mode**: [regions mode](./regions-mode.md).
- **Out-of-order sections**: refused (DEC-1672 point 5).
- **Table-bound sections sent apart**: kept before the first byte (DEC-1672 amendment 1, point 19).

### Implementation References

- **Decision**: DEC-1672; ADR-067 D4 and D5; pattern `docs/architecture/patterns/page-data-plan.md`
- **Homes**: the runner `src/application/use-cases/pages/draw-page-parts-with-plan.ts`; the answer `src/presentation/api/pages/page-parts-answer.ts` and the cut `src/presentation/api/pages/page-parts.ts`; the late sections `src/presentation/render/page/page-sections.ts`; the islands' start `src/presentation/islands/runtime/arriving-parts.ts`
- **Also**: `src/presentation/api/pages/page-render-pipeline.ts` (the answer leaves in parts for a signed-in reader, whole for a visitor), `src/presentation/api/pages/page-answer.ts`
- **E2E Spec**: `specs/pages/data-loading/streaming-render.spec.ts`
- **Inspiration**: HTTP chunked transfer with an early flush of the document's head (the "flush early" practice), Rails' and PHP's output streaming, React's `renderToReadableStream` (whose out-of-order boundaries this story does not take, for the reasons of DEC-1672 point 5).

---

## Coverage Summary

| User Story                             | Title                                                                               | Spec Count            | Status  |
| -------------------------------------- | ----------------------------------------------------------------------------------- | --------------------- | ------- |
| US-PAGES-DATA-LOADING-STREAMING-RENDER | A signed-in page arrives frame first, then each section as soon as its data is read | 18                    | Partial |
| **Total**                              |                                                                                     | **18 + 1 regression** |         |
