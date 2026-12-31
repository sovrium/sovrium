# Logs and Personal Data

> What a Sovrium server writes to its logs, what it strips before a line leaves the process, what an operator must still treat as personal data, and how logs relate to retention and erasure.

Use when the person asks: "do my logs contain personal data", "how long should I keep logs", "send logs to my collector", "erase a user from the logs".

## Operation

No operation ships for this yet: set the variables below where the server runs.

## Send logs off the machine

```bash
OTEL_EXPORTER_OTLP_ENDPOINT=https://otel.example.com   # structured log records
SENTRY_DSN=https://<key>@errors.example.com/1          # error reports
```

Sovrium writes logs but keeps none: your process manager, log collector or error tracker stores them.

## Constraints on the three streams

- Console, always on: one human-readable line per event on stdout, and the full cause chain of an error on stderr. `LOG_LEVEL=debug` adds debug lines.
- OTLP log records, with `OTEL_EXPORTER_OTLP_ENDPOINT` or `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT`: the same lines as structured records, with their attributes (a request id, a job name, an entity id) and the trace they belong to.
- Error reports, with `SENTRY_DSN`: each captured error with its stack, the request method and URL, and a short list of request headers.
- Sign-ins and audit entries can leave apart, to a syslog server or an OTLP endpoint: **Security Event Streaming**.
- Any Sentry-compatible backend and any OTLP/HTTP JSON backend works, including a Sovrium app that receives telemetry. There, a report lasts only if one of its automations stores it as a record, under that table's retention.

## Constraints on what Sovrium strips

Always on:

- An attribute whose name contains `authorization`, `cookie`, `token`, `secret`, `password`, `api-key`/`api_key` or `private-key`/`private_key`, in any case, shows `[redacted]`. So does any value starting with `Bearer` or `Basic`. The name stays, so you still see that a token was sent.
- A log message names the event only. Ids, names and addresses travel as attributes, where redaction applies.
- Error reports copy only `user-agent`, `accept`, `content-type` and `referer`, never cookies or `Authorization`. Every query-string value in the URL becomes `[REDACTED]`.

## Constraints on what is still personal data

- Record, user and run ids identify a person once joined with the database.
- In an error report, the URL path can name a record (`/tables/contacts/records/42`), the `referer` the page a person came from, the `user-agent` their device.
- A library's error message can quote a value, such as the email address that broke a unique constraint.
- Your reverse proxy's access log, with client addresses and full URLs, is often the most identifying stream of all. Configure it on the same terms, or turn off the fields you do not need.

## Constraints on retention and erasure

- Set retention where each stream lands, not an unbounded default: journald, Docker's logging driver or your platform's log drain for the console; the backend behind the OTLP endpoint (same or shorter); the error tracker's project settings. A few weeks is usually enough.
- Restrict who can read those systems as tightly as who can read the database. State the period in your privacy notice and record of processing.
- Erasing an account (see **GDPR & Privacy**) deletes from the database, not from log lines already written; short retention lets their ids expire. Never use logs to rebuild what erasure removed. Asked to erase from logs too, delete by search in your collector, or the report in your error tracker.

## Prove it live

Restart with `OTEL_EXPORTER_OTLP_ENDPOINT` set: structured records arrive in your collector, each with its trace, and any credential attribute reads `[redacted]`.
