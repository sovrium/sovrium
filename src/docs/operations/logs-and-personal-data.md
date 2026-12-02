# Logs and Personal Data

> What a Sovrium server writes to its logs, what it strips before a line leaves the process, what an operator must still treat as personal data, and how logs relate to retention and erasure.

Sovrium writes logs but keeps none: your process manager, log collector or error tracker stores them. Treat every stream as personal data, and set its retention where it lands. Two variables send logs off the machine:

```bash
OTEL_EXPORTER_OTLP_ENDPOINT=https://otel.example.com   # structured log records
SENTRY_DSN=https://<key>@errors.example.com/1          # error reports
```

## The three streams

| Stream           | Enabled by                                                          | What it carries                                                                                                                   |
| ---------------- | ------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------- |
| Console          | Always                                                              | One human-readable line per event on stdout, and the full cause chain of an error on stderr                                       |
| OTLP log records | `OTEL_EXPORTER_OTLP_ENDPOINT` or `OTEL_EXPORTER_OTLP_LOGS_ENDPOINT` | The same lines as structured records, with their attributes (a request id, a job name, an entity id) and the trace they belong to |
| Error reports    | `SENTRY_DSN`                                                        | Each captured error with its stack, the request method and URL, and a short list of request headers                               |

Any Sentry-compatible backend and any OTLP/HTTP JSON backend works, including a Sovrium app that receives telemetry. `LOG_LEVEL=debug` adds debug lines to the console.

## What Sovrium strips

These protections are always on:

- **Credentials.** An attribute whose name contains `authorization`, `cookie`, `token`, `secret`, `password`, `api-key`/`api_key` or `private-key`/`private_key`, in any case, shows `[redacted]`. So does any value starting with `Bearer` or `Basic`. The attribute name stays, so you still see that a token was sent.
- **Messages.** A log message names the event only. Ids, names and addresses travel as attributes, where redaction applies.
- **Error reports** copy only `user-agent`, `accept`, `content-type` and `referer`, never cookies or `Authorization`. Every query-string value in the URL becomes `[REDACTED]`.

## What is still personal data

- **Identifiers.** Record, user and run ids identify a person once joined with the database.
- **Error report requests.** The URL path can name a record (`/tables/contacts/records/42`), the `referer` the page a person came from, the `user-agent` their device.
- **Error causes.** A library's error message can quote a value, such as the email address that broke a unique constraint.
- **Your reverse proxy's access log**, with client addresses and full URLs, is often the most identifying stream of all.

## Retention

Set retention where each stream lands: journald, Docker's logging driver or your platform's log drain for the console; the backend behind the OTLP endpoint; the project settings of the error tracker. A few weeks is usually enough to diagnose incidents. Write the period into your record of processing.

When the receiver is a Sovrium app, a report lasts only if one of its automations stores it as a record, under that table's retention.

## Erasure and logs

Erasing an account (see **GDPR & Privacy**) deletes the person's data from the database, not from log lines already written. Short, stated log retention covers this: their ids expire with the logs. Never use logs to rebuild what erasure removed.

If a person asks for erasure from the logs too, delete by search in your collector, or delete the report in your error tracker.

## Checklist

- Send stdout and stderr somewhere with a retention period you chose, not an unbounded default.
- Give the OTLP backend and the error-tracking project the same, or a shorter, retention.
- Restrict who can read those systems as tightly as who can read the database.
- Configure your reverse proxy's access log on the same terms, or turn off the fields you do not need.
- State the log retention period in your privacy notice and record of processing.
