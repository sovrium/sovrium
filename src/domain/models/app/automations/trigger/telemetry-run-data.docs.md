# Telemetry Run Data

> What a telemetry automation's run reads: one Sentry event or transaction, or every OTLP log record of a request, and the sender's row.

Use when the person asks: "store each error with its stack trace", "save every log line", "group errors by app", "keep the slow transactions".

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
  - name: logs
    fields:
      - { id: 1, name: time, type: single-line-text }
      - { id: 2, name: severity, type: single-line-text }
      - { id: 3, name: body, type: long-text }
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
        props: { table: logs, items: '{{trigger.data.records}}' } # one record per log line
```

## Constraints

- The run reads the sender's row as `trigger.project` (its `id`, and `projectField`) and the decoded report as `trigger.data`; there is no `trigger.data.body`. The key, headers and query are never recorded. Read the rest of the row with a `record/read` step on `{{trigger.project.id}}`.
- Sentry: each event or transaction in an envelope starts its own run; attachments and sessions start none. `items` picks which kinds start this automation: `items: [event]` for errors, `items: [transaction]` for performance.
- OTLP logs: one run per request, every record in `trigger.data.records`: `[{ time, severity, body, attributes, service, environment, trace_id, span_id }]`, ready for `record/batchCreate`.
- `{{json trigger.data.exception}}` writes an object or list into a `json` field as JSON, rather than as text.

## Constraints on a Sentry event

- `kind`: `event`. `event_id`, `platform`, `release`, `environment`, `server_name` as sent. `tags`: an object of strings.
- `timestamp`: ISO 8601, whether sent as epoch seconds or a date.
- `level`: `fatal`, `error`, `warning`, `info` or `debug` as sent; `error` when absent.
- `title`: `Type: value` of the outermost exception, or the message. `culprit`: the application frame where it was thrown, `<filename> in <function>`. `message`: the formatted message, when there is one.
- `exception`: the chain, oldest first: `[{ type, value, frames: [{ filename, function, lineno, colno, in_app }] }]`. A frame's `filename` starts at `src/` or `node_modules/`, so a line reads the same from two machines.
- `request`: `{ method, url, headers }` as sent.

## Constraints on a Sentry transaction

- `kind: transaction`, `event_id`, `name`, `op`, `status`, `http_status`, `start`, `end`, `duration_ms`, `db_queries`, `trace_id`, `span_id`, its `spans`, and `release`, `environment`, `server_name`, `tags` as for an event.

## Prove it live

Send one OTLP log request with three records: the run history shows one run, and `logs` holds three records.
