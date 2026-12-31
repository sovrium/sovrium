# Page Data Plan

> **Feature Area**: Pages - Data Loading
> **Schema**: none: the plan is compiled from the page's existing bindings (`src/domain/models/app/pages/`); no key is added
> **E2E Specs**: `specs/pages/data-loading/page-data-plan.spec.ts`
> **Decision**: DEC-1670; DEC-1775 (point 3, a closed panel is not read; point 7, the door; amendment A1, a closed panel never changes who is refused); DEC-1778 F (the app's own system read costs no more than the reader's own GET); DEC-1780 A7 (a read that finishes after its page was sent: criteria 010 to 016 and 020); ADR-067 D2, D3, D6 and D8; ADR-073 D2

## US-PAGES-DATA-LOADING-PAGE-DATA-PLAN: A page reads its data once, as its reader, and its widgets start from it

> **Status**: `[~]` Partial: every criterion but 025 is implemented. The criteria that count statements (001, 016, 022, 023) state the cost of a page read after a write and of the same page asked again, since the server keeps answers between writes (DEC-1671). Criteria 010 to 016 and 020 state what holds whatever the load (DEC-1780 A7): the rows shown, one document load, at most one data request after load, each answer equal to the reader's GET whichever door brought it, and the read's statement run once. 014 reads the app's own endpoint of a table: a system read such as the console's overview is never handed over, so its island reads again when it is late.

**As a** developer whose pages show several tables, figures and charts,
**I want to** have the engine plan every read a page makes, run them once for the person reading it, and hand each widget its answer inside the page,
**so that** a page arrives with its data, a widget never asks again for what the server already read, and every reader still sees exactly what she may see.

### How It Works

Nothing changes in the config. At boot, the engine compiles each page's bindings into a plan: every read the page makes, which reads depend on the route or the reader, and which reads ask the same rows. On each request it runs the plan once, as the reader, through the same checks as the records API.

**Reads of the same rows are made once.** Two elements over the same table with the same filter, sort and window cost one read, even when they show different fields: that read asks the fields of both. A figure counting a table's rows beside a grid of the same rows costs no statement of its own: the grid's count of its rows is the figure. Elements with different filters keep their own reads, side by side: a page never reads rows none of its elements shows. A list nested in each row of another list is one read for all its rows.

**The page carries its widgets' answers.** At the end of the page's main region, one data block holds, for every widget that would read at mount, the answer of the read it would send:

```html
<script
  type="application/json"
  id="sovrium-page-data"
>
  {
    "answers": {
      "/api/tables/deals/aggregate?aggregate=value:sum": {
        "status": 200,
        "body": { "aggregations": { "sum": "1375000" } }
      }
    }
  }
</script>
```

Each entry is exactly what that reader's `GET` of the key answers at that moment: a field she may not read is absent, a row her rule hides is not there, a table she may not read answers its 404. The block is data the browser never runs, and no value inside it can end it. A widget starts from its entry and sends nothing at mount; it reads again when the reader filters, sorts or pages, or when a write concerns it.

**Embedded once.** A widget whose answer is in the block carries no other copy of it in the page.

**Big pages.** The block holds at most 64 KiB. An answer that does not fit is left out, and the widgets whose answers were left out read them together, in one batched request, after the page arrives; they show the same data.

**In-app navigation.** The block travels with the main region, so following a link inside the app brings the destination's answers with it: its widgets draw with no request of their own.

**Each row is carried once as data.** A list, a grid or a board is drawn in the page, so it can be found and printed before any code runs, and its first page is carried once in the block, each row with its id and only the fields the widget shows, plus the time it last changed when the widget can save it (a save sends that time back, so a row changed meanwhile is not overwritten); the widget asks the same when it reads again.

**A figure is read once.** The server draws each figure from the block's answer: one aggregate, drawn in the page and carried in the block. When its read was not made, the figure shows its loading state and reads after load.

**Reads are counted.** A page's planned reads are reserved against its reader's read budget before any of them is made, as many as the page can plan (a number the engine knows from the config at boot), and those it does not make for her are handed back once the page is drawn, so a page is drawn once per request and costs her one read for each read it makes: once her budget cannot hold the page's reads, the page still arrives, makes none of them, draws its figures and widgets in their loading state, and its widgets read after load, where the budget answers them. A page plans at most 50 reads; the rest are read after load. A request for a page that reads data, signed in or not, counts once against its address's request ceiling; past it, the page is refused with 429 and a wait, before anything is read.

**A filled-in value is one value.** A value a route or a record fills into an endpoint is one path segment or one query value: a path value containing `/`, `\`, `?` or `#` is refused, so the element shows no data (a page's own record answers 404), and a config that places a value where it would choose the route is refused when it is checked.

**A refusal is an answer.** When a widget's read is refused, the block carries the same refusal her own request would get: the widget shows that state and asks nothing.

**A shareable table is read by the browser.** A page plans no read of a table that declares `permissions.share` and carries none of its records, for any reader: a widget bound to it shows its loading state and reads after load, with the page's other missing answers in one batch. The table's declaration decides, never the reader, so a page says nothing of who holds a share (DEC-1670 points 45 to 48). That covers every read of such a table, its figures included; criterion 025 narrows it to the table's records, the only reads a share opens, so a figure or a chart over a shareable table arrives with its data (DEC-1670 points 47 and 51).

**A read that finishes after the page was sent.** A read that only feeds a widget (a board, a grid, a chart, a sparkline) is waited for a short while past the page's draw, never more than a second from its start. On a busy server it may finish later: the page arrives without that answer and the widget asks after load. It is then handed the page's own answer, read once: the page is not loaded again, at most one data request follows it, and the rows are the same. A drawn figure's read is waited for.

**Failures.** A page whose own record cannot be read answers 503, one whose record is missing or refused 404. A section whose own read fails shows its error and Retry while the page answers 200. A failed read, or one not answered within the plan's five seconds, is never put in the block: its widget shows its loading state, reads after load, and shows its own error if that fails too. A slow read never holds back the answers that were ready; it still runs to its end, and an automation bound as a source that was too slow finishes its run, then runs again when its widget reads after load.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                                                                                                                                                                     | Status |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-DATA-PLAN-001        | A page showing the same rows of one table in two lists, each with its own fields, costs the database what the page with one of the two lists costs, read after a write or asked again, and each list shows its rows and fields                                                                                                                                | ✅     |
| APP-PAGES-DATA-PLAN-002        | A page whose two grids read one table with different filters carries both answers in its data block, each equal to the GET its grid would send, and each grid shows only its own rows                                                                                                                                                                         | ✅     |
| APP-PAGES-DATA-PLAN-003        | A field only admins may read is absent from a member's data block and from anything else in her page, and present in an admin's block for the same page                                                                                                                                                                                                       | ✅     |
| APP-PAGES-DATA-PLAN-004        | A row a member's read rule hides is absent from her data block and from anything else in her page, while her own rows are in it                                                                                                                                                                                                                               | ✅     |
| APP-PAGES-DATA-PLAN-005        | Each answer is carried once: a row's value appears in the data block and in no island's props                                                                                                                                                                                                                                                                 | ✅     |
| APP-PAGES-DATA-PLAN-006        | A page whose grid answer is larger than the data block allows still shows every row: the grid reads it after load in one batched request, while the figure beside it starts from the block                                                                                                                                                                    | ✅     |
| APP-PAGES-DATA-PLAN-007        | A record whose text closes a script tag cannot end the data block: the page's grid shows that text as text, and no script from it runs                                                                                                                                                                                                                        | ✅     |
| APP-PAGES-DATA-PLAN-008        | Following an in-app link to a page of figures, a chart and a grid draws all of them, none reading what the page carried: the chart, which the server does not draw, joins its read in one batch when the server had not finished it in time                                                                                                                   | ✅     |
| APP-PAGES-DATA-PLAN-009        | A page's planned reads spend its reader's read budget: once it is spent, the page still answers 200, its data block holds no answer, and her next read is refused for the budget                                                                                                                                                                              | ✅     |
| APP-PAGES-DATA-PLAN-010        | A grid and a chart bound to a view each start from one answer of the view, equal to the reader's GET of it, whether the page carried it or it was read after load; the page is loaded once, sends at most one data request after load, and reads the view once                                                                                                | ✅     |
| APP-PAGES-DATA-PLAN-011        | A KPI with a sparkline draws its figure and its sparkline from one answer each, equal to the reader's GET of it, whether the page carried it or it was read after load; the page is loaded once, sends at most one data request after load, and reads each once                                                                                               | ✅     |
| APP-PAGES-DATA-PLAN-012        | A board shows each card in its column from one answer equal to the reader's GET of it, whether the page carried it or it was read after load; the page is loaded once, sends at most one data request after load, and reads its table once                                                                                                                    | ✅     |
| APP-PAGES-DATA-PLAN-013        | A list bound to a view shows its first page from one answer that asks only the fields it shows, keyed by the view's GET naming those fields and equal to it, whether the page carried it or it was read after load, with no copy in any island's props; the page is loaded once, sends at most one data request after load, and reads the view once           | ✅     |
| APP-PAGES-DATA-PLAN-014        | Two KPIs bound to the app's own endpoint of a table show its figures from one answer equal to the reader's GET of that endpoint, whether the page carried it or it was read after load; the page is loaded once, sends at most one data request after load, and reads the table once                                                                          | ✅     |
| APP-PAGES-DATA-PLAN-015        | A grid and a board ask only the fields they draw: each answer, whether the page carried it or it was read after load, is keyed by its GET naming those fields and equal to it, and each page is loaded once, reads its table once and sends at most one data request after load                                                                               | ✅     |
| APP-PAGES-DATA-PLAN-016        | Each figure a page draws costs the database one statement when it is read and none when the page is asked again with nothing written, and the page shows each figure from one aggregate equal to the reader's GET of it, whether the page carried it or it was read after load                                                                                | ✅     |
| APP-PAGES-DATA-PLAN-017        | A visitor's requests of a public page that reads data each count once against her address's request ceiling, and past it the page is refused with 429 and a wait                                                                                                                                                                                              | ✅     |
| APP-PAGES-DATA-PLAN-018        | A route value that would add a query to the record read its page's endpoint names is refused: the page answers as for a missing record, while a plain value shows its record                                                                                                                                                                                  | ✅     |
| APP-PAGES-DATA-PLAN-019        | A config whose endpoint places a filled-in value where it would choose the route is refused when it is checked, naming the placeholder                                                                                                                                                                                                                        | ✅     |
| APP-PAGES-DATA-PLAN-020        | A widget's rows carry each record's id and the fields it draws, and the time a record last changed only when the widget can save it, whether the page carried them or they were read after load                                                                                                                                                               | ✅     |
| APP-PAGES-DATA-PLAN-021        | Once a reader's read budget is spent, her page makes none of its planned reads: its figure is drawn as its loading skeleton and its grids draw no row                                                                                                                                                                                                         | ✅     |
| APP-PAGES-DATA-PLAN-022        | A figure counting a table's rows beside a grid of the same rows costs the database nothing more than the grid alone, read after a write or asked again, the figure drawn and each answer equal to its GET                                                                                                                                                     | ✅     |
| APP-PAGES-DATA-PLAN-023        | A reader's first request of a page draws it once: it costs the database what any request of hers that reads the page's answers costs, her next request costs less, and it arrives with its data                                                                                                                                                               | ✅     |
| APP-PAGES-DATA-PLAN-024        | A page showing a table whose records can be shared carries none of that table's records, for any reader: its grid reads them after load in one batched request, which asks nothing the page carried; the grid beside it, whose view switcher the server does not draw, starts from the block or joins that same batch when the server had not read it in time | ✅     |
| APP-PAGES-DATA-PLAN-025        | A figure counting a table whose records can be shared starts from the data block like any figure, while the grid of that table beside it still reads its records after load                                                                                                                                                                                   | ⏳     |
| APP-PAGES-DATA-PLAN-026        | A page whose tab set is an address, asked for on one tab, is answered whole while the table only a closed panel reads is held, and reads it only when that tab is the one asked for                                                                                                                                                                           | ✅     |
| APP-PAGES-DATA-PLAN-027        | On an instance that works on one request at a time, a page is answered with every planned read in its data block, none refused busy behind the page itself                                                                                                                                                                                                    | ✅     |
| APP-PAGES-DATA-PLAN-028        | A page whose tab set is an address refuses a visitor with no session with the same status whichever tab the address names, when only one panel names the signed-in reader, and answers 404 on every tab when the table its address names for a panel's options is not declared                                                                                | ✅     |
| APP-PAGES-DATA-PLAN-029        | A page reading a deal through the app’s own record endpoint costs the database, asked again, no more than a page reading nothing plus the reader’s own GET of that deal asked again                                                                                                                                                                           | ✅     |
| APP-PAGES-DATA-PLAN-REGRESSION | A studio's pipeline page arrives with its data, read once, for each reader exactly what she may see                                                                                                                                                                                                                                                           | ✅     |

### Related criteria held elsewhere

- **A dashboard sends no data request after it arrives**: [Data KPI, read budget](../data-components/data-kpi.md), `APP-PAGES-KPI-050`.
- **A list nested in each row of another list costs the same number of statements however many rows it fills**: `APP-PAGES-LIST-BIND-026`.
- **A section whose own read fails shows its error while the page answers 200**: `APP-PAGES-SYSTEM-RECORD-SSR-032`.
- **A view-bound list shows its total**: `specs/pages/data-components/data-binding/view-or-table-binding.spec.ts`.

### Budgets held by the performance check

- **A page whose answers were all in time sends nothing after load**: `perf:check --counts`, shape `crm-readmodel`, scenarios `dashboard-load` (figures and a chart) and `pipeline-load` (figures and a grid), `api-requests-after-load` and `planned-keys-refetched` at 0 on both engines.

### Unit contracts (E2E cannot reach them)

- **Data Plan Coverage**: every data-bearing component type and every binding kind has a case in the plan compiler (an exhaustive switch and a unit test over the component catalogue).
- **The key builder**: an island's query key and its payload key are built by one function; a unit test holds every island's key equal to the key the plan writes.
- **Merging**: two reads differing only in fields merge; two reads differing in filter, sort, window or view never do.
- **The block's encoding**: every `<` is written `<`, and the block decodes back to the same answers.
- **The admission and its cap** (DEC-1670 point 17): the runner admits its distinct planned reads once, before any read runs; a refused admission runs no read and yields an empty block; a page planning more than 50 reads admits and runs the first 50 in page order.
- **The read bound** (DEC-1670 point 38): a pure function compiles each page's bound from its config at boot (each plan-capable element with its side reads, an element repeated per row counted once, capped at 50); over the component catalogue it is never fewer than the keys any render of the page names, and the reader and the route never change it.
- **Drawn once, refunded** (DEC-1670 point 38): the page is drawn exactly once per request, whatever the admission's outcome; after the draw the units no read used are released, a released unit is only ever one this request recorded, and a bound of 12 with 5 reads made leaves 5 of that request in the reader's window.
- **A refusal is an answer** (DEC-1670 point 18): the runner carries a `4xx` other than `429` with its GET's status and body, and an island whose entry is such a refusal starts from it and sends nothing at mount; a `5xx`, a `429` and a timeout are left out. No E2E criterion: the renderer already leaves out an element whose source its reader may not read, so a drawn island meets a refused planned read only when the grant changes between the two, which a spec cannot time.
- **Independence and the deadline** (DEC-1670 points 20 and 25): with the first read held, the other reads are answered and carried; a read still running at the plan's deadline is left out and its late answer discarded (its statement is not cancelled).
- **The fields a widget draws** (DEC-1670 point 23): a list's, a grid's and a board's planned key names exactly the fields its item template, children, columns, summary, card and grouping name, and the island's later reads name the same.
- **The fields a reader's views show** (DEC-1670 point 32): an element names only fields shown by the views its reader may open; a field of a view she may not open is named nowhere in her page. Held end to end by `APP-PAGES-DATATABLE-VIEWBIND-001`.
- **A static build is not an address** (DEC-1670 point 34): a page the build dispatches, carrying its in-process mark, is neither counted at the per-address ceiling nor spends a read budget; a request with no address and no mark is still counted.
- **Render reads are bounded** (DEC-1670 point 36): every render read of records by a gallery, calendar, timeline, map or tree names a window; a list without a limit is not bounded.
- **Filled values** (DEC-1670 point 27): in a path segment a value is encoded, and refused when it holds `/`, `\`, `?`, `#` or is a dot segment; in a query value it is encoded whatever it holds.

### Not in this story

- **Kept answers.** Answers kept between requests are [the read-set cache](./read-set-cache.md).
- **Streaming** the page section by section: [streaming render](./streaming-render.md), which also gives a streamed page one data block per part (DEC-1672 point 7). A partial that runs only the destination's plan: [regions mode](./regions-mode.md).
- **What the plan leaves out** (DEC-1670 point 19): grouped and feed grids, elements bound to a control, galleries, trees, spreadsheets, comments, graphs and matrices over tables. Calendars, timelines, maps and the message scroller read at mount by decision; a control's options are read when it opens.

### Implementation References

- **Decision**: DEC-1670; ADR-067 D2, D3, D6 and D8; pattern `docs/architecture/patterns/page-data-plan.md`
- **Homes**: the compiler in `domain/models/app/pages/data-plan/`; the runner in `application/use-cases/pages/`; the block in `presentation/render/page/page-data-payload.tsx`; the seeding in `presentation/islands/runtime/seed-page-data.ts`
- **Readers of the plan**: `src/presentation/render/resolve/data-source-resolver.ts`, `data-source-rows.ts`, `nested-list-batch.ts`, `page-system-record-binding.ts`; the render reads through `src/presentation/api/runtime/page-endpoint-readers.ts`, the in-process caller dispatch
- **E2E Spec**: `specs/pages/data-loading/page-data-plan.spec.ts`
- **Inspiration**: Next.js's `__NEXT_DATA__` and Remix's loader data (one serialised answer per page that the client starts from), React Query's hydration (seeding a query cache by key), DataLoader (identical questions asked once).

---

## Coverage Summary

| User Story                           | Title                                                                    | Spec Count            | Status  |
| ------------------------------------ | ------------------------------------------------------------------------ | --------------------- | ------- |
| US-PAGES-DATA-LOADING-PAGE-DATA-PLAN | A page reads its data once, as its reader, and its widgets start from it | 29                    | Partial |
| **Total**                            |                                                                          | **29 + 1 regression** |         |
