# The Dev Session

> `sovrium dev` boots your app on a fresh copy of its seed data, with an account to sign in with printed in the terminal and shown on every page, and reloads it on every save. One command, so you (or the AI agent working beside you) can open the printed address, sign in, and check each change against data you know.

Run it in the project directory. It finds the config as `sovrium start` does, starts from fresh seed data, and opens the sign-in page.

```text
Usage: sovrium dev [config] [options]
```

```text
sovrium dev              # fresh data, the sign-in page opens in your browser
sovrium dev --no-open    # the same, without opening anything
sovrium dev --as ines@crm.example   # seed/ loaded as that account
```

Each run:

1. **Checks the config.** An invalid config stops here, and the previous session is untouched.
2. **Starts fresh.** `.sovrium/dev/` is deleted and recreated: database, uploads, search index, history.
3. **Creates the dev account**, when the app declares `auth`.
4. **Loads `seed/`**, giving every account in `seed/users.yaml` the dev password.
5. **Boots with the watcher**, as `sovrium start --watch` does, in dev mode.
6. **Prints the session** and opens the browser.

Your project's own `.sovrium/` is never read or written.

## What it prints

```text
09:41:07 [server] listening on http://localhost:3000

crm v1.0.0 (Sovrium v0.47.1)

✓ Mode: development
✓ Database: SQLite (./.sovrium/dev/database.db)
✓ Server ready in 522ms
✓ Watching /home/me/crm/app.yaml for changes
✓ Dev session: crm — Ctrl-C stops it

→ App: http://localhost:3000
→ Admin: http://localhost:3000/_admin/login
→ Open: http://localhost:3000/login (opened)
→ Sign in: admin@crm.local / sovrium-dev-password
→ Data: /home/me/crm/.sovrium/dev (fresh: admin created, seed loaded: 3 records in 0.4s)
→ Config: /home/me/crm/app.yaml
→ Status: /home/me/crm/.sovrium/dev/status.json
→ Next: edit the config, then read status.json (or `crm_config_status`) until `seq` advances
```

| Row       | What it tells you                                                                                                                                                                           |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `App`     | The address the app answers on                                                                                                                                                              |
| `Admin`   | The operator console's sign-in, when the app has `auth`                                                                                                                                     |
| `Open`    | The page opened in your browser, or why none was                                                                                                                                            |
| `Sign in` | The account to sign in with, when the app declares `auth`                                                                                                                                   |
| `Data`    | The dev data directory, and what was done to it: `fresh` with or without a seed (a loaded seed states the records it created and how long it took), or `kept` (see **On PostgreSQL** below) |
| `Config`  | The file the watcher reloads on                                                                                                                                                             |
| `Status`  | The status file the server rewrites after every reload                                                                                                                                      |
| `Next`    | How to know an edit was applied                                                                                                                                                             |

Each value sits on its own labelled row, so an agent can read it. Warnings (`⚠`) appear between the header and the checks. The `listening on` line is the only log line above the block.

## The account

With `auth`, `sovrium dev` creates an admin named after the app (`admin@crm.local` for `crm`) with the password `sovrium-dev-password`. Every account in `seed/users.yaml` gets the same password. Without `auth`, there is no account and the browser opens the home page.

`--as <email>` seeds as that account, as `sovrium seed --as` does. The account must exist once `seed/users.yaml` has run.

Set `SOVRIUM_DEV_PASSWORD`, for example in `.env.local`, to use another password. It reaches the account through standard input, never the command line. A password shorter than the app's minimum is refused before anything is deleted.

## Dev mode

Every page shows a small panel at the bottom-left: development mode, disposable data, and the account to use. On the sign-in page, **Fill sign-in form** fills in the email and password without submitting.

`sovrium dev` sets these variables; a value already in the environment wins:

| Variable               | Set by `sovrium dev` to                                  |
| ---------------------- | -------------------------------------------------------- |
| `SOVRIUM_DEV_MODE`     | `on`                                                     |
| `SOVRIUM_DEV_NAME`     | the app's name                                           |
| `SOVRIUM_DEV_URL`      | the manual's page on Sovrium's website                   |
| `SOVRIUM_DEV_EMAIL`    | the dev account's email, when the app declares `auth`    |
| `SOVRIUM_DEV_PASSWORD` | the dev account's password, when the app declares `auth` |

The panel never shows `AUTH_ADMIN_EMAIL` or `AUTH_ADMIN_PASSWORD`. **Env Vars: Services** covers dev mode without `sovrium dev`.

:::details Dev mode on a public address

When the public origin (the host of `BASE_URL`, else the bind address) is not loopback, the banner warns that every visitor sees the account:

```text
⚠ Dev mode is on while the public origin is app.example.com — the sign-in page shows admin@crm.local to every visitor; unset SOVRIUM_DEV_MODE before launch
```

For a deliberate public demo, set `SOVRIUM_DEV_PUBLIC=on`. The warning goes away and the site stays out of search engines: `X-Robots-Tag: noindex`, a `noindex` meta, and a `/robots.txt` that disallows everything. It does nothing unless `SOVRIUM_DEV_MODE` is on.

:::

## Already running

A second `sovrium dev` prints the running session and exits 0, keeping its data:

```text
✓ Already serving this project (PID 48211)
→ App: http://localhost:3000
→ Sign in: admin@crm.local / sovrium-dev-password
→ Status: /home/me/crm/.sovrium/dev/status.json — serving, seq 4
⚠ Data kept — stop it (Ctrl-C, or SOVRIUM_DATA_DIR=.sovrium/dev sovrium stop) and run sovrium dev again for a fresh state
```

An agent can run it whenever it needs the address. A session left by a crash, or one that no longer answers (a closed terminal that never let it exit), is replaced: the run starts a fresh session. Beside a `sovrium start` of the same project, the dev session uses another port and an `Also serving` row names the other.

## Port and browser

The port is `3000`, or a free one when `3000` is taken and `PORT` is unset. Setting `PORT` makes a busy port an error. There is no `--port` flag.

`--no-open` opens nothing. Over SSH, in a container, on CI, with `BROWSER=none` or on a Unix socket, nothing opens and the `Open` row prints the address.

## The editing loop

Save the config. The watcher reloads and rewrites the status file with a higher `seq`. A refused edit leaves the app as it was and records the refusal there. Through the config MCP, read `<app>_config_status`. Sovrium runs no model: the agent is your own.

## On PostgreSQL

With `DATABASE_URL` set, `sovrium dev` refuses to start unless you pass `--external-database`. With `auth`, it also needs `SOVRIUM_DEV_PASSWORD`; the default password is never used there. Each refusal exits 1 before touching the database.

```bash
SOVRIUM_DEV_PASSWORD='<generate-a-password>' sovrium dev --external-database
```

It then drops nothing: it keeps the database, creates the dev account if missing, and seeds only empty tables. The `Data` row says `kept`:

```text
⚠ DATABASE_URL is set — dev did not reset this database (only empty tables were seeded); `sovrium seed --mode replace` resets the seeded tables; set SOVRIUM_ENCRYPTION_KEY so dev and start read one key
```

## Stopping it

Ctrl-C or `SIGTERM` stops the session. `sovrium stop` and `sovrium reload` need the dev directory:

```text
SOVRIUM_DATA_DIR=.sovrium/dev sovrium stop
```

`sovrium restart` relaunches without the watcher; run `sovrium dev` again instead.

Use `sovrium start --watch` when data must survive between runs or others can reach the app, and `sovrium start` under a supervisor in production.
