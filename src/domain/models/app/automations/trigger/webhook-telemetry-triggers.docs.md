# Telemetry Ingest

> Receive errors, performance transactions and logs from any Sentry-compatible client or OpenTelemetry exporter, and turn each report into an automation run.

A webhook trigger with a `protocol` receives reports from a Sentry-compatible SDK or an OTLP log exporter at that protocol's standard paths. Each report starts a run.

```yaml
trigger:
  type: webhook
  method: POST
  protocol: sentry
  items: [event]
  auth: { type: projectKey, table: apps, keyField: ingest_key }
  rateLimit: { per: project, maxRequests: 600, windowSeconds: 60 }
```

Each sender is a row of one of your tables. The run reads that row as `trigger.project` and the decoded report as `trigger.data` (there is no `trigger.data.body`). Store it, upsert an issue, or email someone.

## The two protocols

| `protocol`  | Served at (`POST`)                                       | Body                                              | The client's key                                                    |
| ----------- | -------------------------------------------------------- | ------------------------------------------------- | ------------------------------------------------------------------- |
| `sentry`    | `/api/<project>/envelope/` and `/api/<project>/envelope` | a Sentry envelope: NDJSON, plain, gzip or deflate | `x-sentry-auth: Sentry …, sentry_key=<key>`, or `?sentry_key=<key>` |
| `otlp-logs` | `/v1/logs`                                               | OTLP/HTTP JSON logs, plain, gzip or deflate       | `Authorization: Bearer <key>`                                       |

Every automation declaring the same protocol runs for what arrives. `/v1/traces` and `/v1/metrics` answer `404`: performance data arrives as Sentry transactions.

A client is pointed at the receiver with the key and id of its row:

```bash
SENTRY_DSN=https://<ingest_key>@monitor.example.com/<row id>
OTEL_EXPORTER_OTLP_ENDPOINT=https://monitor.example.com
OTEL_EXPORTER_OTLP_HEADERS=Authorization=Bearer <ingest_key>
```

An accepted request is answered `200` with `{}` as soon as it is decoded; the runs happen after the answer.

## Who is sending: `auth: { type: projectKey }`

`table` holds one row per sender and `keyField` each sender's key. With `sentry`, the `<project>` segment of the path must equal the row's `id`, or the field named by `projectField`. A key change takes effect within 30 seconds.

| Request                                                                               | Answer                                            |
| ------------------------------------------------------------------------------------- | ------------------------------------------------- |
| No key, a key no row holds, or a key whose row does not match the `<project>` segment | `401`, the same answer for all three, no run      |
| A malformed envelope or malformed OTLP JSON                                           | `400`, no run                                     |
| A body larger than `API_BODY_LIMIT_BYTES` when it is set, else 25 MiB                 | `413`, no run                                     |
| A `Content-Encoding` other than `gzip`, `deflate` or `identity`                       | `415`, no run                                     |
| More requests than the budget allows                                                  | `429` with `Retry-After`, no run                  |
| Keyless requests past 60 a minute from one address                                    | `429` with `Retry-After`, no run                  |
| A receiving automation that already has 100 runs waiting for a concurrency slot       | `503` with `Retry-After`, no run for any receiver |

`trigger.project` holds the row's `id` (and `projectField`). The key, headers and query are never recorded. Read the rest of the row with a `record/read` step on `{{trigger.project.id}}`.

## What a run receives

### Sentry: one run per event or transaction

Each event or transaction in an envelope starts its own run; attachments and sessions start none. `items` picks which kinds start a run for this automation: give an errors automation `items: [event]` and a performance one `items: [transaction]`.

:::details When an envelope is refused

An envelope with more than one event or more than one transaction is malformed and answered `400`.

:::

For an event, `trigger.data` holds:

| Path                                    | Value                                                                                                 |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| `kind`                                  | `event`                                                                                               |
| `event_id`, `platform`                  | as the client sent them                                                                               |
| `timestamp`                             | ISO 8601, whether the client sent epoch seconds or a date                                             |
| `level`                                 | `fatal`, `error`, `warning`, `info` or `debug`, as sent; `error` when absent                          |
| `title`                                 | `Type: value` of the outermost exception, or the message when there is no exception                   |
| `culprit`                               | the application frame where it was thrown, `<filename> in <function>`                                 |
| `message`                               | the formatted message, when there is one                                                              |
| `exception`                             | the chain, oldest first: `[{ type, value, frames: [{ filename, function, lineno, colno, in_app }] }]` |
| `release`, `environment`, `server_name` | as sent                                                                                               |
| `request`                               | `{ method, url, headers }` as sent                                                                    |
| `tags`                                  | an object of strings                                                                                  |

A frame's `filename` starts at `src/` or `node_modules/`, so the same line reads the same from two machines.

A transaction holds `kind: transaction`, `event_id`, `name`, `op`, `status`, `http_status`, `start`, `end`, `duration_ms`, `db_queries`, `trace_id`, `span_id`, its `spans`, and `release`, `environment`, `server_name` and `tags` as for an event.

```yaml
automations:
  - name: ingest-errors
    trigger:
      type: webhook
      method: POST
      protocol: sentry
      items: [event]
      auth: { type: projectKey, table: apps, keyField: ingest_key }
    actions:
      - name: store
        type: record
        operator: create
        props:
          table: events
          data:
            app: '{{trigger.project.id}}'
            title: '{{trigger.data.title}}'
            level: '{{trigger.data.level}}'
            exception: '{{json trigger.data.exception}}'
```

`{{json …}}` writes an object or a list into a `json` field as JSON, rather than as text.

### OTLP logs: one run per request

A request starts one run, with every log record in `trigger.data.records`: `[{ time, severity, body, attributes, service, environment, trace_id, span_id }]`. The list fits `record/batchCreate` into a table with those fields:

```yaml
automations:
  - name: ingest-logs
    trigger:
      type: webhook
      method: POST
      protocol: otlp-logs
      auth: { type: projectKey, table: apps, keyField: ingest_key }
    actions:
      - name: store
        type: record
        operator: batchCreate
        props: { table: logs, items: '{{trigger.data.records}}' }
```

## Budget: `rateLimit.per`

On a protocol trigger, `rateLimit` counts per sender row by default (`per: project`), or per address with `per: ip`. Without it, each sender may send 1200 requests per 60 seconds. Past it, clients get `429` with `Retry-After`, which they honour.

:::details Limits

- A key accepted in the last ten minutes is never held by the 60-a-minute refusal budget, from any address.
- Several automations on the same protocol share the strictest budget. Telemetry paths do not count against `API_IP_RATE_LIMIT`.
- An app may report to its own receiver: telemetry requests are never reported themselves.

:::

:::details Refused when the configuration loads

- A `protocol` without `auth.type: projectKey`, or a `projectKey` without a `protocol`.
- A `table`, `keyField` or `projectField` that does not exist.
- `rateLimit.per: project` without a `projectKey`, `items` on `otlp-logs`, and `projectField` on `otlp-logs`.
- Beside a `protocol`: `respondImmediately`, `response`, `requestSchema`, `querySchema`, `deduplicationKey`, `verification`, or a `method` other than `POST`.

:::
