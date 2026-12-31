# Batched Reads

> **Feature Area**: Pages - Data Loading
> **Schema**: `src/domain/models/api/tables/batch-reads.ts` (the request and answer of the batch)
> **API Routes**: `POST /api/reads`, standing for `GET /api/tables/:tableId/records`, `GET /api/tables/:tableId/records/:recordId`, `GET /api/tables/:tableId/aggregate` and `GET /api/tables/:tableId/views/:viewId/records`

## US-PAGES-DATA-LOADING-BATCHED-READS: A page asks for all its data in one request

> **Status**: `[~]` Partial: `-017` and `-018` are specified and not yet covered by a running test. Decision DEC-1650 and its amendments A1 and A2; DEC-1863 for the wait of the first batch.

**As a** developer whose pages show several tables, figures and charts at once,
**I want to** have the reads a page makes in the same moment sent together in one request,
**so that** a data-dense page loads in one round trip instead of ten, and every read still answers exactly what it would have answered alone.

### How It Works

The browser gathers the reads the page's widgets make in the same moment and sends them in one `POST /api/reads`. Each read in the batch names the `GET` it stands for, as a path and a query, under a key the caller chooses:

```json
{
  "reads": [
    {
      "key": "deals-count",
      "path": "/api/tables/deals/aggregate",
      "query": { "aggregate": "value:count" }
    },
    {
      "key": "latest",
      "path": "/api/tables/deals/records",
      "query": { "sort": "closed_at:desc", "limit": "5" }
    }
  ]
}
```

The answer carries, for each read and in the same order, the status and the body that `GET` would have answered the same caller:

```json
{
  "answers": [
    { "key": "deals-count", "status": 200, "body": { "aggregations": { "count": "250" } } },
    { "key": "latest", "status": 200, "body": { "records": [] } }
  ]
}
```

**Each read is judged as its own `GET`.** It runs with the caller's identity through the same checks: table and view grants, row rules, field permissions, the query's validation. A table she may not read answers that read its own 404; a row her rule hides is not listed; a field she may not read is absent. A batch never answers a read its `GET` would refuse, and never refuses one its `GET` would answer.

**Four reads can be batched**: a records list, one record, the figures of a table (`aggregate`) and a view's records. Any other path answers that read alone as an unknown address, the same body whether or not such a route exists, and the other reads of the batch are answered as usual.

**Identical reads are read once.** Two reads with the same path and the same query, under two keys, cost one read and get the same answer.

**A batch is refused whole** (400, nothing read) when its body is not a list of 1 to 50 reads, each with its own key and a path, and with 415 when its body is not sent as `application/json`. Like any request that carries a session cookie and changes something, a batch sent by another site is refused 403 on a public deployment.

**Every read counts against the caller's read budget**, as its `GET` would, and never against the write budget, although the batch is a `POST`. A batch that does not fit in what is left of the budget is refused whole with 429 and a `Retry-After`, and spends nothing: the caller may still send the reads that fit.

**Never cached.** The batch answers with `Cache-Control: no-store`, and carries no `Server-Timing`: the timings of a page are reported on the page.

**In the browser.** The page gathers the reads its widgets start in the same moment (one turn of the event loop) into one batch. After load, the reads of every answer the page did not carry go together, whichever widgets ask them, even on a slow device where one widget starts a moment after another: the batch waits for each of them, one second at most from the first, and a widget that asks later goes alone (`-016`). An island that shows its failure, or that waits until it is scrolled to, holds nobody (`-017`), and only the first batch after load waits: a read the reader causes once it has gone, such as a sort, goes at once (`-018`). Reads already in flight are shared. When the batch fails for a fault (the network fails, or the server answers 5xx), each widget meets that failure as its own read would, and retries it through the batch as it retries any fault; only a refusal of the batch door itself (400, 403, 404, 415) sends the same reads one by one. When the batch is refused for the read budget, each widget says at once that it was rate limited and offers a Retry, which asks again through the batch; the page also asks once more on its own after `Retry-After` says, in one batch, and never falls back to single reads (DEC-1650 Amendment A2, `API-TABLES-RATE-009`, `-017`, `-018` in [rate-limiting.md](../../tables/rate-limiting.md)).

### Acceptance Criteria

| Spec ID                           | Criterion                                                                                                                                                                                                    | Status |
| --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| API-TABLES-BATCH-READS-001        | A batch of a records list with a query, one record, a table's figures and a view's records answers each read, in order and under its key, with the status and body its GET answers, never cached and untimed | ✅     |
| API-TABLES-BATCH-READS-002        | Two identical reads under two keys get the same answer and cost the database what one of them costs, read right after a write and asked again                                                                | ✅     |
| API-TABLES-BATCH-READS-003        | A read naming a path other than the four batchable reads is answered alone as an unknown address, with the same body whether the route exists or not, while the other reads of the batch are answered        | ✅     |
| API-TABLES-BATCH-READS-004        | A batch of more than 50 reads, of no read, with two reads under one key or with a read missing its path is refused 400, and one whose body is not sent as JSON is refused 415, answering no read             | ✅     |
| API-TABLES-BATCH-READS-005        | A member's read of a table she may not read is answered the 404 its GET answers, while her read of a table she may read in the same batch is answered                                                        | ✅     |
| API-TABLES-BATCH-READS-006        | A member's batch lists only the rows her row rule lets her read, and her read of a colleague's row is answered the 404 its GET answers                                                                       | ✅     |
| API-TABLES-BATCH-READS-007        | A field a member may not read is absent from her batched list, record and view reads, and present for an admin                                                                                               | ✅     |
| API-TABLES-BATCH-READS-008        | A member's batched read filtering on a field she may not read gets the status and body her GET gets, so a batch tells her nothing the GET would not                                                          | ✅     |
| API-TABLES-BATCH-READS-009        | In an app with no sign-in, a visitor's batch is answered the public table's rows, and for a table the app keeps to a role, the answer its GET gives                                                          | ✅     |
| API-TABLES-BATCH-READS-010        | Each read of a batch counts against the read budget and none against the write budget, and a batch that does not fit in what is left is refused 429 with a Retry-After, spending nothing                     | ✅     |
| API-TABLES-BATCH-READS-011        | On a public deployment, a signed-in member's batch sent by another site is refused 403, and the same batch from the app's own origin is answered                                                             | ✅     |
| API-TABLES-BATCH-READS-012        | The app's API reference documents the batch, its body and its 200, 400 and 429 answers                                                                                                                       | ✅     |
| API-TABLES-BATCH-READS-013        | When the batch reading the answers a dashboard did not carry fails with a 5xx naming no wait, each figure at once shows its failure state, which says to refresh the page; its read went once, never alone   | ✅     |
| API-TABLES-BATCH-READS-014        | When the batch reading the answers a dashboard did not carry is refused for the read budget, the dashboard waits as long as Retry-After says, sends it again and draws every figure, with no single read     | ✅     |
| API-TABLES-BATCH-READS-015        | When the batch door itself is refused (a 404 from a proxy that does not know the route), the dashboard sends those reads one by one and still draws every figure                                             | ✅     |
| API-TABLES-BATCH-READS-016        | A page whose grid and chart it did not carry sends one batch after load carrying both reads, even on a device ten times slower than a laptop, where the two start their reads apart, and draws both          | ✅     |
| API-TABLES-BATCH-READS-017        | A page whose grid and chart it did not carry, where the chart's code fails to load, sends the grid's read after load at once, without waiting for the chart, and draws the grid                              | ⏳     |
| API-TABLES-BATCH-READS-018        | Once a page has sent its first batch after load, a read the reader then causes, such as sorting the grid, goes out at once even while another island still owes the read the page left out                   | ⏳     |
| API-TABLES-BATCH-READS-REGRESSION | A page's reads travel in one batch that answers each of them as its GET would, for every caller                                                                                                              | ✅     |

### Not in this story

- **Writes.** A batch only reads. Writing several records at once is the records API's batch create, update and delete.
- **Reads outside the four.** Comments, history, approvals, shares, exports and the tables list stay single requests: no widget asks for them on load.
- **How many requests a dashboard makes in total** is held by the dashboard's own story, [Data KPI — read budget](../data-components/data-kpi.md) (`APP-PAGES-KPI-047`).

### Implementation References

- **Route**: `src/presentation/api/tables/batch-reads.ts`; **use-case**: `src/application/use-cases/tables/run-batch-reads.ts`; **client**: `src/presentation/islands/runtime/coalesced-read.ts` and `query-client.ts`.
- Each read is dispatched in process through the app with the caller's request headers, so every middleware applies unchanged. At most 8 reads of one batch run at the same time on the server.
- The read budget is checked once for the whole batch (as many reads as it carries, identical reads counted once) before any read runs.
- **Inspiration**: GraphQL batching and DataLoader (several questions in one round trip, identical ones asked once), Firestore's `batchGet` (per-document results in one answer), Supabase's single request per query (each read still runs under the caller's row-level policies).
