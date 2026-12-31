# ADR 047: E2E architecture — in-process servers, the compiled binary, and a sharded, change-gated CI

**Status**: Accepted. Amended by A1, A2 and A3 below.
**Date**: 2026-10-17
**Decision Makers**: Founder + Architecture Review
**Supersedes**: the earlier "single E2E job with N workers" decision, recorded with the hosting infrastructure
**Related**: [ADR-010 — Testing Trophy Strategy](./010-testing-trophy-strategy.md) (E2E is the authority for behaviour) · [ADR-015 — Packaging-Tier Binary Testing](./015-packaging-tier-binary-testing.md) (the `@packaging` tier, whose binary now also serves the ordinary suite) · [ADR-028 — The Playwright runner stays on Node](./028-playwright-runner-stays-on-node.md) (REVERSED 2026-09-05; the Bun runner is what makes in-process servers possible) · [ADR-044 — `bun check` is the TypeScript gate](./044-bun-check-typecheck-gate.md) (the first group of the TypeCheck job)

---

## Context

The E2E run was one unsharded job that waited for the static checks, and a release waited for all of it.
The causes of its length, each established by measurement:

1. **Gates in the wrong order.** The code-scanning gate and the commit analysis can be decided
   at minute 0, but ran after the E2E suite.
2. **The progress commit moved the release tree**, so a cut could sit on a tree no run had tested.
3. **No cache was restored**, so ESLint and Declaration Emit ran cold on every run.
4. **A spawned server boot was slow**: about 800 ms of eager module
   evaluation per boot (the admin-preset decode, the eager
   OpenAPI Effect→JSON Schema conversion, static SSO and passkey imports, the TypeScript
   compiler for the automation validator, eager CLI command imports, and the email inliner,
   icon and highlighter libraries). A regression test boots several servers.
5. **Harness waste.** The fixture's `NODE_ENV=development` switched the island build cache off,
   so every island page request rebuilt its bundle; same-config re-boots ran without a stated
   reason; Windows-only build breaks were found only after the tag.
6. **One machine, one job.** The whole graph waited on one unsharded job.

The founder settled the open questions on 2026-10-16: shards rather than a bigger machine; warm
ESLint and `tsc` caches on CI with a nightly
`--no-cache` backstop; the change-class E2E skip enforced on ordinary pushes, failing open;
E2E from minute zero with a red static gate stopping it; path-spelling unit tests as the
pre-tag Windows check; and no cross-file merging of regression tests.

## Decision

Where the build departed from the plan, the decision says so; the code is the
authority.

### D1 — The server mode matrix

`startServerWithSchema` boots a server in one of two modes, chosen per file and overridable per
call.

| Mode                                    | How                                                                                                                            | Measured boot                     | Use                             |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------ | --------------------------------- | ------------------------------- |
| `serverMode: 'inprocess'`               | inside the Playwright worker, through the real `ServerFactory` + `PageRenderer` seam; the `src/` graph is paid once per worker | ≈ 0.1 s                           | the default for a NEW spec file |
| `serverMode: 'spawn'` (fixture default) | a child Sovrium per boot, from source or the compiled binary (D3)                                                              | 0.83 s source, 0.20 s binary, p50 | the spawn classes below         |

- **The fixture default stays `'spawn'`**; "in-process by default" is a rule for new files
  (`.claude/agents/product-specs-architect.md`, "Grow the home spec file"), not a flipped
  default. Existing files were migrated in measured lanes: 284 files ran in-process before the
  programme, about 800 after (count them: `grep -rl "serverMode: 'inprocess'" specs | wc -l`).
- **Per call**: `startServerWithSchema(schema, { mode: 'spawn' })` boots one step as a child
  inside an in-process file, so a file never leaves its mode for one step.
- **Spawn classes** (the `serverMode` doc comment in `specs/fixtures/types.ts` is the list of
  record): a boot refusal or server stdout (`serverOutput`); `startAuthenticatedServerWithSchema`,
  `startBootstrapServer`, `startCliServerWithConfig`, `generateStaticSite`; `@packaging`;
  `TRUSTED_PROXY_HOPS` variations (a process-wide memo); any SQLite boot, because the first
  database engine a worker boots stays bound for the worker's life and a second one is refused
  (`specs/fixtures/inprocess-engine-binding.ts`); env read into module state at boot (AI,
  office and storage providers, `ECO_*`, `MCP_*`, CORS, the private-network switches); and,
  by the spec-authoring rule, `--watch`, the dev clock and `specs/cli`.
- **A CLI child beside an in-process server** starts from `childBaseEnv()`
  (`specs/fixtures/inprocess-env.ts`): the worker's env with every live in-process overlay
  reverted. That is what retired "a file that spawns a CLI child must stay on spawn".
- **Source-only behaviour** pins the spawned runtime with `test.use({ serverRuntime: 'source' })`:
  sqlite-vec acceleration (a compiled binary never loads a native SQLite extension), a `src/`
  path asserted in a stack, `bun --watch`.

### D2 — The E2E harness is tooling, owned with `scripts/`

`specs/fixtures/**`, `specs/fixtures.ts`, `specs/global-*.ts` and `playwright.config.ts` are
harness mechanics and belong to `repo-toolchain-architect`. Every `*.spec.ts` belongs to
`product-specs-architect`. A mechanical codemod across spec files is done by the harness lane
after announcing it to the spec owner. Recorded in
[`agent-routing-and-worktrees.md`](../claude-md/agent-routing-and-worktrees.md).

### D3 — One resolver decides what runs a spawned Sovrium

`resolveServerCommand()` in `specs/fixtures/spawn-sovrium.ts` is the one place the harness
decides the argv of a child Sovrium: `bun run <repo>/src/cli/index.ts`, or the compiled binary
named by `SOVRIUM_E2E_BINARY` when that variable is set. Every fixture spawn takes it.

- **A stale binary is a hard failure, never a fallback.** The binary must match the tree by its
  build stamp (`scripts/build/binary-build-stamp.ts`); `specs/global-setup.ts` verifies it once
  per run and exports `SOVRIUM_E2E_BINARY_VERIFIED` to the workers. A quiet fallback to source
  would make "ran on the binary" unfalsifiable.
- **Who sets it**: CI's E2E step (`SOVRIUM_E2E_BINARY: ./sovrium`) and the release preflight's
  regression stage. Never set by hand; the local default is source.
- **The stylesheet follows the binary.** Global setup compiles the app-free stylesheet once; a
  server serves it only when its stamp matches its own compile path, so under the binary the
  binary writes it itself through the harness-only `SOVRIUM_E2E_PRECOMPILE_CSS` seam
  (`specs/fixtures/precompile-css.ts`).
- **The kill sweep knows both shapes.** `isSovriumProcessCommand`
  (`scripts/lib/worktree-scoped-kill.ts`) matches `bun … src/cli/index.ts` and the exact binary
  path, still scoped to the worktree by cwd.

**As built**: three literal spawns remain outside the resolver — one `@packaging` spec that
compares source against the binary on purpose (`themed-css-pipeline.spec.ts`), and two under
`specs/cli` (`degraded-boot-without-the-database.spec.ts`, `commands/fixtures/cloud-cli.ts`).

### D4 — `reuseIfSame`, and the reboot-step vocabulary

`startServerWithSchema(schema, { reuseIfSame: true })` hands back the running server when the
call would boot an identical one: same serialised schema, same options, same mode and runtime,
and the server has not exited or been stopped. Opt-in only, never the default; it throws beside
`freshDatabase` or `stopPreviousFirst`, whose purpose is a real boot
(`specs/fixtures/server-reuse.ts`). The database is shared across a test's calls anyway, so a
reuse loses only in-memory server state, which is exactly what a restart step tests: **restart
or boot-time behaviour under test → never reuse.**

A different auth mode, env toggle, role, seed, empty store or restart is a **reboot step**
inside the file's one regression, never a new test and never a new file. Same-config re-boots
with no stated reason went from 134 to 2 (own census, 2026-10-17).

### D5 — Regression-tier policy

- One `@regression` test per spec file; a new scenario **grows its home file**.
- **Fold on GREEN**: a RED `@spec` added to a file whose regression is green stays `test.fixme`
  and outside the regression; `spec-implementer` adds its step when it turns green.
- A split is marked `// REGRESSION-SPLIT: red-rollup | suite-perf <s> | dialect — <why>`,
  censused by `scripts/progress/regression-split-census.ts`. Four regressions over 100 s were
  split as `suite-perf`.
- **9-boot review threshold**: a change taking a regression past nine boots stops for a review
  (reorder, share boots, then consider a measured split). A trigger, not a gate.
- **Cross-file regression merge: rejected** (Alternatives).

### D6 — Dev caches are opt-in through `SOVRIUM_DEV_NO_CACHE=1`

`isDevCacheDisabled()` (`src/infrastructure/process/env.ts`) honours only `SOVRIUM_DEV_NO_CACHE=1`.
`NODE_ENV` is not a cache switch: `NODE_ENV=development` is what test servers and the capture
harnesses run under, and treating it as "no cache" rebuilt the island bundle on every island
page request (233 ms → 7 ms under test after the change). **As built**: the plan had
`start --watch` set the variable; the code does not, because the CSS and page cache keys carry
the config checksum and a reload clears them, so `--watch` needs no bypass.

### D7 — Cold-start rules for the boot path

- **No module-scope decode or conversion.** The admin preset decodes on first use; the OpenAPI
  document is built on the first `/api/openapi` request; neither runs at import.
- **Optional subsystems load on demand**, with literal `import()` specifiers so the compiled
  binary still embeds them: SSO and passkey plugins only when configured, the TypeScript
  validator on first use, each CLI command on dispatch, the Tailwind engine on first compile,
  the email inliner and SMTP client on first message, only the AI modules the provider layer
  uses. The email inliner moved out of the domain kernel behind an infrastructure port.
- **The Tailwind compile survives a restart**: an on-disk cache keyed by engine build and
  compile inputs (`src/infrastructure/css/cache/compile-disk-cache.ts`,
  `SOVRIUM_TAILWIND_CACHE_DIR`), ~150 ms → ~8 ms on a restart.
- **Cycle guard**: the import cycle around `src/infrastructure/server/server-factory-live.ts` was
  broken, and its unit test imports it first so an order-dependent cycle fails a test.

Each measured step landed as its own `perf(<area>):` commit with the delta in its body.

### D8 — The CI graph

_Replaced by [A3](#a3-2026-12-23--ci-runs-on-githubs-hosted-machines-proven-in-public-amends-d8-d9-d10-d11-d13): the graph in force is
`.github/workflows/ci.yml`._ As decided: every job starts at minute zero and nothing waits on another job
except the jobs that publish; a red static gate stops the sweep; what can refuse a release (the code-scanning gate,
the commit analysis) is known in the first minutes; regenerating the spec progress leaves the critical path. What
survives is the last two points.

### D9 — Caches: keyed on the configuration, and a cache problem is a cold run

The warm lint cache is keyed by a hash of the lint and TypeScript configuration, `bun.lock` and `packageManager`
(`scripts/dev/ci-tool-cache.ts`). A cache problem is a cold run, never a red one. The formatter is not cached: its keys
carry each file's absolute path, so a restored entry never matches in a new workspace. Where the entries are kept is
replaced by A3 (`actions/cache`).

### D10 — The change-class E2E gate is enforced

`scripts/release/e2e-gate.ts`, over `classifyChangeSet` (`scripts/lib/e2e-selection.ts`),
classifies `git diff --name-only <ancestor>..HEAD`, where the ancestor is a
commit the full suite judged (the pull request's base, since A3). When every file is `tooling` — `docs/`,
`.claude/`, `eslint/`, root `*.md`, and `scripts/` except `scripts/lib/`, `scripts/build/` and
the E2E job's own scripts — the verdict is `none` and the shards do not run.
Anything else is `full`. **There is no narrowing**: verdicts are `none` or `full`, and a
per-shard audit reports what a narrowing selection would have run and whether it would have
missed a failure, as data for a later decision.

- **Fails open**: no ancestor, a failed diff, a crashed step or
  the kill switch `SOVRIUM_E2E_GATE=off` all run the full suite.
- **Always full**: a `workflow_dispatch` and a `release:` commit.
- **As built**: `.github/` is not `tooling` (the plan listed it) and `eslint/` is. Shadow mode
  (`scripts/harness/e2e-shadow-selection.ts`, from 2026-10-05) is retired.

### D11 — Green records of shards

_Dropped by A3._ As decided: a shard that passed wrote a record on the commit it tested, and a `release:` commit
skipped the sweep when its exact tree was green on every shard. GitHub keeps the run and its logs and re-runs one failed
shard, so the records and the scripts that read them are gone, and a release tests its commit again.

### D12 — `bun run release:preflight` is the cut gate

`scripts/release/preflight.ts` runs CI's own release gates locally, in cut order, one
`PASS|FAIL` line per stage (`preflight-stages.ts` is the list): commit analysis, `origin/main`
contained in HEAD, workflow lint, `progress --strict`, `quality` without Smart E2E, shipped
config validation, migration drift, CodeQL polled
until GitHub's `main` is analysed with no blocking alert, then the full `@regression` suite
on `./sovrium` under `SOVRIUM_FULL_REGRESSION=1`, its log parsed by
`scripts/release/regression-log.ts` (an error outside any test or a `did not run` fails it).
The pre-tag Windows check is path-spelling unit tests (`scripts/lib/posix-path.test.ts` and
beside each path-keyed generator), not a candidate build.

### D13 — The suite is sharded over identical machines

_The numbers are replaced by A3._ The suite runs as shards on identical machines, `fail-fast: false`,
instead of on one larger machine.

## Rationale

- **Minute zero for everything decidable at minute zero.** No job waits for a job whose result it
  does not read.
- **Boot time is the suite's unit cost.** A regression test boots several servers; halving a
  boot (binary) and removing most boots from the critical path (in-process, `reuseIfSame`) buys
  more than more workers on the same cores.
- **Fail open everywhere a skip is decided.** Reuse, the change-class gate and the caches can
  each only make a run cheaper; any doubt costs time, never coverage.

## Consequences

| Measure                                      | Before → after  | Source                                |
| -------------------------------------------- | --------------- | ------------------------------------- |
| Boot to listen p50, source                   | 1.25 s → 0.83 s | local benchmark, upper bound          |
| Boot to listen p50, compiled binary          | 0.78 s → 0.20 s | same benchmark                        |
| Modules evaluated at listen                  | 7,554 → 6,810   | same benchmark                        |
| Island page request under test               | 233 ms → 7 ms   | same benchmark                        |
| Tailwind compile on restart                  | ~150 ms → ~8 ms | same benchmark                        |
| In-process spec files                        | 284 → ~800      | census                                |
| Same-config re-boots without a stated reason | 134 → 2         | own census                            |
| Regressions over 100 s split                 | 4               | `REGRESSION-SPLIT: suite-perf` census |

Honest costs:

- **A fail-open gate skips less than it could.** Any doubt runs the full suite, and there is no
  narrowing, so a one-file `src/` change still runs every shard.
- **Binary mode cannot run in-process files.** In-process servers are the source graph inside
  the worker by construction; `SOVRIUM_E2E_BINARY` changes only spawned boots. The binary's
  coverage of an in-process file is the `@packaging` tier's, not the file's.
- **Cross-file regression merge was rejected**, so the suite keeps one regression per file and
  pays one fixture setup per file.
- **The per-file ESLint cache carries a cross-file hole**: a type break in an untouched file is not
  reported by a warm run. It surfaces at the next cold one.

## Alternatives rejected

- **One larger machine instead of several.** One machine keeps one failure domain and
  one queue, and a single-threaded step does not run faster on more cores.
- **A candidate Windows build on GitHub before the tag.** It needs a push per candidate
  and a second workflow in the cut's critical path; the breaks found so far were path
  spellings, which unit tests catch on any OS.
- **Keeping the change-class gate in shadow mode.** Shadow mode had produced its data; running
  every docs-only push for a full hour was the cost of not deciding.
- **Merging regression tests across files.** Most boots inside a test start a different app on
  purpose; a union config was impossible in three of four sampled directories; per-file coverage
  checks, selection precision and the 180 s per-test timeout all break.
- **Narrowing selective E2E on ordinary pushes — deferred.** The per-shard gate audit records
  what narrowing would have run and whether it would have missed a failure; the decision waits
  on that data.

## Amendments

### A1 (2026-12-01) — the E2E shards wait for the static gates (amends D8)

**Decision.** The `e2e` matrix waits for the static gates, so a red one stops a run before any sweep starts. This
supersedes the ruling of 2026-10-16 that started the shards at minute zero.

**Why (measured).** On the 0.48.0 cut, the typecheck and unit job and a five-worker E2E shard shared one machine of
32 GB and filled it: twelve unrelated unit tests ran 10 to 100 times over their bounds and the job went red. The same
tests passed on a laptop on the same tree.

**Alternative rejected: cap the overlap.** Fewer workers, or the unit groups two at a time, would keep minute zero, but
the margin could only be proven by a run and would degrade again as the unit suite grows. Serialising removes the
overlap by construction.

**Cost.** About 40 to 45 minutes for a green push against 27.

### A2 (2026-12-07) — CI tests release pushes and manual starts only (amends D8, D9, D10, D11, D13)

**Ruling.** Most of the CI cost was the two large machines woken by every push, so only a `release:` push to `main` and a
manual start were tested. **Over since A3**: minutes on a public repository are free. What stays: the release commit
itself regenerates the spec progress, and no ordinary push writes to `main`.

### A3 (2026-12-23) — CI runs on GitHub's hosted machines, proven in public (amends D8, D9, D10, D11, D13)

**Ruling.** The repository is public on GitHub and CI runs there. The founder ruled out a private
rehearsal repository: CI is proven on the public repository.

**What changes.**

- **D8, D10.** CI tests every pull request and every push to `main` again (A2 is over): minutes on a public
  repository are free. The change-class gate decides again, on pull requests only.
- **D13.** Ten E2E shards on ten machines of 4 vCPU and 16 GB with two workers each.
  Nothing is pinned or cleaned up: a job never meets another one's leftovers.
- **D9.** `actions/cache` moves the ESLint cache between machines, still keyed on the configuration.
- **D11.** Green and red records as commit statuses are dropped: GitHub keeps the run and its logs, and re-runs
  one failed shard. A release re-tests its commit.

**Costs.** The runs, reds included, are public. 16 GB is close to what Effect Diagnostics needs.

**Alternatives rejected.** A private rehearsal repository: half the machine (2 vCPU, 8 GB) unless paid, and it
could prove neither forks nor rulesets nor the release path. Self-hosted runners: a stranger's pull request
must never run on a machine we keep.

**How it is checked.** `CI Result` on every pull request and every push to `main`
([workflows.md](../../infrastructure/cicd/workflows.md)).

## Measurements

- **Boot**: 20 serial and 5 concurrent boots to listen on a developer
  machine, so the figures are upper bounds; the island request and Tailwind restart
  figures come from the same session.
- **Suite shape**: `grep -rl "serverMode: 'inprocess'" specs | wc -l`; the same-config re-boot
  census is an AST count over `@regression` bodies; split counts are the
  `regression-split-census.ts` output.
