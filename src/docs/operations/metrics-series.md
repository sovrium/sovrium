# Metrics Series

> The server's own health on the Prometheus endpoint, in bytes and seconds: memory, CPU, the event loop, the database, and the labels every series may carry.

Use when the person asks: "what does this metric mean", "is my server running out of memory", "why are SQLite reads waiting", "which labels can I group by".

## Operation

No operation ships for this yet: set `SOVRIUM_METRICS_TOKEN` (see **Scraping Metrics with Prometheus**).

## Read one

```bash
curl -s -H "Authorization: Bearer $SOVRIUM_METRICS_TOKEN" https://books.example.com/api/metrics \
  | grep -E '^(process_memory_rss|runtime_eventloop_delay)'
```

## Constraints on memory and CPU

- `process_memory_rss`: resident memory, what a memory limit counts.
- `runtime_heap_size`: the JavaScript heap kept after the last collection. `runtime_heap_capacity`: the heap the runtime has reserved.
- `process_cpu_time_total{state}`: CPU seconds, `user` and `system`. `runtime_gc_cpu_time_total`: CPU seconds of the garbage collector (Linux only).
- `runtime_eventloop_delay{quantile}`: how late the server got back to waiting work over the last minute, at `0.5`, `0.9`, `0.99` and `1` (the longest).
- The memory, CPU and event-loop figures are read at each scrape, and every few seconds for the OTLP push. With both off, nothing samples them.

## Constraints on the database

- `db_statement_abandoned`: statements still running after their reader left or their deadline passed; on SQLite, until they end.
- `db_statement_timeouts_total`: statements stopped for time, by the deadline or `DATABASE_STATEMENT_TIMEOUT_MS`.
- SQLite only: `db_sqlite_readers_active` (reads on a reader now), `db_sqlite_readers_limit` (readers allowed at once), `db_sqlite_readers_set_aside` (readers finishing a read nobody waits for; at the limit, new reads are answered busy), `db_sqlite_readers_waiting` (above zero, more requests are at work than readers serve), `db_sqlite_gate_waiting` and `db_sqlite_gate_waiting_peak` (statements waiting while a write holds the database, now and at most since the start).
- PostgreSQL only: `db_pool_waiting` (statements sent to the request pool beyond its connections; a floor, exact once every connection is busy; above zero, more are in flight than the pool runs at once), and `db_write_waiting` (writes waiting until the other servers have heard this one).

## Constraints on labels

- Labels are bounded: `method`, `route`, `status`, `operation`, `table`, `automation`, `provider`, `model`, `type`, `state`, `quantile`, `class` (`own-action`, `page-load`, `background-refresh` or `export`), `kind` (what started work after an answer: `record-event`, `cron-tick`, `mail`…), and `le` on a bucket.
- `route` is the template (`/api/tables/:tableId/records/:recordId`), never the address. No user, record, query string or secret appears.

## Prove it live

The command above prints `process_memory_rss` with the server's resident memory in bytes, and one `runtime_eventloop_delay` line per quantile.

## Next

- **Load and Automation Series**: admission, automation runs and background work.
- **Heap Snapshots**: spot a leak and find its cause.
