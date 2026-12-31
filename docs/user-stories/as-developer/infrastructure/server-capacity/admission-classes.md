# Admission classes

> **Feature Area**: Infrastructure - Server capacity under load
> **Schema**: none. Capacity is engine behaviour with operator env vars (ADR-069 C1); no key in the app's configuration
> **E2E Specs**: `specs/infrastructure/server-capacity/admission-classes.spec.ts`
> **Decisions**: DEC-1766 (the busy answer and who is served first) and its Amendment A2 (a request is classed by what serves it, not by the letters of its path); DEC-1779 A4 and E (a wait in line bounded by the idle guard); DEC-1781 (the early refusal, a turn taken once the body has arrived); DEC-1782 (no order at the database) and its Amendment A1 (no connections kept for writes: a save can wait behind reads, a known limit)
> **Parent story**: `US-INFRASTRUCTURE-SERVER-CAPACITY-BUSY-ANSWER` in [`../server-capacity.md`](../server-capacity.md)

---

## US-INFRASTRUCTURE-SERVER-CAPACITY-ADMISSION-CLASSES: Admission classes

**As a** developer running a Sovrium app past its capacity,
**I want to** have every request ranked by what it is (my AI client's call, a reader's page, a calendar polling in the background), wherever the app or the operator put it,
**so that** the busy answer refuses the work nobody is waiting for, and never a reader's page or her AI client's call because of the path it happens to live at.

### How It Works

The busy answer serves four classes, highest first: the reader's own action, a page load, a background refresh, an export (`../server-capacity.md`, point 1). This story states where three kinds of request stand:

1. **An MCP call is classed by the MCP endpoint, wherever it is mounted, never by the letters of its path.** `MCP_MOUNT_PATH` may put it anywhere (`/mcp` by default, `/api/v2/mcp`, `/agents/mcp`). Every method is classed by its token: a token the server signed ranks with the reader's own action, any other with page loads. Either way it never falls to the lowest class.
2. **A page the app declares ranks as a page load, whatever its path**, `/api/…` included: a reader opening `/api/v2/harbour-report` is opening a page.
3. **A calendar subscription feed ranks as an export.** A calendar client polls it with nobody waiting, and its cost grows with the table. Refused while the instance is busy, the subscriber sees nothing break: the calendar keeps its last copy and picks up the events on its next poll, later in the day. The one event a person downloads right after booking (`GET /api/forms/:name/booking/:token/event.ics`) stays her own action.

4. **How long a request waits in line depends on whether the idle guard would answer it in its place.** A page load or a read sends nothing while it waits, so the idle guard (`SOVRIUM_REQUEST_IDLE_TIMEOUT_S`) would answer it: it waits at most until just before the guard's deadline, and is then answered busy by its line (a page load gets the busy page), never by the guard. A write keeps its place up to the request deadline (`API_TIMEOUT_MS`), however short the guard (`-004`). The wait of a read is bounded by the guard even when its route allows itself a longer deadline: that longer deadline is for its work once admitted, not for a silent wait in line.

5. **The class order holds in the line, not at the database.** The line is wide; the database's connections are fewer, and a statement waiting for one waits in the order it arrived, whatever its class, a write included. **Known limit**: on PostgreSQL, when slow reads hold every request connection, a clerk's write waits until one frees. It is bounded by those reads' own deadline (the request's, or `DATABASE_STATEMENT_TIMEOUT_MS`), never refused early, and keeps its place in the line up to `API_TIMEOUT_MS`. No connection is kept for writes: that would slow every page load on a read-bound burst (DEC-1782 A1). On SQLite the writer is already the writes' own.
6. **Refused as soon as the line cannot reach it.** Once the server has given back a few turns while full, a page load or a body-less read that the line cannot reach before its wait runs out, at the rate it has been moving, is answered busy then, not at the end of its wait, and counted in `http_admission_refused_early_total`; a write beside it keeps its place (`-007`). A server that has not yet served that minimum refuses nobody this way (`-008`).
7. **A body still arriving holds no turn.** A clerk's upload on a slow link takes its turn once its body has arrived; while it arrives, the instance serves the page loads beside it (`-009`), and so it does for a body sent without a declared length, within `API_BODY_LIMIT_BYTES` (`-010`). A route that writes its body to storage as it arrives (a bucket upload) takes its turn on arrival and holds it while the body arrives, bounded by the idle guard and the body deadline: its work is done while the body arrives.

The design system's downloads stay the reader's own action: the archive (`/api/admin/design-system.zip`) is built from the configuration, not the records, and a person or an agent waits for each answer of `/api/admin/design-system/exports` and `/api/admin/design-system/bundle`.

### Acceptance Criteria

| Spec ID                              | Criterion                                                                                                                                                                                                                                                                             | Status |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| APP-SERVER-CAPACITY-CLASS-001        | An AI client opening its event stream at an MCP endpoint the operator mounted at `/api/v2/mcp`, while the queue holds an export, takes the export's place, the export is answered busy, and the endpoint answers the client once the instance is free                                 | ⏳     |
| APP-SERVER-CAPACITY-CLASS-002        | A reader opening a page the app declares at `/api/v2/harbour-report` while the queue holds an export takes the export's place, the export is answered busy, and the reader is shown the page once the instance is free                                                                | ⏳     |
| APP-SERVER-CAPACITY-CLASS-003        | A calendar subscription feed polled while the queue holds a page load is answered busy at once, with `Retry-After`, and the page load keeps its place and is served once the instance is free                                                                                         | ⏳     |
| APP-SERVER-CAPACITY-CLASS-004        | On an instance whose idle guard is shorter than the request deadline, a page load waiting in a full line is shown the busy page, never the idle guard's answer, while a signed-in clerk's write waiting beside it keeps its place and is stored once the instance is free             | ✅     |
| APP-SERVER-CAPACITY-CLASS-007        | On an instance that has served its first turns, page loads waiting in a line that stops moving are shown the busy page before their wait runs out and counted as refused early, while a signed-in clerk's write waiting beside them keeps its place and is stored once the line moves | ✅     |
| APP-SERVER-CAPACITY-CLASS-008        | On an instance that has just started, page loads arriving at a line that does not move wait their turn, none refused early, and are shown their page once it moves                                                                                                                    | ✅     |
| APP-SERVER-CAPACITY-CLASS-009        | While a signed-in clerk's upload is still arriving on an instance that works on one request at a time, a reader's page load is served, and the upload is stored once its body has arrived                                                                                             | ✅     |
| APP-SERVER-CAPACITY-CLASS-010        | While a signed-in clerk's note sent without a declared length is still arriving on an instance that works on one request at a time, a reader's page load is served, and the note is stored once its body has arrived                                                                  | ✅     |
| APP-SERVER-CAPACITY-CLASS-REGRESSION | Under a full queue an AI client's stream and a reader's page are served before an export, wherever they are mounted, and a calendar feed waits for the next poll                                                                                                                      | ✅     |

### Proved elsewhere (not end to end)

- **Every route has exactly one class** (`Admission Class Census`), and the class of each named route is a unit assertion on the admission table, written with the change.
- **The early refusal's arithmetic** (the rate over the last five seconds the instance was full, the minimum of eight turns, who is refused first among waiters, writes and automation calls never): unit contracts on the admission service with its clock injected. The moving-line half (of N arrivals beyond the rate, the first K served and the rest refused at once) is a count of the `load-people` scenario of `perf:check` (busy pages answered early against busy pages answered at their deadline).
- **An MCP call that writes** (every `POST`) already takes a waiting read's place whatever its class, since a write is never refused for a read; the class decides its turn among waiting requests and the place of the event stream (`GET`), which is what `-001` observes. Both are classed by the token, never by the path.

### Implementation References

- **Decision**: DEC-1766 Amendment A2; DEC-1781; DEC-1782
- **Specs**: `specs/infrastructure/server-capacity/admission-classes.spec.ts`
- **The table**: `src/infrastructure/server/admission-classes.ts`
