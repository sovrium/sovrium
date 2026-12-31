# Reporting a Problem

> `sovrium report` prints the address of a new issue on the Sovrium repository with the facts maintainers need already filled in or, for a vulnerability, the address of the private advisory form. It never submits anything and never makes a network request.

Use when the person asks: "report this bug to Sovrium", "I think I found a security hole", "ask Sovrium for a new feature", "send them my config so they can reproduce it".

## Operation

No operation ships for this: the person's AI runs, in the project folder, then the person reads the address, describes the problem, and submits it themselves. Nothing leaves the machine until then.

```bash
sovrium report                           # a bug: one line, the form's address
sovrium report --config app.yaml         # attach the config, secrets redacted
sovrium report --feature config-option   # or engine-primitive, or recipe
sovrium report --security                # a vulnerability, privately
```

`Usage: sovrium report [--config <path>] [--feature <config-option|engine-primitive|recipe>] [--security] [--last-error] [--request-id <id>] [--open]`. A crash's report, `--last-error` and `--request-id` are in **Reporting a Crash**.

## What the bug form holds

- Sovrium version (what `sovrium --version` prints), operating system (`linux x64`, `darwin arm64`), install channel (`Binary`, `Desktop app`, `Docker`, `Homebrew`, `Scoop`, or `Built from source`), database (`SQLite`, or `PostgreSQL` when `DATABASE_URL` names a Postgres server).
- Steps: an `Environment:` block repeating the install channel and database, for you to continue below. Logs: the result of `sovrium validate`.
- The database comes from the scheme of `DATABASE_URL`, never the address. `--open` opens the form in your browser; without one, over SSH or with `BROWSER=none`, the address is printed anyway.
- `--feature` kinds: `config-option`, a new option on something the configuration already describes; `engine-primitive`, a capability that cannot be built from what Sovrium already has; `recipe`, an app or a use case assembled from existing pieces, as a recipe or template.
- `--security` prints `https://github.com/sovrium/sovrium/security/advisories/new`. A vulnerability goes to the maintainers privately, never as a public issue. Nothing is filled in; `--security` overrides every other flag and attaches nothing.

## Constraints on `--config`

- Without `--config`, the report only says whether your config validates. With it, the file is attached with secrets replaced by `[redacted]`: a value at a key naming a secret, password, token or API key; an `env` entry's `default`, unless it says `secret: false`; any value equal to a secret environment variable's value (`DATABASE_URL` and `DATABASE_READ_REPLICA_URLS` included), or holding an address with a password.
- Database addresses are removed whole, and their passwords of 8 characters or more wherever they appear, encoded or not. `$env.NAME` references stay. The database and `seed/` are never read.
- Attach the smallest config that shows the problem: past 6,000 characters, the logs and then the longest field are cut with `…[truncated]`. Paste the rest into the form.

## Constraints

- The config does not validate: no report; the command shows the problem and exits 1. Fix it with `sovrium docs`; the problem may be gone.
- The failure is yours to fix (a refused config, a busy port, a missing required environment variable, a table dropped under a running app, a database unreachable or out of disk or connections): no report. The message says what to do, and nothing is kept for `--last-error`.
- A database file Sovrium cannot read as SQLite is still offered a report.

## Prove it live

`sovrium report` prints one address starting `https://github.com/sovrium/sovrium/issues/new`, with the version `sovrium --version` prints in it.
