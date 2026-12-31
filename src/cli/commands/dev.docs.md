# The Dev Session

> `sovrium dev` boots the app on a fresh copy of its seed data, with an account to sign in with printed in the terminal and shown on every page, and reloads it on every save.

Use when the person asks: "let me try my app", "open the app so I can click around", "start over with the sample data", "show me my change".

## Operation

No operation ships for this: the person's AI runs, in the project folder (the config is found as `sovrium start` finds it):

```console
$ sovrium dev
→ App: http://localhost:3000
→ Admin: http://localhost:3000/_admin/login
→ Open: http://localhost:3000/login (opened)
→ Sign in: admin@crm.local / sovrium-dev-password
→ Data: /home/me/crm/.sovrium/dev (fresh: admin created, seed loaded: 3 records in 0.4s)
→ Config: /home/me/crm/app.yaml
→ Status: /home/me/crm/.sovrium/dev/status.json
→ Next: edit the config, then read status.json (or `crm_config_status`) until `seq` advances
```

`Usage: sovrium dev [config] [options]`. `--no-open` opens nothing; `--as ines@crm.example` loads `seed/` as that account. The account, its password and the dev panel are in **The Dev Account and Dev Mode**.

## Each run

1. Checks the config. An invalid config stops here, and the previous session is untouched.
2. Starts fresh: `.sovrium/dev/` is deleted and recreated (database, uploads, search index, history). The project's own `.sovrium/` is never read or written.
3. Creates the dev account, when the app declares `auth`.
4. Loads `seed/`, giving every account in `seed/users.yaml` the dev password.
5. Boots with the watcher, as `sovrium start --watch` does, in dev mode.
6. Prints the session and opens the browser.

## The printed block

- Each value sits on its own labelled row, so an agent can read it. Above it, a header (`crm v1.0.0 (Sovrium v0.47.1)`) and checks (`✓ Mode: development`, `✓ Database: SQLite (./.sovrium/dev/database.db)`, `✓ Dev session: crm — Ctrl-C stops it`). Warnings (`⚠`) sit between the header and the checks; the `listening on` line is the only log line above the block.
- `Admin` shows when the app has `auth`; `Open` names the page opened, or why none was; `Data` says `fresh`, with the records a loaded seed created and how long it took, or `kept` (on PostgreSQL).
- Save the config: the watcher reloads and rewrites the status file with a higher `seq`. A refused edit leaves the app as it was and records the refusal there. Through the config MCP, read `<app>_config_status`. Sovrium runs no model: the agent is the person's own.

## Constraints

- The port is `3000`, or a free one when `3000` is taken and `PORT` is unset. Setting `PORT` makes a busy port an error. There is no `--port` flag.
- Over SSH, in a container, on CI, with `BROWSER=none` or on a Unix socket, nothing opens and the `Open` row prints the address.
- A second `sovrium dev` prints the running session (`✓ Already serving this project (PID 48211)`, its `App`, `Sign in` and `Status` rows) and exits 0, keeping its data: `⚠ Data kept — stop it (Ctrl-C, or SOVRIUM_DATA_DIR=.sovrium/dev sovrium stop) and run sovrium dev again for a fresh state`.
- A session left by a crash, or one that no longer answers, is replaced by a fresh one. Beside a `sovrium start` of the same project, the dev session uses another port and an `Also serving` row names the other.
- Ctrl-C or `SIGTERM` stops it. `sovrium stop` and `sovrium reload` need the dev directory: `SOVRIUM_DATA_DIR=.sovrium/dev sovrium stop`. `sovrium restart` relaunches without the watcher; run `sovrium dev` again instead.
- Use `sovrium start --watch` when data must survive between runs or others can reach the app, and `sovrium start` under a supervisor in production.

## Prove it live

Open the `App` row's address and sign in with the `Sign in` row; after a save, `status.json` shows a higher `seq`.
