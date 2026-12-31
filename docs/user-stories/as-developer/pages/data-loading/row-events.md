# Row Events

> **Feature Area**: Pages - Data Loading
> **Schema**: none: every signed-in page over table data follows other people's changes; no key is added (`refreshMode` is refused, see [removed keys](./removed-keys.md))
> **API Routes**: the page's app connection (`/api/realtime/connection`), carrying row events; regions requests (`X-Sovrium-Partial: regions`) and batched reads (`POST /api/reads`) for what cannot be patched
> **E2E Specs**: `specs/pages/data-loading/row-events.spec.ts`
> **Decision**: DEC-1675; DEC-1761 (amendment A3, points 5 and 6); DEC-1775 (points 5 and 6: one read after a reconnect, a spread reconnect, merged automation bursts; amendment A1: a page of lists alone, and a page that stops reconnecting); ADR-068

## US-PAGES-DATA-LOADING-ROW-EVENTS: Another person's change reaches every signed-in reader's open page, patched where it is safe and read again where it is not

> **Status**: `[~]` Partial: criteria 009, 020, 027 and 028 are planned; every other one is implemented. 014 holds because the replay point is taken when the page starts being drawn, before its first read. 035 applies to a record's own page the rule the lists follow in [derived figures](./write-refresh/derived-figures.md).

**As a** developer whose app is used by several people at once,
**I want to** have every open page of a signed-in reader show what her colleagues change, without a key, a reload, or a read for each change,
**so that** a team working on the same tables always sees the same rows, and the server is not asked again for what the change already said.

### How It Works

Nothing changes in the config. A signed-in reader's page holds one connection. The server sends on it the changes to every table the page reads, each judged for that reader: a row she may not read never reaches her, a field she may not read is never in it, and a row that leaves her view arrives as a bare removal, exactly like a delete.

**Rows** (a grid, a list, a board, a gallery, a calendar, a timeline): an edit to a row on screen is patched in place (a relationship it changed named by its display field, never by its key), a delete removes it, and neither reads anything. A new row is placed where it belongs when the browser can place it (no filter, search or view, and a sort on plain fields): inside what is loaded it appears, past it only the total moves until the reader turns the page. Anywhere else the element reads its rows again, once for a burst. A write of more than 100 rows is always one read.

**Figures** (a KPI, a chart, a badge, an element over a system source): read again once for a burst of changes, in one batched read.

**What the server draws**: refreshed through one regions request, at most every 2 seconds per page, never while the reader is typing or pointing.

**A record's own page** reads its record's table, and also the tables behind a lookup, a rollup or a count it holds: a payment added to an invoice changes what the invoice's page says is left to pay, though nobody wrote to the invoice.

**Opening, moving, comments.** A change written while the page is being drawn or is on its way is not lost: on its first opening the connection is sent what changed since the page started being drawn, applied as each element mounts. When the reader moves to another page in place, the same connection follows that page and stops sending anything of the one she left. Every comment thread on the page follows its record over that connection and reads only itself again, and nothing more about a record's comments reaches a reader who may no longer read it. A sidebar badge counting a table's records counts that table among those the page follows.

**A row changed by someone else** is marked `data-remote-change="true"` for a moment. Nothing is announced to a screen reader, except when it touches what the reader is editing: her input is kept, the other fields take the new values, and a notice says « Someone else changed this record. ». If she then saves a field the other person changed, the save is refused, she is told « Someone changed this record meanwhile. Your change was not saved. », and her value stays in the editor to save again or discard.

**Access withdrawn while the page is open.** A revocation made through the engine (a role, a ban, a sign-out, a session revoked) closes the reader's connection at once. One written directly in the database is seen on the first change sent after any signed-in request has reached the server, and in any case within 30 seconds, the bound every open connection already has.

A visitor who is not signed in has no live connection: her page reads its data when it loads.

### Acceptance Criteria

| Spec ID                         | Criterion                                                                                                                                                                                                                             | Status |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-PAGES-ROW-EVENTS-001        | Another person's edit shows in a grid and a list with no read of the table, the grid row marked briefly as changed by someone else                                                                                                    | ✅     |
| APP-PAGES-ROW-EVENTS-002        | Another person's new record appears in a list holding every record, and on a grid page that cannot hold it only the total moves until the reader turns the page                                                                       | ✅     |
| APP-PAGES-ROW-EVENTS-003        | Another person's delete removes the row from a grid and the card from a board, with no read of the rows                                                                                                                               | ✅     |
| APP-PAGES-ROW-EVENTS-004        | A row that leaves the reader's view by a row rule disappears from her list, and no frame she receives names what it became                                                                                                            | ✅     |
| APP-PAGES-ROW-EVENTS-005        | A record the reader may not see sends her no frame and no read, while one she may see, written at the same time, appears                                                                                                              | ✅     |
| APP-PAGES-ROW-EVENTS-006        | Five records created at once make a figure read again once, and the board places them without a read                                                                                                                                  | ✅     |
| APP-PAGES-ROW-EVENTS-007        | A write of more than one hundred records makes the list read itself again once, never row by row                                                                                                                                      | ✅     |
| APP-PAGES-ROW-EVENTS-008        | A record the reader is editing keeps her typing when another person changes it, takes the other fields, and tells her                                                                                                                 | ✅     |
| APP-PAGES-ROW-EVENTS-009        | A list the server draws shows another person's new records through regions requests, at most two for three writes made together                                                                                                       | ⏳     |
| APP-PAGES-ROW-EVENTS-010        | The reader's own edit in one tab shows in her other tab, and the tab that wrote reads nothing for its own echo                                                                                                                        | ✅     |
| APP-PAGES-ROW-EVENTS-011        | A comment thread follows its record with no key, over the page's one connection                                                                                                                                                       | ✅     |
| APP-PAGES-ROW-EVENTS-012        | A visitor's page opens no live connection and stays as it is when a signed-in person writes                                                                                                                                           | ✅     |
| APP-PAGES-ROW-EVENTS-013        | Another person's record written while the page is on its way to the reader shows once the page is open, with no reload                                                                                                                | ✅     |
| APP-PAGES-ROW-EVENTS-014        | Another person's record written while the server is still drawing the page shows once the page is open, with no reload                                                                                                                | ✅     |
| APP-PAGES-ROW-EVENTS-015        | After the reader moves to another page in place, that page follows other people's changes and the page she left no longer does                                                                                                        | ✅     |
| APP-PAGES-ROW-EVENTS-016        | Two comment threads on one page each follow their record, and a comment on one reads only that thread again                                                                                                                           | ✅     |
| APP-PAGES-ROW-EVENTS-017        | A reader who may no longer read a record receives nothing more about its comments                                                                                                                                                     | ✅     |
| APP-PAGES-ROW-EVENTS-018        | When the reader saves a field another person changed since she started, she is told and keeps her value to save again or discard                                                                                                      | ✅     |
| APP-PAGES-ROW-EVENTS-019        | A sidebar badge counting a table the page shows nothing else of follows another person's new record, with no reload                                                                                                                   | ✅     |
| APP-PAGES-ROW-EVENTS-020        | A page that loads the app's script carries neither the connection script nor the sidebar's current-entry script of its own, still marks the sidebar entry the reader moved to, and still shows another person's change with no reload | ⏳     |
| APP-PAGES-ROW-EVENTS-021        | A counted tab that declares no refresh setting follows another person's new record, with no reload                                                                                                                                    | ✅     |
| APP-PAGES-ROW-EVENTS-022        | A conversation frame bound to a table with no refresh setting shows another person's new record, with no reload                                                                                                                       | ✅     |
| APP-PAGES-ROW-EVENTS-023        | A conversation frame shows a record another person wrote while the page's scripts were still loading, with no reload                                                                                                                  | ✅     |
| APP-PAGES-ROW-EVENTS-024        | Another person's change of a relationship shows in a grid as the related record's display field, never its key, with no read                                                                                                          | ✅     |
| APP-PAGES-ROW-EVENTS-025        | A record's own page is not read again when another person changes other records of its table, even to the values they already hold; when its own record changes, it shows the new values after one read, with no reload               | ✅     |
| APP-PAGES-ROW-EVENTS-026        | On a board holding one page of its records, another person’s new record counts once in its column badge, even when a figure further down the page comes alive within the same burst                                                   | ✅     |
| APP-PAGES-ROW-EVENTS-027        | In a grid the reader grouped herself, each group header shows the database’s count after another person creates a record or changes the grouped field, with no reload                                                                 | ⏳     |
| APP-PAGES-ROW-EVENTS-028        | A grid holding one page of a table it does not filter shows a total one lower when another person deletes a record on no page it holds, with no read and no reload                                                                    | ⏳     |
| APP-PAGES-ROW-EVENTS-029        | After its connection drops and comes back, a page whose figure and board read the same table reads them again in one request, never once per element, with no reload                                                                  | ✅     |
| APP-PAGES-ROW-EVENTS-030        | After its connection drops, a page opens a new one no sooner than one second and no later than three, at a time it draws for itself, so pages dropped together do not come back together                                              | ✅     |
| APP-PAGES-ROW-EVENTS-031        | Thirty deliveries whose automation opens a job each reach a reader of the jobs in announcements at least a quarter second apart, at most one read of her page each, and her page shows every job without a reload                     | ✅     |
| APP-PAGES-ROW-EVENTS-032        | After its connection drops and comes back, a page of two lists reading two tables, with no figure and no grid, reads them again in one request, never once per list, with no reload                                                   | ✅     |
| APP-PAGES-ROW-EVENTS-033        | A page whose five attempts to reconnect failed makes no attempt of its own, and opens one new connection when the network comes back or its tab is shown again, then shows what changed meanwhile, without a reload                   | ✅     |
| APP-PAGES-ROW-EVENTS-034        | An automation changes a job and a person then edits the same job: another reader's open page ends showing both changes, the person's value standing, in at most one read of the page and with no reload                               | ✅     |
| APP-PAGES-ROW-EVENTS-035        | A record's own page shows the new total of its related records when another person adds one of them and changes nothing on the record itself, after at most one read of the page and with no reload                                   | ✅     |
| APP-PAGES-ROW-EVENTS-REGRESSION | A workshop's pages follow every change a colleague makes, patched where it is safe, without a key and without a reload                                                                                                                | ✅     |

### Related criteria held elsewhere

- **Per-subscriber judgement of a change** (row rules, field permissions, the bare withdrawal, the 100-row `resync`): the records API's realtime specs (`specs/records-api/real-time-subscriptions/`), which keep testing the subscribe endpoint API clients use.
- **A conflict on a sent write** (the server's state wins, with a toast): APP-REALTIME-043 to -045.

### Unit contracts (E2E cannot reach them)

- **Patchability** (DEC-1675 point 5): a unit test over the placement rule holds that a create is placed only for a read with no filter, search, shared filter or view, sorted on fields the event carries, and that a place past a partial window marks the total stale.
- **Coalescing**: derived reads at most once per 250 ms per page, regions at most once per 2 s per page and deferred while the reader interacts, both held with a fake clock.
- **Reconnect**: after a gap, every element reading a table is read once (rows and figures in one batched read, regions in one request); events are not replayed. Held with a fake transport.
- **Hidden tab**: patches apply, reads wait for visibility, then run once.
- **The withdrawal** carries the id alone and is applied as a delete.
- **One frame, counted once** (026): a frame the page hands again to each island that comes alive within 30 s moves a list's count once, whichever island takes it first; held by a per-frame guard and its unit tests, and end to end by 026, which holds the page's clock so the figure comes alive inside the frame's burst.
- **The highlight** lasts 1.5 s, and does not fade under `prefers-reduced-motion`.
- **The replay at first open** (DEC-1675, amendment 1, point 2): the changes since the page started being drawn, kept 30 s; older than that, each table is answered with one `resync`, read once as on a reconnect; a reconnect names no moment and replays nothing (`app-connection-rows.test.ts`). In the browser a replayed change is raised again each time an island becomes ready, for 30 s, so an element mounting after it arrived still takes it; applying it twice changes nothing.
- **The threads a page follows**: named by the browser as `table:record` pairs, each once, at most 32 per page (an engine constant), each admitted only as `GET /records/:id` would admit her (`app-connection-follow.test.ts`). The browser names the page and its threads, never a table to stream: the page's tables are read off the page by the server.
- **Her read of a followed record** (amendment 1, point 5(b); amendment 2, point 1): judged before each comment frame, one judgement shared by the frames about the same record within 250 ms, and dropped before that when the record changes (its update or deletion), when its table is changed in bulk (a `resync`), or when the identity stamp moves: the next frame, inside the window too, is judged afresh. A change to another record keeps it; a judgement that fails is a refusal (`app-connection-follow.test.ts`, « her read of a followed record, judged before each frame » and « a published table change, as it drops a kept judgement »).
- **The standing check** (amendment 1, point 6; amendment 2, points 1 and 2): at most one read of the account's standing per connection per burst of frames (250 ms); while the identity stamp has not moved, none at all, for at most 30 seconds (1,000 changes over five seconds cost one read); the first frame after the stamp moves is judged afresh, inside a burst too, and a revocation closes the connection there; a move no request has read yet is seen once the kept judgement is 30 seconds old; with no stamp to compare (an app setting `auth.sessions` limits), once per burst. Held with a counting fake and a fake clock (`ordered-delivery.test.ts`, « the standing, judged once per burst » and « the standing, under an identity stamp that has not moved »). The stamp is server-wide: any account's identity write makes each connection that is sent a frame afterwards judge its reader once more, which amendment 2 accepts (a sign-in or a session refresh does not move it).
- **Not measurable end to end** (amendment 2, point 3): the harness counts statements only inside a request, and a connection's delivery runs outside one, so no criterion counts its standing reads; the `row-burst` scenario of `bun run perf:check` holds re-syncs, new connections and document loads at 0 instead.

### Not in this story

- **The keys removed** (`refreshMode` and the rest): [removed keys](./removed-keys.md).
- **A live connection for visitors**: not planned (DEC-1675, alternatives).
- **The visible tint** of a remote change: left to the surfaces; the attribute is the contract (amendment 1, point 7).
- **A data-bound layout sidebar** following live (amendment 1, point 8).
- **Measured latency** (another reader's write visible within 500 ms at the 75th percentile, a figure within 1 s): the `two-contexts` scenario of `bun run perf:check`.

### Implementation References

- **Decision**: DEC-1675; ADR-068; DEC-1665 (mutation id), DEC-1667 (`applyWrite`), DEC-1673 (regions requests)
- **Server**: `src/infrastructure/realtime/app-connections.ts`, `record-change-publisher.ts`; `src/domain/models/app/tables/realtime-row-scope-service.ts`
- **Server, the page followed**: `src/presentation/api/tables/app-connection-follow.ts`, `app-connection-page.ts`, `app-connection-rows.ts`, `ordered-delivery.ts`
- **Browser**: `src/presentation/render/scripts/app-connection-script.ts`, `src/presentation/islands/hooks/use-realtime-subscription.ts`, `islands/comments/use-thread-follow.ts`, `islands/hooks/use-field-persistence.ts` (the version a cell save carries)
