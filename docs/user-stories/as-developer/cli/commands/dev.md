# `sovrium dev` — The Development Loop in One Command

> **Feature Area**: CLI - Development loop
> **Command**: `sovrium dev [config] [--no-open] [--publicDir <path>]`
> **Source**: `src/cli/commands/dev.ts`
> **E2E Specs**: `specs/cli/commands/dev.spec.ts`
> **Related**: [Dev mode notice](dev-notice.md) (`US-CLI-COMMANDS-DEV-NOTICE`), [`sovrium start`](start.md), [`sovrium seed`](seed.md), [`sovrium admin`](admin.md)

---

## US-CLI-COMMANDS-DEV: `sovrium dev` boots a fresh, seeded, signed-in-ready app

**As a** developer editing a Sovrium config, or the AI agent editing it with me,
**I want to** run one command that boots the app on a fresh copy of its seed data, with an account I can sign in with shown on screen and in the terminal, reloading on every save,
**so that** I (or the agent, through a browser MCP) can open the printed URL, sign in, and verify each change against known data — without assembling `admin create`, `seed` and `start --watch` by hand, and without touching the project's real data.

### Why a verb, and what it never does

`start --watch` reloads on save. A development session also needs the rest of the ritual: a known starting state, an account to sign in with, and a way for an agent to know where everything is. `sovrium dev` assembles that from existing pieces and adds no new mutation surface:

- It is a **CLI verb that boots the existing watcher** — not an MCP tool, and the MCP server never spawns it.
- It runs **no model and holds no AI key**. The agent is the user's own; `dev` only gives it a predictable app to look at.
- It owns **one directory, `.sovrium/dev/`**, and never touches the project's own `.sovrium/` (the data `sovrium start` uses).

### Behavior

#### Arguments

| Argument              | Default    | Meaning                                                                                               |
| --------------------- | ---------- | ----------------------------------------------------------------------------------------------------- |
| `config`              | discovered | Path to the app config. Discovery is `start`'s: `app.yaml` → `app.yml` → `app.ts`                     |
| `--no-open`           | off        | Do not open the browser. Without it, `dev` opens the sign-in page (or the home page)                  |
| `--publicDir`         | `public/`  | As for `start`                                                                                        |
| `--external-database` | off        | Accept a `DATABASE_URL` database. Without it, `dev` refuses one, since it would create accounts there |

There is **no `--port` flag**: the port follows `start`'s rule (3000, or a free port when 3000 is busy and `PORT` is unset; strict under `PORT`, `SOVRIUM_STRICT_PORT` or a systemd `INVOCATION_ID`).

#### What one run does, in order

1. **`--help`** prints the usage and returns, creating nothing.
2. Points the data dir **and** the lock dir at `<project>/.sovrium/dev/` and turns dev mode on, before anything else is loaded.
3. **Probes the dev lock.** A live dev session for this project → it attaches: prints the session (from `dev-session.json` and `status.json`), exits 0, and deletes nothing. A dead lock is stale and does not count. Independently, a live `sovrium start` on the project's own `.sovrium/lock` adds an `Also serving:` row.
4. **Validates the config.** A refusal exits 1 with nothing changed, so a config broken mid-edit never wipes the previous state.
5. **Fresh state.** With no `DATABASE_URL` (SQLite), `.sovrium/dev/` is removed and recreated. With `DATABASE_URL` set, `dev` refuses unless `--external-database` says the database is meant, and then, when the app declares `auth`, also unless `SOVRIUM_DEV_PASSWORD` names a password: a `.env` holding a production address would otherwise gain an admin whose password is printed in the manual. An app without `auth` creates no account, so it needs no password (CLI-COMMANDS-DEV-021). Both refusals exit 1 before anything is created. Accepted, nothing is deleted — never a `DROP` — and the next steps still run, so the database keeps its rows and gains the dev admin with that password.
6. **The dev admin**, when the app declares `auth`: `admin@<app-name>.local` with the password `sovrium-dev-password`, created through `sovrium admin create` in a child process. `SOVRIUM_DEV_PASSWORD` in the environment (a project `.env.local`, say) overrides the password; one shorter than the app's minimum is refused before anything is wiped, naming the override.
7. **The seed**, when a `seed/` folder sits beside the config: `sovrium seed` in a child process, in its default `if-empty` mode, every seeded account taking the dev password. On a fresh SQLite file that is the full load. A failed seed prints a `⚠` row and the app boots without seed data. The `Data` row then says how many records the seed wrote and how long it took (CLI-COMMANDS-DEV-024), so a slow boot shows where its time went.
8. **Dev mode's variables**, every one of them, an ambient value winning key by key: `SOVRIUM_DEV_MODE=on`, `SOVRIUM_DEV_NAME` = the app's name, `SOVRIUM_DEV_URL` = the manual's article on the dev session, and — when the app declares `auth` — `SOVRIUM_DEV_EMAIL` / `SOVRIUM_DEV_PASSWORD` = the dev pair. `AUTH_ADMIN_*` are never set. An empty value counts as unset.
9. **Boots** the server with the watcher on, exactly as `start --watch`, except that the start banner is not printed on its own: it is held back and merged into the session block.
10. **Prints the session block**, writes `.sovrium/dev/dev-session.json` (mode 0600), and opens the browser unless told not to or headless.

#### The session block

`sovrium dev` prints ONE startup block, the boot summary and the session merged (CLI-COMMANDS-DEV-023). It reads, top to bottom: the identity header (`<app> v<version> (Sovrium v<version>)` and the app's description), the `⚠` warnings (the boot's and the session's), the `✓` checks ending with `✓ Server ready in …`, `✓ Watching <config> and N linked files for changes` and `✓ Dev session: …`, then the `→` rows below, each address printed once. The start banner's own footer (`→ <url>`, `→ Admin console: …`) and its `✓ Admin: <email>` check are not printed, since `→ App:`, `→ Admin:` and `→ Sign in:` say the same, and the watcher has no `[watch] Watching` journal line of its own. The one timestamped journal line every boot prints, `[server] listening on <url>`, stays above the block, in the log stream supervisors, agents and readiness probes read; a housekeeping line joins it only when it is about this app (the hourly maintenance minute when the app has hourly jobs, a sweep that deleted something or failed), and nothing is printed between the header and the `→ Next:` row (CLI-COMMANDS-DEV-027). `sovrium start`, with or without `--watch`, keeps its own banner.

| Row               | Shown                 | Example                                                                                                                                                             |
| ----------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `✓ Watching`      | always                | `<project>/app.yaml and 12 linked files for changes`                                                                                                                |
| `✓ Dev session:`  | always                | `crm — Ctrl-C stops it`                                                                                                                                             |
| `→ App:`          | always                | `http://localhost:3000`                                                                                                                                             |
| `→ Admin:`        | the app has `auth`    | `http://localhost:3000/_admin/login`                                                                                                                                |
| `→ Open:`         | always                | `http://localhost:3000/login (opened)`, `(not opened: --no-open)`, `(not opened: headless)`                                                                         |
| `→ Sign in:`      | the app has `auth`    | `admin@crm.local / sovrium-dev-password`                                                                                                                            |
| `→ Data:`         | always                | `<project>/.sovrium/dev (fresh: admin created, seed loaded: 3,130 records in 1.4s)`, `(fresh: no seed/ folder)`, `(kept: DATABASE_URL is set, empty tables seeded)` |
| `→ Config:`       | always                | the config's absolute path                                                                                                                                          |
| `→ Status:`       | always                | `<project>/.sovrium/dev/status.json`                                                                                                                                |
| `→ Next:`         | always                | edit the config, then read `status.json` (or the config MCP's `<app>_config_status`) until `seq` advances                                                           |
| `→ Also serving:` | a `start` is live     | `sovrium start on port 3001 (PID n), data in .sovrium/ — a separate database`                                                                                       |
| `⚠ DATABASE_URL…` | `DATABASE_URL` is set | dev did not reset this database; `sovrium seed --mode replace` resets the seeded tables                                                                             |

The `Open:` URL is the sign-in page when the app declares `auth` and its pages declare that path, else the app's root. The attach block repeats `App`, `Sign in` (from `dev-session.json`), `Config`, `Status` with its state and `seq`, and adds `⚠ Data kept — stop it and run sovrium dev again for a fresh state`.

**The seed's cost is on the `Data` row** (CLI-COMMANDS-DEV-024). `✓ Server ready in …` times the server alone, after the seed has finished, so it says nothing of a large `seed/` folder. When the seed loads on a fresh dev data dir, the row reads `seed loaded: <n> records in <duration>`: `<n>` is the sum of the rows the seed report says each table created (accounts from `users.yaml` are not records), grouped by thousands (`3,130`), `record` when there is one; the duration is the wall time of the seed's child process, in `ms` under a second and in seconds with one decimal from a second up (`850ms`, `1.4s`). It is a reading, never a promise: no spec bounds it. The `kept` row of an external database carries no count.

#### A quiet journal

A session prints what the developer can act on, and nothing about machinery the app does not use (CLI-COMMANDS-DEV-027). On an app that declares no forms with `saveAndResume`, no `automations` and no `auth`, the only line above the block is `[server] listening on <url>`, and nothing more is printed while the session idles:

- **A sweep that deleted nothing prints nothing**, at any log level, `NODE_ENV=development` included. One line when it deleted something, one when it failed. The sweeps still run.
- **The `[scheduler] hourly maintenance runs at minute N` line** is printed only when the app has hourly jobs to run (a form with `saveAndResume`, `automations`, `auth`), naming only those.
- **The `[seo] BASE_URL is not set` warning is never printed in a dev session**: it is advice about a deployment, a dev session is never crawled, and `BASE_URL` has no right value on a developer's machine. `sovrium start` keeps it, as a `⚠` row of its banner.
- **`[server] listening on <url>` is kept**, once, above the block: it is the readiness record a probe or an agent tailing the session parses, and the block has no bare URL row to fall back to.

#### Stopping it

Ctrl-C, or SIGTERM from a supervisor. `sovrium stop`, `reload` and `restart` read the project's own `.sovrium/`, so they find nothing: point them at the dev directory with `SOVRIUM_DATA_DIR=.sovrium/dev`.

### Example Invocations

```bash
# The development loop: fresh seed, dev admin, browser on the sign-in page
sovrium dev

# The same, for an agent in a terminal with no browser
sovrium dev --no-open

# A project that pins its own dev password sets SOVRIUM_DEV_PASSWORD in .env.local
sovrium dev

# Stop it from another shell
SOVRIUM_DATA_DIR=.sovrium/dev sovrium stop
```

### Acceptance Criteria

| Spec ID                     | Criterion                                                                                                                                                                                                                                                                                                                          | Status |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-COMMANDS-DEV-001        | `sovrium dev` with no argument discovers the config, boots it with the watcher on, and keeps its lock in `.sovrium/dev/`, not in the project's `.sovrium/`                                                                                                                                                                         | ✅     |
| CLI-COMMANDS-DEV-002        | The session block names the session, the app and console URLs on the served port, the config and status file by absolute path, and a next step naming `status.json` and the config MCP's status tool; `status.json` says `serving`                                                                                                 | ✅     |
| CLI-COMMANDS-DEV-003        | A second `sovrium dev` while one is live exits 0 with the same URL and the sign-in pair, says the data was kept, and leaves the live instance, its database file and the files in its data dir as they were                                                                                                                        | ✅     |
| CLI-COMMANDS-DEV-004        | A dev lock left by a dead process is stale: the run boots a new session and the lock names the live process                                                                                                                                                                                                                        | ✅     |
| CLI-COMMANDS-DEV-026        | A dev lock whose process is alive but does not serve its port (a half-exited session, a recycled pid) is stale too: the run boots a new session instead of saying `Already serving`, the lock and `status.json` name it, and the process the lock named is left alone                                                              | ✅     |
| CLI-COMMANDS-DEV-005        | Saving an edit to the config reloads the server, advances `seq` in `status.json`, and the edit is served                                                                                                                                                                                                                           | ✅     |
| CLI-COMMANDS-DEV-006        | By default the browser is asked to open the sign-in page on the served port and the `Open:` row says `opened`; `--no-open` opens nothing and says so; with no browser available (`BROWSER=none`) the row says `headless`                                                                                                           | ✅     |
| CLI-COMMANDS-DEV-007        | `sovrium dev --help` prints its usage, naming `--no-open`, exits 0, and creates no data dir and no lock                                                                                                                                                                                                                            | ✅     |
| CLI-COMMANDS-DEV-008        | SIGTERM stops a dev session cleanly and releases its lock; plain `sovrium stop` reports that no server is running; `sovrium stop` pointed at `.sovrium/dev` stops it                                                                                                                                                               | ✅     |
| CLI-COMMANDS-DEV-009        | An app without `auth` boots with no account created, no `Sign in` and no `Admin` row, the dev panel on its pages without credentials, and the home page as the URL to open                                                                                                                                                         | ✅     |
| CLI-COMMANDS-DEV-010        | Every run starts from a fresh dev data dir: what an earlier run added (records, files) is gone and the seed is back; the project's own `.sovrium/` holds no lock and no database                                                                                                                                                   | ✅     |
| CLI-COMMANDS-DEV-011        | The printed pair signs in through the API, and an account from `seed/users.yaml` signs in with the same password                                                                                                                                                                                                                   | ✅     |
| CLI-COMMANDS-DEV-012        | The sign-in page carries the dev panel's prefill button holding the printed email and password                                                                                                                                                                                                                                     | ✅     |
| CLI-COMMANDS-DEV-013        | Without a `seed/` folder the run boots, the `Data` row says `no seed/ folder`, and the dev admin still signs in                                                                                                                                                                                                                    | ✅     |
| CLI-COMMANDS-DEV-014        | Beside a live `sovrium start` on the same project, `sovrium dev` boots on another port with its own database, names the other instance in an `Also serving` row, and both answer                                                                                                                                                   | ✅     |
| CLI-COMMANDS-DEV-015        | With `DATABASE_URL` set and no `--external-database`, `dev` exits 1 naming the variable and the flag, prints no sign-in pair, and creates nothing in that database                                                                                                                                                                 | ✅     |
| CLI-COMMANDS-DEV-016        | An invalid config exits 1 with the validation refusal and leaves the previous dev data dir byte-identical                                                                                                                                                                                                                          | ✅     |
| CLI-COMMANDS-DEV-017        | An ambient `SOVRIUM_DEV_PASSWORD` is the password printed, the one the dev admin and the seeded accounts sign in with, and the default no longer works                                                                                                                                                                             | ✅     |
| CLI-COMMANDS-DEV-018        | Every run turns dev mode on with each `SOVRIUM_DEV_*` set: the panel is titled with the app's name and links to the public manual; an ambient name or link wins over the prefill, key by key                                                                                                                                       | ✅     |
| CLI-COMMANDS-DEV-019        | With `--external-database` and no `SOVRIUM_DEV_PASSWORD`, `dev` exits 1 naming the variable on an app with `auth`, and creates nothing in that database                                                                                                                                                                            | ✅     |
| CLI-COMMANDS-DEV-020        | With `--external-database` and `SOVRIUM_DEV_PASSWORD`, the database is kept and only its empty tables are seeded: the `Data` row says `kept`, a warning says how to reset, existing rows survive, and the dev admin and the seeded accounts sign in with that password and never with the default one                              | ✅     |
| CLI-COMMANDS-DEV-021        | With `--external-database` and no `SOVRIUM_DEV_PASSWORD`, an app without `auth` boots and serves anyway, printing no password and no sign-in pair, since no account takes one; an app with `auth` is still refused (CLI-COMMANDS-DEV-019)                                                                                          | ✅     |
| CLI-COMMANDS-DEV-023        | A booted session prints one startup block: the identity header once, the boot checks then `✓ Watching <config>` and `✓ Dev session`, then the `→` rows, with no journal line in between; the app address, the console address and the dev account each appear once; `[server] listening on` is still printed once, above the block | ✅     |
| CLI-COMMANDS-DEV-REGRESSION | Full loop: help, first boot with the browser, sign in, the prefill pair, save and reload, a second run attaches, stop; a fresh second boot with the project's password and name; an invalid config refused; no auth and a stale lock; beside a live `start` without seed; Postgres kept                                            | ✅     |
| CLI-COMMANDS-DEV-022        | `sovrium dev --as <email>` loads `seed/` as that account, so every seeded row that names no author of its own is hers                                                                                                                                                                                                              | ✅     |
| CLI-COMMANDS-DEV-024        | On a fresh dev data dir with a `seed/` folder, the `Data` row says how many records the seed wrote and how long it took (`seed loaded: 3 records in 0.4s`): the count is the sum of the rows the seed report says it created, and the duration carries a unit                                                                      | ✅     |
| CLI-COMMANDS-DEV-025        | In an app named `@acme/crm`, the `Next` row names the status tool as an AI client lists it, `acme_crm_config_status`, never `@acme/crm_config_status`                                                                                                                                                                              | ✅     |
| CLI-COMMANDS-DEV-027        | In a site-only app in two languages (no `saveAndResume` form, no `automations`, no `auth`) with no `BASE_URL`, the only journal line a session prints before its block is `[server] listening on <url>`: with `NODE_ENV=development` set there is still no sweep line, no `[scheduler]` line and no `[seo]` warning                | ✅     |
| CLI-COMMANDS-DEV-028        | An app people sign in to, served on an address other than loopback (`SOVRIUM_BIND_HOST=0.0.0.0`) with no `SOVRIUM_DEV_PASSWORD`, is refused before anything is created or listened on, naming the variable and never printing the published password; with a password of its own it starts and only that password signs in         | ✅     |
| CLI-COMMANDS-DEV-030        | An app people sign in to, served through a Unix socket (`SOVRIUM_LISTEN_UNIX`), a declared proxy (`TRUSTED_PROXY_HOPS=1`) or a `BASE_URL` other machines use, with no `SOVRIUM_DEV_PASSWORD`, is refused before anything is created, naming the variable read, never printing the published password; a loopback `BASE_URL` starts | ✅     |
| CLI-COMMANDS-DEV-031        | An app people sign in to, with no `SOVRIUM_DEV_PASSWORD`, is refused before anything is created when `BASE_URL` cannot be read as an address or `SOVRIUM_BASE_URL` names one other machines use, naming the variable and never a user name or password the address carries; a loopback `SOVRIUM_BASE_URL` starts                   | ✅     |
| CLI-COMMANDS-DEV-032        | Served off loopback with no `BASE_URL`, an app people sign in to prints, as the address to open, one that signs in on that computer (`http://localhost:<port>`), never `http://0.0.0.0:<port>`, and names that another device signs in at the `https` address set as `BASE_URL`                                                    | [ ]    |

### Served to other machines (`-028`, `-030`, `-031`, DEC-1944, DEC-1951, DEC-1953)

The development password is printed in the manual, so an app people sign in to takes a password of
the developer's own (`SOVRIUM_DEV_PASSWORD`) whenever the session is not the developer's alone: a
bind address off loopback, a Unix socket a proxy can publish, a declared proxy, or a `BASE_URL`
or `SOVRIUM_BASE_URL` whose host is not loopback or that the command cannot read as an address.
The refusal comes before anything is created, names the variable it read, never prints the
published password, and names a public address without the user name or password it carries. An app nobody signs in to starts on any of these.

Off loopback with no `BASE_URL`, the app's own origin is `https` on its host, so a sign-in from a page at `http://127.0.0.1:<port>`, at the printed `http://0.0.0.0:<port>` or at a network address over `http` is refused as another origin, while `http://localhost:<port>` on that computer signs in (DEC-2014). `-032`, not written yet, makes the printed address one that signs in.

### Seeding as an account (`-022`, DEC-1370)

`sovrium dev --as <email>` hands the flag to the seed the session runs, exactly as `sovrium seed --as` takes it: every seeded row that names no author of its own is written as that account, which must exist once `seed/users.yaml` has run. A row that names its author (`created_by: '@user:<email>'`, `US-CLI-SEEDING-DATA-RECORD-AUTHORS`) keeps it. An email naming no account stops the session before it serves, with the seed's own refusal.

### Implementation Notes

- **Set the environment before loading the server.** The dev panel's configuration is captured once, when the render tree loads, so `dev.ts` assigns `SOVRIUM_DATA_DIR`, `SOVRIUM_LOCK_DIR` and every `SOVRIUM_DEV_*` before it dynamically imports `start`, and statically imports only the lock, status and data-dir readers, the CLI output helpers, the browser launcher and its own `dev-session.ts`.
- **`admin create` and `seed` run as child processes of the same binary** (the `restart` argv rule), never in-process, and the password reaches `admin create` on its standard input (`--password-stdin`), never on its command line, which any user of the machine can read in the process list: `seed` ends with `process.exit`, and it must never run beside the live SQLite writer. Both finish before the server starts.
- **Reuse `start` whole.** `handleStartCommand` returns the started session (server URL, port, config) so `dev` can print after it; the lock refusal, stale-lock cleanup, strict-port probe and `[watch]` loop stay `start`'s.
- **`:memory:` cannot stand in for Postgres** in CLI-COMMANDS-DEV-020: `admin create` and `seed` are separate processes, each of which would get its own in-memory database the server never sees. The spec uses the suite's Postgres.
- **The session file over a recompute.** The attach branch runs before any config is decoded and the app's name may have changed since, so the block repeats what `dev-session.json` recorded.
- **Limits**: `status.json` does not record whether the instance watches, so the attach block cannot say; `<app>_config_status`, `reload` and `stop` read `.sovrium/`, not `.sovrium/dev/`.

### Implementation References

- Command handler: `src/cli/commands/dev.ts`; pure helpers: `src/cli/runtime/dev-session.ts`; help: `src/cli/runtime/dev-help.ts`
- Dispatch: `src/cli/index.ts` (`persistentCommands.dev`, `HELP_TEXT`), `src/cli/runtime/flag-vocabulary.ts` (`--no-open`), `src/cli/runtime/command-help.ts`
- Server reuse: `src/cli/commands/start.ts` (`handleStartCommand`), `src/infrastructure/server/lock-file.ts`, `src/infrastructure/server/status-file.ts`
- Boot warning: `src/infrastructure/server/dev-mode-phases.ts`
- Manual: `src/cli/commands/dev.docs.md`, `src/docs/sections/cli-api.ts`

---

## Regression Tests

| Spec ID                       | Workflow                                                                                                                                                                                                                                                                                                         | Status |
| ----------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| `CLI-COMMANDS-DEV-REGRESSION` | Help, first boot opening the browser, sign in, prefill pair, save and reload, attach, stop; a fresh boot with the project's password and name, SIGTERM; an invalid config refused; no auth and a stale lock; beside a live `start` without seed; an external Postgres refused until meant, then kept across runs | ✅     |

---

## Coverage Summary

| User Story          | Title                                                    | Spec Count               | Status  |
| ------------------- | -------------------------------------------------------- | ------------------------ | ------- |
| US-CLI-COMMANDS-DEV | `sovrium dev` boots a fresh, seeded, signed-in-ready app | 31 @spec + 1 @regression | Partial |
| **Total**           |                                                          | **32 tests**             |         |
