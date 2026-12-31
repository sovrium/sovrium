# Environment Variables: Observability Export

> Send errors, logs, traces and metrics to your own backends over the Sentry and OTLP protocols. Every signal is off until its own variable is set.

Use when the person asks: "send the app's errors to our Sentry", "ship the logs to Grafana", "turn on tracing", "only log warnings and errors".

## Operation

No operation ships for this yet: edit the config below. The config is the environment: `.env` beside the app or the host's environment, read at start.

## Config

```bash
SENTRY_DSN=https://key@errors.example.com/42
OTEL_EXPORTER_OTLP_ENDPOINT=https://otel.example.com
OTEL_EXPORTER_OTLP_TRACES_ENDPOINT=https://otel.example.com/v1/traces
```

`SENTRY_DSN` sends errors, and sampled transactions, as Sentry envelopes to `/api/<project_id>/envelope/`. The `OTEL_EXPORTER_OTLP_*` variables send logs, and optionally traces and metrics, as OTLP over HTTP with JSON. Any Sentry-compatible or OTLP/HTTP JSON backend can receive them.

## Errors and log level

- `SENTRY_DSN` (unset: off): gates error reporting.
- `SENTRY_ENVIRONMENT` (`NODE_ENV`, else `development`): environment label attached to events.
- `SENTRY_TRACES_SAMPLE_RATE` (unset: off): performance sampling rate in (0,1]; needs a DSN.
- `LOG_LEVEL` (`info`): `debug`, `info`, `warn` or `error`; `SOVRIUM_LOG_FORMAT` in **Env Vars: Hosting** sets the line shape.

## OTLP export

- `OTEL_EXPORTER_OTLP_ENDPOINT` (unset: off): base OTLP URL. Arms log export only.
- `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` (derived from the base): full logs URL, used verbatim.
- `OTEL_EXPORTER_OTLP_METRICS_ENDPOINT` (unset: off): arms metric export; the base endpoint alone does not.
- `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` (unset: off): arms trace export; the backend must mount the traces route.
- `OTEL_EXPORTER_OTLP_HEADERS`: export headers as `k=v,k2=v2`.
- `OTEL_SERVICE_NAME` (the app name): the service-name resource attribute.
- `OTEL_METRIC_EXPORT_INTERVAL` (`10000`): metrics poll interval, in milliseconds.
- `OTEL_TRACES_SAMPLER` (`parentbased_traceidratio`): sampler name.
- `OTEL_TRACES_SAMPLER_ARG` (`0.1`): sampling ratio in [0,1] for ratio-based samplers.

## Constraints

- A malformed value stops the boot; an unknown `OTEL_TRACES_SAMPLER` aborts it.
- The base endpoint arms logs only. Traces and metrics each need their own variable, used verbatim: include the path yourself. So you can send logs to a backend that has no traces or metrics route.
- A backend that does not implement an OTLP signal answers `404`, and the exporter drops the batch with no warning.
- A Sovrium app receiving telemetry through a webhook trigger's `protocol` (see [Telemetry Ingest](/en/docs/trigger-webhook-telemetry)) mounts no traces or metrics route, so leave those two unset when pointing at one.
- The Prometheus endpoint, page timing and what sampling covers: **Env Vars: Metrics and Timing**.

## Prove it live

Probe a route before pointing at it:

```bash
curl -i -X POST <endpoint>/v1/traces -H 'Content-Type: application/json' -d '{}'
```

A `404` means every span would be discarded. Another `4xx` means the route exists and refuses the empty body, which is what you want.
