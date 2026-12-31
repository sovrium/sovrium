# Reporting a Crash

> When Sovrium itself fails, the error ends with a filled-in report and a signature; `sovrium report --last-error` and `--request-id` print it again, and the console reads the same address.

Use when the person asks: "the app crashed, report it", "my site shows an error with a request id", "has someone already reported this bug?".

## Operation

No operation ships for this: the person's AI runs, in the project folder or where the server runs:

```bash
sovrium report --last-error                                       # the last failure kept
sovrium report --request-id 0e12a140-b07a-423d-a5ea-13d2ca76a734  # a server error, by its id
```

## The crash report

- When `start`, `build` or another command fails on an unexpected error, the message ends with a filled-in report: the version, system, install and database, plus the error text, with secrets, your project path and home directory removed.
- Its title names where it failed, the kind of error, and a signature: `build: DatabaseConnectionError [sig:3f9a1c07]`. The same bug carries the same signature on every machine.
- Search every issue, open and closed, for it: the output prints the search address, such as `https://github.com/sovrium/sovrium/issues?q=is%3Aissue%20%22sig%3A3f9a1c07%22`. Add to an open match. A closed match fixed earlier means the bug is back: file it as a `regression`.
- The report picks the kind `crash-or-data-loss` and a domain: `automations`, `migrations`, `api` or `cli`. The form may show them unselected, so the terminal names both; change either if it does not fit.
- The last failure is kept, redacted, in `.sovrium/`. `--last-error` prints its address again; with nothing kept, it exits 1.

## A server error, by its request id

- A server error carries a request id: in a `500` response, on an error page, or in the operator console. The server's log line names it with the signature. Your app's users only ever see the request id.
- `--request-id` prints the report for that error under the `api` domain. For an error that is yours to fix, it prints the fix and exits 1, as it does for an id the server did not record.
- In the console, **Report on GitHub** sits beside a failed records grid, run history or stopped run; **Report a problem**, in the command palette's Help group, opens a blank report or the last kept error. An AI connected through `sovrium mcp` is pointed at the `sovrium-report-issue` skill.

## From the operator console

- `GET /api/admin/reports/requests/<requestId>`: `{ url }` for an internal error the server kept under that request id; `{ fix }` for one that is yours to fix.
- `GET /api/admin/reports/runs/<runId>`: `{ url }` for an automation run that stopped on an internal error in Sovrium.
- `GET /api/admin/reports/installation`: `{ url }`, the blank bug form with the version, the operating system, the install channel and the database, and no title, logs or app name.
- `GET /api/admin/reports/latest`: `{ url, requestId }`, the most recent internal error the server kept, the same address the request read answers for that `requestId`.
- `fix` is one of `missing-env`, `invalid-env`, `database-schema-drift`, `database-unreachable` and `database-resources`. The address never carries the error message, trigger data, record data or names you chose. Nothing is sent. An AI connected through `sovrium mcp` with an admin key reads the same addresses.

## Constraints

- All four reads are admin only. They answer `404` for a caller who is not an admin, an unknown or malformed id, and a run that finished or failed on its own step.
- `latest` skips failures the operator can fix and answers `404` while no engine defect is kept.

## Prove it live

With no failure kept, `sovrium report --last-error` exits 1; after a crash it prints the address whose title ends in `[sig:<8 hex>]`.
