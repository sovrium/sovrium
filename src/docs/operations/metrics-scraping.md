# Scraping Metrics with Prometheus

> Turn on the Prometheus scrape endpoint with one token, point a scraper at it, and read what it shows and who can read it.

Use when the person asks: "monitor my app with Prometheus", "connect Grafana to my server", "is there a metrics endpoint".

## Operation

No operation ships for this yet: set the variable below where the server runs.

## Turn it on

```bash
SOVRIUM_METRICS_TOKEN=<a random secret of at least 32 characters>
```

`openssl rand -hex 32` makes a suitable token. The endpoint is `/api/metrics`, off until the variable is set.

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

## Constraints on the token

- Sovrium reads it once at start, so restart to change it. Unset or blank, there is no endpoint.
- A token shorter than 32 characters, or one with a space, stops the start with a line naming the variable. The value is never printed.

## Constraints on who can read it

- Only a `GET` with `Authorization: Bearer <token>`. Every other request, including one with a session, an API key or the token in the address, gets the same answer as an address with no route.
- The endpoint is not in the OpenAPI document.
- Scrapes count against `API_IP_RATE_LIMIT` like any API request: one every 15 seconds spends 4 a minute. Over the limit, the endpoint answers 429.
- With `SOVRIUM_PREVIEW_TOKEN` set, the preview gate answers first, so a preview instance cannot be scraped. Scrape the instance your users reach.

## Constraints on reading the counters

- The answer is `text/plain; version=0.0.4` and never cached. It carries HTTP requests, database queries, automation runs and AI calls, the same instruments the OTLP push carries, with Prometheus names: `http_server_request_count_total`, `http_server_request_duration_bucket`, `db_query_duration_count`.
- A non-standard request method is recorded as `_OTHER`. So is a `model` other than the one the instance is configured with.
- HTTP request counters run only while the endpoint or the OTLP metrics push is on, so they start from zero when you turn the endpoint on. Database, automation and AI counters always run.
- Requests to the endpoint itself are not counted.

## Prove it live

```bash
curl -s -H "Authorization: Bearer $SOVRIUM_METRICS_TOKEN" https://books.example.com/api/metrics | head
```

It prints Prometheus text lines; without the header, the address answers as one with no route.

## Next

- **Metrics Series**: the server's health series and their labels.
- **Server Timing in the Browser**: one page's timing, without a scraper.
- **Heap Snapshots**: spot a leak and find its cause.
