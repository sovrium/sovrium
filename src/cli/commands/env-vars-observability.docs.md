# Environment Variables: Observability Export

> Send errors, logs, traces and metrics to your own backends over the Sentry and OTLP protocols, open a Prometheus endpoint, and read where a page spends its time.

Every signal is off until its own variable is set. A malformed value stops the boot.

```bash
SENTRY_DSN=https://key@errors.example.com/42
OTEL_EXPORTER_OTLP_ENDPOINT=https://otel.example.com
OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=https://otel.example.com/v1/traces
```

`SENTRY_DSN` sends errors, and sampled transactions, as Sentry envelopes to `/api/<project_id>/envelope/`. The `OTEL_EXPORTER_OTLP_*` variables send logs, and optionally traces and metrics, as OTLP over HTTP with JSON. Any Sentry-compatible or OTLP/HTTP JSON backend can receive them.

| Variable                              | Default                        | Description                                                                                                                              |
| ------------------------------------- | ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `SENTRY_DSN`                          | unset (off)                    | Gates error reporting                                                                                                                    |
| `SENTRY_ENVIRONMENT`                  | `NODE_ENV`, else `development` | Environment label attached to events                                                                                                     |
| `SENTRY_TRACES_SAMPLE_RATE`           | unset (off)                    | Performance sampling rate in (0,1]; needs a DSN                                                                                          |
| `OTEL_EXPORTER_OTLP_ENDPOINT`         | unset (off)                    | Base OTLP URL. Arms **log export only**                                                                                                  |
| `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT`    | derived from base              | Full logs URL, used verbatim                                                                                                             |
| `OTEL_EXPORTER_OTLP_METRICS_ENDPOINT` | unset (off)                    | Arms metric export; the base endpoint alone does not                                                                                     |
| `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT`  | unset (off)                    | Arms trace export; the backend must mount the traces route                                                                               |
| `SOVRIUM_METRICS_TOKEN`               | unset (off)                    | Opens `GET /api/metrics` to a scraper sending it as a bearer token; at least 32 characters, no spaces                                    |
| `SOVRIUM_SERVER_TIMING`               | `phases`                       | Server-Timing on page answers: phases for signed-in people, detail for administrators; `detail` (detail for everyone signed in) or `off` |
| `OTEL_EXPORTER_OTLP_HEADERS`          | —                              | Export headers as `k=v,k2=v2`                                                                                                            |
| `OTEL_SERVICE_NAME`                   | the app name                   | The service-name resource attribute                                                                                                      |
| `OTEL_METRIC_EXPORT_INTERVAL`         | `10000`                        | Metrics poll interval, in milliseconds                                                                                                   |
| `OTEL_TRACES_SAMPLER`                 | `parentbased_traceidratio`     | Sampler name; an unknown one aborts the boot                                                                                             |
| `OTEL_TRACES_SAMPLER_ARG`             | `0.1`                          | Sampling ratio in [0,1] for ratio-based samplers                                                                                         |
| `LOG_LEVEL`                           | `info`                         | `debug`, `info`, `warn` or `error`; `SOVRIUM_LOG_FORMAT` in **Env Vars: Hosting** sets the line shape                                    |

## One variable per signal

The base endpoint arms logs only. Traces and metrics each need their own variable, used verbatim: include the path yourself. So you can send logs to a backend that has no traces or metrics route.

:::details When a signal silently disappears

A backend that does not implement an OTLP signal answers `404`, and the exporter drops the batch with no warning. Probe the route first:

```bash
curl -i -X POST <endpoint>/v1/traces -H 'Content-Type: application/json' -d '{}'
```

A `404` means every span is discarded. Another `4xx` means the route exists and refuses the empty body, which is what you want. A Sovrium app receiving telemetry through a webhook trigger's `protocol` (see [Telemetry Ingest](/en/docs/trigger-webhook-telemetry)) mounts no traces or metrics route, so leave those two unset when pointing at one.

:::

## Prometheus scraping

`SOVRIUM_METRICS_TOKEN` opens `GET /api/metrics` to a scraper presenting it as a bearer token. Every other request there answers as an unknown address. Changing it takes a restart. Scrape configuration, labels and limits are in [Scraping Metrics with Prometheus](/en/docs/metrics-scraping).

:::details When the metrics token refuses to start

A value shorter than 32 characters, or containing a space, stops the start.

:::

## Where a page spends its time

Page answers to a signed-in person carry a `Server-Timing` header, shown in the browser's network panel: `total`, `data` (table reads), `readmodel` (`dataSource.system` reads) and `render`, in milliseconds. Administrators also see one entry per table and endpoint. Visitors, the data API and the health route get none.

`SOVRIUM_SERVER_TIMING=detail` shows per-table entries to everyone signed in, for staging. `off` removes the header. Any other value stops the start; changes take a restart. See [Scraping Metrics with Prometheus](/en/docs/metrics-scraping), under Reading one page's timing in the browser.

## What sampling and metrics cover

- **Performance sampling skips** static assets (`/assets/*`, `.css`, `.js`, images) and the health route (`GET` and `HEAD /api/health`, `?probe=db` included), so probes do not eat your trace quota. Their errors are still reported.
- **Each automation run** records three histograms named for the automation: `automation.run.db.statements`, `automation.run.db.transactions` and `automation.run.db.catalog_probes`. Its `automation.run` span carries them as `db.query.count`, `db.transaction.count` and `db.catalog_probe.count`. They count the run alone.
