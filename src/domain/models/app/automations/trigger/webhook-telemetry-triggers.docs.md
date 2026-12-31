# Telemetry Ingest

> Receive errors, transactions and logs from a Sentry-compatible client or OpenTelemetry exporter on a webhook trigger, keyed per sender, with a project budget.

Use when the person asks: "collect the errors of our apps", "point Sentry at our own app", "receive our OpenTelemetry logs", "an error tracker we host ourselves".

## Operation

No operation ships for this yet: edit the config below.

## Config

```yaml
tables:
  - name: apps
    fields:
      [
        { id: 1, name: title, type: single-line-text },
        { id: 2, name: ingest_key, type: single-line-text },
      ]
  - name: events
    fields:
      [{ id: 1, name: app, type: single-line-text }, { id: 2, name: title, type: single-line-text }]
automations:
  - name: ingest-errors
    trigger:
      type: webhook
      method: POST
      protocol: sentry # or otlp-logs
      items: [event] # or [transaction]
      auth: { type: projectKey, table: apps, keyField: ingest_key } # one row per sender
      rateLimit: { per: project, maxRequests: 600, windowSeconds: 60 }
    actions:
      - name: store
        type: record
        operator: create
        props:
          {
            table: events,
            data: { app: '{{trigger.project.id}}', title: '{{trigger.data.title}}' },
          }
```

A client points at the app with its row's key and id: `SENTRY_DSN=https://<ingest_key>@monitor.riverside.example/<row id>`, or `OTEL_EXPORTER_OTLP_ENDPOINT=https://monitor.riverside.example` with `OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer <ingest_key>`.

## Constraints

- `sentry` is served (`POST`) at `/api/<project>/envelope/` and `/api/<project>/envelope`: an envelope, NDJSON, plain, gzip or deflate; key in `x-sentry-auth: Sentry …, sentry_key=<key>` or `?sentry_key=<key>`. The `<project>` segment must equal the row's `id`, or the field `projectField` names.
- `otlp-logs` is served at `/v1/logs`: OTLP/HTTP JSON, plain, gzip or deflate; key in `Authorization: Bearer <key>`. `/v1/traces` and `/v1/metrics` answer `404`: performance data comes as Sentry transactions.
- Every automation declaring the same protocol runs for what arrives. An accepted request answers `200` with `{}` once decoded; the runs follow.
- `401` (same answer for all three, no run): no key, a key no row holds, a row not matching `<project>`. A key change takes effect within 30 seconds.
- `400`: a malformed envelope or OTLP JSON, or an envelope with more than one event or transaction. `413`: a body over `API_BODY_LIMIT_BYTES` when set, else 25 MiB, or one that, once decompressed, lists thousands of objects keyed by high whole numbers alone (`{"999":0}`). `415`: a `Content-Encoding` other than `gzip`, `deflate` or `identity`.
- `rateLimit` counts per sender row (`per: project`, the default) or per address (`per: ip`). Without it, 1200 requests per 60 seconds per sender. Past it, `429` with `Retry-After`. Keyless requests past 60 a minute from one address: `429`; a key accepted in the last ten minutes is never held by that budget.
- A receiver with 100 runs waiting for a slot: `503` with `Retry-After`, no run for any receiver.
- Several automations on one protocol share the strictest budget. Telemetry paths do not count against `API_IP_RATE_LIMIT`, and telemetry requests are never reported themselves.

## Constraints refused at load

- A `protocol` without `auth.type: projectKey`, or a `projectKey` without a `protocol`; a `table`, `keyField` or `projectField` that does not exist.
- `rateLimit.per: project` without a `projectKey`; `items` or `projectField` on `otlp-logs`.
- Beside a `protocol`: `respondImmediately`, `response`, `requestSchema`, `querySchema`, `deduplicationKey`, `verification`, or a `method` other than `POST`.
- What each run reads: **Telemetry Run Data**.

## Prove it live

Point a Sentry SDK at the DSN and throw an error: `events` holds one record titled with the exception, and a request with a wrong key answers `401`.
