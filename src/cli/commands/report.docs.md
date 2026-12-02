# Reporting a Problem

> `sovrium report` prints the address of a new issue on the Sovrium repository with the facts maintainers need already filled in or, for a vulnerability, the address of the private advisory form. It never submits anything and never makes a network request.

`sovrium report` prints the address of an issue form already filled with your version, system, install and database. You read it, describe the problem, and submit it yourself. Nothing leaves your machine until then.

```text
Usage: sovrium report [--config <path>] [--feature <config-option|engine-primitive|recipe>] [--security] [--last-error] [--request-id <id>] [--open]
```

## Report a bug

```bash
sovrium report
sovrium report > issue-link.txt
```

It prints one line, the form's address, with these fields filled in:

| Field            | What it holds                                                                                 |
| ---------------- | --------------------------------------------------------------------------------------------- |
| Sovrium version  | What `sovrium --version` prints                                                               |
| Operating system | The platform and processor, such as `linux x64` or `darwin arm64`                             |
| Install channel  | `Binary`, `Desktop app`, `Docker`, `Homebrew`, `Scoop`, or `Built from source`                |
| Database         | `SQLite`, or `PostgreSQL` when `DATABASE_URL` names a Postgres server                         |
| Steps            | An `Environment:` block repeating the install channel and database, for you to continue below |
| Logs             | The result of `sovrium validate`                                                              |

The database comes from the scheme of `DATABASE_URL`, never the address. `--open` opens the form in your browser; without one, over SSH or with `BROWSER=none`, the address is printed anyway.

:::details When no report is offered

- **The config does not validate.** The command shows the problem and exits 1. Fix it with `sovrium docs`; the problem may be gone.
- **The failure is yours to fix**: a refused config, a busy port, a missing required environment variable, a table dropped under a running app, a database unreachable or out of disk or connections. The message says what to do, and nothing is kept for `--last-error`.
- **A database file Sovrium cannot read as SQLite** is still offered a report.

:::

## Attach your configuration

```bash
sovrium report --config app.yaml
```

Without `--config`, the report only says whether your config validates. With it, the file is attached with secrets replaced by `[redacted]`:

- a value at a key naming a secret, password, token or API key;
- an `env` entry's `default`, unless it says `secret: false`;
- any value equal to a secret environment variable's value (`DATABASE_URL` and `DATABASE_READ_REPLICA_URLS` included), or holding an address with a password. Database addresses are removed whole, and their passwords of 8 characters or more wherever they appear, encoded or not.

`$env.NAME` references stay. The database and `seed/` are never read. Attach the smallest config that shows the problem: past 6,000 characters, the logs and then the longest field are cut with `…[truncated]`. Paste the rest into the form.

## Suggest a feature

```bash
sovrium report --feature config-option
sovrium report --feature engine-primitive
sovrium report --feature recipe
```

| Kind               | For                                                                          |
| ------------------ | ---------------------------------------------------------------------------- |
| `config-option`    | A new option on something the configuration already describes                |
| `engine-primitive` | A capability that cannot be built from what Sovrium already has              |
| `recipe`           | An app or a use case assembled from existing pieces, as a recipe or template |

## Report a vulnerability

```bash
sovrium report --security
```

```text
https://github.com/sovrium/sovrium/security/advisories/new
```

A vulnerability goes to the maintainers privately, never as a public issue. Nothing is filled in. `--security` overrides every other flag and attaches nothing.

## When Sovrium itself fails

When `start`, `build` or another command fails on an unexpected error, the message ends with a filled-in report: the facts above plus the error text, with secrets, your project path and home directory removed. Its title names where it failed, the kind of error, and a signature:

```text
build: DatabaseConnectionError [sig:3f9a1c07]
```

The same bug carries the same signature on every machine. Search every issue, open and closed, for it: the output prints the search address, such as `https://github.com/sovrium/sovrium/issues?q=is%3Aissue%20%22sig%3A3f9a1c07%22`. Add to an open match. A closed match fixed earlier means the bug is back: file it as a `regression`.

The report picks the kind `crash-or-data-loss` and a domain: `automations`, `migrations`, `api` or `cli`. The form may show them unselected, so the terminal names both; change either if it does not fit.

The last failure is kept, redacted, in `.sovrium/`. Print its address again with:

```bash
sovrium report --last-error
```

With nothing kept, it exits 1.

## A server error, by its request id

A server error carries a request id: in a `500` response, on an error page, or in the operator console. The server's log line names it with the signature. Where that server runs:

```bash
sovrium report --request-id 0e12a140-b07a-423d-a5ea-13d2ca76a734
```

It prints the report for that error under the `api` domain. For an error that is yours to fix, it prints the fix and exits 1, as it does for an id the server did not record.

Your app's users only ever see the request id. In the console, **Report on GitHub** sits beside a failed records grid, run history or stopped run; **Report a problem**, in the command palette's Help group, opens a blank report or the last kept error. An AI connected through `sovrium mcp` is pointed at the `sovrium-report-issue` skill.

## The same address, from the operator console

| Read                                          | Answers                                                                                                                                    |
| --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /api/admin/reports/requests/<requestId>` | `{ url }` for an internal error the server kept under that request id; `{ fix }` for one that is yours to fix                              |
| `GET /api/admin/reports/runs/<runId>`         | `{ url }` for an automation run that stopped on an internal error in Sovrium                                                               |
| `GET /api/admin/reports/installation`         | `{ url }`: the blank bug form with the version, the operating system, the install channel and the database, and no title, logs or app name |
| `GET /api/admin/reports/latest`               | `{ url, requestId }`: the most recent internal error the server kept, the same address the request read answers for that `requestId`       |

`fix` is one of `missing-env`, `invalid-env`, `database-schema-drift`, `database-unreachable` and `database-resources`. The address never carries the error message, trigger data, record data or names you chose. Nothing is sent. An AI connected through `sovrium mcp` with an admin key reads the same addresses.

:::details When these reads answer `404`

All four are admin only. They answer `404` for a caller who is not an admin, an unknown or malformed id, and a run that finished or failed on its own step. `latest` skips failures the operator can fix and answers `404` while no engine defect is kept.

:::
