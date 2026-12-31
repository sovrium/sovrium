# E2E scope: detail

The long form of `.claude/rules/e2e-scope.md`, read on demand. The rule holds who runs which E2E
command and the "Never" list, and is loaded in every session; this file holds the mechanics.
Moved here from the rule on 2026-12-04 (harness-context programme).

## Why

Founder ruling, 2026-09-29. The `@regression` tier is about a thousand spec files, and a full sweep
ties up a shared machine for an hour running specs a change cannot reach. So E2E runs are scoped to
the change: one file while iterating, the touched domain(s) at the end, the full suite only at
release. CI runs the full suite, in ten shards, on every change that can reach it
(`.github/workflows/ci.yml`, calling Playwright directly).

## Domains

A domain is a directory under `specs/`, written without the prefix (`tables`, `tables/views`,
`pages/layout`). `test:e2e:domain` expands it to `specs/<dir> --grep=@regression` and refuses any
directory holding more than 60 `@regression` spec files, listing its subdirectories with their
counts (read them there; several top-level domains are over the cap). Arguments after `--` go to
Playwright: `bun test:e2e:domain theming -- --list` shows what would run.

**Picking the domain.** `bun test:e2e:domain --suggest [--base <branch>]` prints the directories the
current change maps to (the Smart E2E mapping, `scripts/lib/e2e-selection.ts`) and the commands to
run them; `bun run gates:lane` ends with the same suggestion as a `TOUCHED DOMAINS:` line. Read it as
a starting set: a change to shared render or CSS code also reaches the `pages/*` subdirectories that
draw through it. A change to docs, specs' prose or tooling no spec exercises runs nothing.

**A shared spec helper selects nothing, with a few exceptions.** A `.ts` file under `specs/` that is
neither a spec nor part of the harness (`specs/fixtures/`, `specs/global-*.ts`) is outside the mapping:
a change to `specs/helpers/project-notes.ts` alone suggests no domain and runs no spec, though some
two hundred specs reach it. Name those domains yourself, from `rg -l '<helper name>' specs`. The
exceptions, since 2026-12-24, are the helpers the specs of customer organisations share
(`specs/tables/permissions/_organization-*.ts`, `specs/helpers/two-organizations.ts`,
`specs/authentication/_organizations.ts`, `specs/pages/organizations/_larkfield.ts`,
`specs/admin/organizations/_joiners-office.ts`): rows of `scripts/lib/effect/spec-mapping-slug-tiers.ts` select
the specs that import them, and its test fails when one is missing. The door registries
(`organization-doors.ts`, `row-level-doors.ts`) run in no spec; their censuses read them.

## Enforcement

`scripts/dev/e2e-run.ts`, the wrapper behind every `test:e2e*` script:

- exits **2** on a run naming no `specs/` path, unless `SOVRIUM_FULL_REGRESSION=1` is set;
- exits **2** on a sweep outside `test:e2e:domain` (since 2026-11-24): a `specs/` positional that is
  not a spec file (a directory, or a prefix Playwright reads as a regular expression), or more than
  60 spec files, printing the `test:e2e:domain` commands to run instead;
- exempts `@packaging`, `--ui`, `--list` and `--help` from both refusals;
- exits **2** on a `test:e2e:domain` sweep holding a `@regression` spec that calls
  `compiledBinaryFreshness()` while `./sovrium` is not built from the tree at HEAD (since
  2026-12-09, `scripts/dev/e2e-binary-gate.ts`), naming `bun run build:binary`. A domain with no
  such spec never hashes the build inputs; the `@packaging` tier is left to the global setup, which
  rebuilds for it; `SOVRIUM_SKIP_BINARY_BUILD=1` sweeps anyway.

Calling Playwright directly bypasses the wrapper. Since 2026-12-04 the `PreToolUse` hook
`scripts/hooks/enforce-e2e-scope.ts` denies it (`bunx`, `npx`, `bun x`, `bun --bun` or
`node_modules/.bin/playwright test`), and denies any command that SETS `SOVRIUM_FULL_REGRESSION`,
unless the hook payload's `agent_type` is `release-manager`; the main conversation carries no
`agent_type` and is denied too. `--list`, `--help`, `show-report`, `install` and the Playwright MCP
pass. The hook sees only a Claude Code `Bash` call: CI and a human terminal are outside it. Escape
hatch, in the environment Claude Code starts with: `SOVRIUM_DISABLE_E2E_SCOPE_GUARD=1`.

**Argument order.** `--wait` may sit anywhere, before or after the `--`. The wrapper removes it before
stripping the one leading `--`. Any other `--` is refused with exit 2, naming its position: past it
Playwright reads `--grep` and `--list` as file filters, which is how a misordered `--wait` once ran
the whole suite.

## One sweep at a time (since 2026-10-16)

A domain sweep and the full suite take the lock `bun run quality` holds (`scripts/lib/quality-lock.ts`;
detail in `docs/architecture/parallel-gates.md`). A held lock exits 1 naming the holder; `--wait`
queues and is consumed by the wrapper. Single files, `--grep`, `--list`, `--help`, `--ui` and
`@packaging` stay outside the machine lock (not the per-worktree one, below).

## The `@perf` tier

The data-loading performance check lives in `specs/perf/` as `*.perf.ts` (never `*.spec.ts`, so no
acceptance gate collects them; they carry only `@perf`) and is run only by `bun run perf:check`,
never by `test:e2e:domain`, the regression tier or the full suite: a measurement inside a sweep would
be read against the wrong baseline. Like `@packaging`, a `@perf` run is exempt from the path guard;
unlike it, every `@perf` run takes the machine lock, a single file included, and needs `--wait`
(`--list` and `--help` stay outside), because a count taken beside a peer's quality run measures the
peer. Counts mode is the gate (a shrink-only baseline); timed mode is a report. Contract:
`docs/architecture/data-loading.md` §10.

## The `@desktop-bundle` tier

`specs/desktop/bundle/` drives the BUILT desktop app (its real windows, child webviews, engine and
builder, with the fake local model), through the shell's test-only `scripted-ui` driver
([ADR-015 A1](decisions/015-packaging-tier-binary-testing.md#a1-2026-12-19--the-desktop-bundle-tier-drives-the-built-desktop-app)).
It runs only through `bun run test:desktop:bundle` (`--build` first, or after any change to
`desktop/` or the engine: a stale bundle is refused), on macOS today, one app at a time. Its specs
are `*.spec.ts` and carry `@spec`/`@regression` like any other, so a domain sweep or CI collects them,
and there each skips with one line: the runner alone sets `SOVRIUM_DESKTOP_BUNDLE_TIER`. Run it at
the end of a change to the shell's windows, the app pane or the panel's layout. It takes no machine
lock (it starts no shared server), and it never runs in `bun run quality`. How-to:
`docs/infrastructure/testing/desktop-bundle-tier.md`.

## Time budget

Playwright's `globalTimeout` is chosen per kind of run in `specs/fixtures/suite-budget.ts`: one
budget for a single file or a domain sweep, a longer one for the full suite under
`SOVRIUM_FULL_REGRESSION=1`, one per CI shard (read the values there). A full run that hits the wall
is reported by the preflight as `[global-timeout]`; re-measure from the run's own `N passed (Xh)`
line before raising it.

## Source or binary

A spawned server runs the compiled binary instead of source when `SOVRIUM_E2E_BINARY` names one. CI
and the release preflight set it; nobody sets it by hand, and the local default is source
(in-process files are unaffected; ADR-047 D3).

## Reading why a RED criterion is red

`E2E_RUN_FIXME=1 bun test:e2e -- <spec file> --grep <ID>` runs a `test.fixme` as if it were a
`test`: no copy of the file, so nothing to remove afterwards and no criterion id twice in the tree
(`specs/fixtures.ts`). It reaches the specs whose `test` comes from `@/specs/fixtures`, which are all
but those importing it from `@playwright/test`. It lifts nothing: the criterion goes live by an edit
of the file, in the commit that makes it pass.

## The database of a spec that names none

    E2E_DATABASE=sqlite bun test:e2e -- <spec file> --grep <ID>

`E2E_DATABASE` (`postgres` or `sqlite`) sets, for one targeted run, the database a spec gets when it
names none. Unset, that is PostgreSQL, as ever. A spec that names its database (`databaseEngine`,
`rawDatabaseUrl`, `database.url`, `useDatabase: false`, `env.DATABASE_URL`) keeps it.
`executeQuery`, the auth helpers and the seed helpers follow the same default, before the first
server too.

- **Read the line, not the variable.** With it set, each server a fixture starts prints
  `[e2e-database] server started on <engine> (<database>) in "<test>"`, from the `DATABASE_URL` it was
  handed. No line means no fixture started a server: the test starts none, or spawns its own.
- **Targeted runs only.** `scripts/dev/e2e-run.ts` and `specs/global-setup.ts` refuse an unknown
  value, and any run that names no `*.spec.ts` file: a domain sweep, the full suite, `@perf`,
  `@packaging`. `bun run quality` blanks it for its Smart E2E step.
- **A red on SQLite may be the spec's.** Its own SQL in PostgreSQL's words: `auth.user` or
  `system.x`, `$1` (SQLite takes `?`), `::int`, `->>`, `now()`, `information_schema`, and the
  `DROP SCHEMA public CASCADE` many `@regression` tests use between steps. Two statements in one
  string: SQLite runs only the first and says nothing. Value shapes: booleans as 0/1, JSON as text,
  timestamps as numbers. A query before the first server, in a spec that then names PostgreSQL. A
  helper written for PostgreSQL alone (`startProcessGroup`, `startPeerServer`, and the fixtures
  whose SQL says `system.`). An in-process file that boots both engines in one worker.

## Cost criteria run whole (since 2026-12-09)

A spec file that counts statements (`x-sovrium-db-queries`, `x-sovrium-db-rows`) holds criteria
whose `@regression` step may replay them loosely, and sweeps and `bun run quality` run
`@regression` only. `API-TABLES-RECORDS-AGGREGATE-007` stayed red on `main` for twelve days that
way. So a change to the read cost owes one pass over those files WHOLE, `@spec` included:

    bun test:e2e -- $(bun run scripts/drift/check-cost-criteria.ts --files)

- **When.** The change touches a path of `COST_CRITERIA_TRIGGERS` (`scripts/lib/cost-criteria.ts`:
  the read-set cache, the data plan, the read use-cases and table queries, the statement counter and
  the cost headers). `bun run gates:lane` prints a `COST CRITERIA:` line before `TOUCHED DOMAINS:`
  when it does, and also when the change only edits cost-counting spec files (then the line names
  those files alone). A solo agent runs it before handing back; a lane names it in its report and the
  router runs it once on the integration branch, after the last merge.
- **Once per cut.** The release preflight's `cost-criteria` stage runs it, before the full
  `@regression` suite, which does not select `@spec`; it is the periodic pass that catches a cost
  moved by a path no trigger names. Each criterion picks its engine, so the one run covers SQLite
  and PostgreSQL. Measured 2026-12-09: 24 files, 620 tests, 10.8 min under a load of 35 to 43.
- **Writing one.** Compare live with live and asked-again with asked-again; `Cost Criteria
Comparisons` (`docs/architecture/quality-gates.md`) refuses a new comparison of two costs either
  of which may be a memory hit.

## One E2E run per worktree

Two E2E runs in ONE worktree kill each other's servers, distinct ports or not: the global teardown
(`specs/global-teardown.ts`) sweeps every Bun server whose cwd is the worktree
(`scripts/lib/worktree-scoped-kill.ts`), so the first run to finish takes the other's servers with
it, and the survivor fails with refused connections that look like a product red. Run one E2E
command at a time per worktree; a second concurrent run needs its own worktree. Since 2026-12-09 the
wrapper refuses it: every run that boots something (`--list` and `--help` excepted) first takes a
per-worktree lock, `sovrium-e2e-run.lock` in THIS worktree's git directory, never the common one
(`scripts/lib/e2e-worktree-lock.ts`, on the machine lock's primitives). A live holder refuses the
second run at once with exit 1, naming its pid and command; there is no wait. A holder whose pid is
dead is broken and taken by the next run, which says so; the holder releases it on exit. The quality
run's Smart E2E step takes the same lock (2026-12-09): see `docs/architecture/parallel-gates.md`,
its paragraph "One E2E run per worktree, the quality run included".
