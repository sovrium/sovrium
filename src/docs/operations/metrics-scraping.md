# Scraping Metrics with Prometheus

> Turn on the Prometheus scrape endpoint with one token, point a scraper at it, and read what it shows and who can read it.

Prometheus, or any scraper that reads its text format, can pull Sovrium's metrics from `/api/metrics`. The endpoint is off until you set one variable.

## Turn it on

```bash
SOVRIUM_METRICS_TOKEN=<a random secret of at least 32 characters>
```

`openssl rand -hex 32` makes a suitable token. Sovrium reads it once at start, so restart to change it. Unset or blank, there is no endpoint.

:::details When the token stops the start

A token shorter than 32 characters, or one with a space, stops the start with a line naming the variable. The value is never printed.

:::

## Point the scraper at it

```yaml
scrape_configs:
  - job_name: books
    scheme: https
    metrics_path: /api/metrics
    authorization:
      credentials_file: /etc/prometheus/books.token
    static_configs:
      - targets: ['books.example.com']
```

The credentials file holds the token alone, which Prometheus sends as a bearer token. Prometheus adds the `instance` and `job` labels itself.

## Who can read it

Only a `GET` with `Authorization: Bearer <token>`. Every other request, including one with a session, an API key or the token in the address, gets the same answer as an address with no route. The endpoint is not in the OpenAPI document.

:::details Rate limits and preview instances

- Scrapes count against `API_IP_RATE_LIMIT` like any API request: one every 15 seconds spends 4 a minute. Over the limit, the endpoint answers 429.
- With `SOVRIUM_PREVIEW_TOKEN` set, the preview gate answers first, so a preview instance cannot be scraped. Scrape the instance your users reach.

:::

## What it shows

HTTP requests, database queries, automation runs and AI calls, the same instruments the OTLP push carries. Names follow Prometheus conventions: `http_server_request_count_total`, `http_server_request_duration_bucket`, `db_query_duration_count`. The answer is `text/plain; version=0.0.4` and never cached.

The server's own health is there too, in bytes and seconds:

| Series                              | What it is                                                                                                       |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `process_memory_rss`                | Resident memory, what a memory limit counts                                                                      |
| `runtime_heap_size`                 | The JavaScript heap kept after the last collection                                                               |
| `runtime_heap_capacity`             | The heap the runtime has reserved                                                                                |
| `process_cpu_time_total{state}`     | CPU seconds, `user` and `system`                                                                                 |
| `runtime_gc_cpu_time_total`         | CPU seconds of the garbage collector (Linux only)                                                                |
| `runtime_eventloop_delay{quantile}` | How late the server got back to waiting work over the last minute, at `0.5`, `0.9`, `0.99` and `1` (the longest) |

Labels are bounded: `method`, `route`, `status`, `operation`, `table`, `automation`, `provider`, `model`, `type`, `state`, `quantile`, and `le` on a bucket. `route` is the template (`/api/tables/:tableId/records/:recordId`), never the address. No user, record, query string or secret appears.

:::details Reading the counters

- A non-standard request method is recorded as `_OTHER`. So is a `model` other than the one the instance is configured with.
- HTTP request counters run only while the endpoint or the OTLP metrics push is on, so they start from zero when you turn the endpoint on. Database, automation and AI counters always run.
- Requests to the endpoint itself are not counted.
- The memory, CPU and event-loop figures are read at each scrape, and every few seconds for the OTLP push. With both off, nothing samples them.

:::

## Spotting a leak

A leak shows as `runtime_heap_size` climbing across days at a steady load, with `process_memory_rss` following it toward the limit. A saturated server shows `runtime_eventloop_delay{quantile="0.99"}` rising above a few hundred milliseconds. On Linux, `rate(runtime_gc_cpu_time_total[5m])` also takes a growing share of `rate(process_cpu_time_total[5m])`.

```promql
deriv(runtime_heap_size[6h]) > 0                    # the heap keeps growing
runtime_eventloop_delay{quantile="0.99"} > 0.5      # requests are waiting
```

When the heap climbs, take a heap snapshot before restarting, so the cause can be found: see **Heap Snapshots**.

## One page's timing in the browser

Every page answer to a signed-in person carries a `Server-Timing` header. Open the page, then the browser's Network panel, select the request and look under Timing:

| Entry       | What it measures                                                                   |
| ----------- | ---------------------------------------------------------------------------------- |
| `total`     | From the request's arrival to the answer being ready                               |
| `data`      | Reading the data the page binds                                                    |
| `readmodel` | Reads through a `dataSource.system` endpoint, present only when the page makes one |
| `render`    | Drawing the HTML once the data is in hand                                          |

Each is in milliseconds. Administrators also see one entry per table read (`select invoices`) and per endpoint called (`/api/tables/invoices/records/:id`), plus one per answer served from memory instead of read (`cache;desc="hit invoices"`). Visitors who are not signed in, the data API and the health route get no header.

`SOVRIUM_SERVER_TIMING` sets who sees what, read once at start:

- unset or `phases`: phases for everyone signed in, per-table entries for administrators;
- `detail`: per-table entries for everyone signed in, for a staging instance;
- `off`: no header for anyone.

Any other value stops the start.

A page that leaves the server in parts sends its headers with its first part. Its `total` is the time to that first part, and a section arriving later is in the request's trace and logs, not the header.
