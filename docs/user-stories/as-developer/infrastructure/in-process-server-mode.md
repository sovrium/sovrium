# In-Process Server Mode (E2E Fixture)

> **Feature Area**: Infrastructure / Testing — E2E server boot strategy
> **Schema**: none — this is test-harness behaviour, not an `AppSchema` surface
> **Use Cases**: `startInProcessServer` (`specs/fixtures/server-inprocess.ts`), `buildServerEnv` (`specs/fixtures/server.ts`)
> **E2E Specs**: `specs/infrastructure/in-process-server-mode.spec.ts`

---

## US-INFRASTRUCTURE-IN-PROCESS-SERVER-MODE: E2E specs can boot the server inside the Playwright worker

**As a** developer,
**I want to** boot the Sovrium server inside the Playwright worker instead of spawning a child CLI process, and fall back to a child for the one call that needs it,
**so that** the `src/` module graph is loaded once per worker rather than once per boot, and the suite stops paying a full process start on every server boot — without any spec body changing and without weakening per-test isolation.

## Overview

Every E2E spec that needs a running Sovrium server calls `startServerWithSchema`. On the spawned path that starts a child Sovrium per boot, most of whose cost is loading the `src/` module graph — identical work every time, discarded when the child exits. In-process, the worker loads that graph **once** and builds each server through the real `ServerFactory` + `PageRenderer` services.

An in-process boot is about ten times cheaper than a spawned one, from source or from the compiled binary; the method to measure it is in the header of `specs/fixtures/server-inprocess.ts`.

Spec bodies do not change. A file selects the mode with one line:

```ts
test.use({ serverMode: 'inprocess' })
```

## The mode matrix

Four independent switches decide how a server runs. All four are declared in `specs/fixtures/types.ts`.

| Switch                                            | Scope             | Values                     | Default   | What it decides                                                                                         |
| ------------------------------------------------- | ----------------- | -------------------------- | --------- | ------------------------------------------------------------------------------------------------------- |
| `serverMode`                                      | file (`test.use`) | `'spawn'` \| `'inprocess'` | `'spawn'` | How every `startServerWithSchema` call in the file boots                                                |
| `mode` (option of `startServerWithSchema`)        | one call          | `'spawn'` \| `'inprocess'` | file's    | Boots THIS call in the other mode; the outgoing server of either kind is stopped once the new one is up |
| `serverRuntime`                                   | file (`test.use`) | `'auto'` \| `'source'`     | `'auto'`  | What runs a SPAWNED Sovrium: the compiled binary when one is configured and fresh, otherwise source     |
| `reuseIfSame` (option of `startServerWithSchema`) | one call          | `true` \| `false`          | `false`   | Hands back the running server instead of booting an identical one                                       |

The fixture default stays `'spawn'`, and the mode is never set globally. The authoring convention is the other way round: **a new spec file opens with `test.use({ serverMode: 'inprocess' })`** unless it belongs to one of the spawn-only classes below.

## Rules

### Rule 1 — spawn-only classes

A file stays on `serverMode: 'spawn'`, or boots the affected call with `mode: 'spawn'`, when it:

- reads the server's stdout or stderr (`serverOutput`);
- drives `--watch`, or the dev clock;
- asserts a boot **refusal** — for a single refusal step inside an in-process file, boot that one call with `mode: 'spawn'` rather than moving the file;
- is `@packaging` (that tier exists to exercise the compiled binary — see ADR-015);
- lives under `specs/cli`;
- varies `TRUSTED_PROXY_HOPS` — `cachedHops` in `src/presentation/api/middleware/client-ip.ts` is a process-wide memo with no reset hook;
- boots SQLite at all — `databaseEngine: 'sqlite'`, `eachDialect`, a `rawDatabaseUrl` naming a SQLite file, a loop over dialects, or `useDatabase: false` (which boots a private SQLite file, not "no database").

The SQLite clause is mechanical. The repositories resolve their dialect-specific table objects once, at module load, and `resetDbCache` rebuilds only the connection, so **the first database engine a worker boots in-process stays bound for the worker's life**. An in-process boot on the other engine is refused up front, naming the rule and the `mode: 'spawn'` escape, instead of failing later with a `SchemaInitializationError` about a missing `system_schema_checksum` / `system.schema_checksum` table (`specs/fixtures/inprocess-engine-binding.ts`).

`/sovrium-search/*` is in the same family: the search index is built by the CLI command layer (`src/cli/commands/reload-server.ts`, `buildSearchIndex`), not by `startServer`, so an in-process boot serves no index and those routes 404.

### Rule 2 — env latched at boot does not follow a per-step `env` in-process

The graph is loaded once per worker, so a module that reads a variable into its own state at import or first boot keeps the first value it saw: the AI and office providers, the storage provider, `ECO_*`, `SOVRIUM_ALLOW_PRIVATE_NETWORK` / `SOVRIUM_ALLOW_PRIVATE_OUTBOUND`, `MCP_*`, and the CORS posture. A step that varies one of those boots with `mode: 'spawn'`, or the file stays on `'spawn'`. This is by design: the alternative is a reset hook per module.

### Rule 3 — the boot gates an in-process boot skips

The in-process path boots through `startServer` but not through `src/index.ts`'s `start()` (whose `SIGTERM` handlers call `process.exit` and would kill the worker), so the gates that run around it do not run. They go beyond the environment, telemetry and AI checks:

- required-environment validation and telemetry configuration validation;
- the AI provider gate;
- `MCP_*` environment validation;
- the operator gate on instance actions;
- the browser hold limit;
- the `SKILL.md` check on shipped skills;
- `SOVRIUM_TIMEZONE` validation.

A step asserting that one of these REFUSES a boot boots with `mode: 'spawn'`.

### Rule 4 — `reuseIfSame` keeps in-memory state, and only for an identical boot

`reuseIfSame` returns the running server when the call would boot an identical one: same serialised schema, same options, same mode and runtime, and the running server has neither exited nor been stopped. Otherwise it boots, and either way a `server-reuse` annotation records the decision (`specs/fixtures/server-reuse.ts`). Consequences:

- A reused server keeps its in-memory state, including its rate-limit budgets (sign-in, change-email, MCP, the per-IP ceiling). An in-process boot resets every rate limiter; a reuse does not boot, so it resets nothing. A step that needs a fresh budget boots.
- It throws when combined with `freshDatabase` or `stopPreviousFirst`, whose purpose is a real boot — and therefore cannot wrap a `freshOnFirstBoot(startServerWithSchema)` helper, whose first call is a `freshDatabase` boot.
- **Restart or boot-time behaviour under test, never reuse**: persistence across a reboot, boot-time catch-up or migrations, a scheduler re-arming, a counter or cache that must start empty. Such a re-boot stays, with a one-line comment above it saying the restart is the subject.

### Rule 5 — a different config inside a story may still need its own boot

A re-boot onto a different config is not a reuse candidate, and stays even inside one story when the config carries per-step state (a seed, a toggle, a role) that the next step must not see. `freshDatabase: true` gives such a boot its own database.

### Rule 6 — the spawned runtime: binary or source

Every spawned Sovrium — a `mode: 'spawn'` boot and every CLI helper (`captureCliCommand`, `startCliWithConfigFile`, `generateStaticSite`, …) — takes its command from one resolver, `specs/fixtures/spawn-sovrium.ts`:

- With `serverRuntime: 'auto'`, a spawned server runs the compiled binary named by `SOVRIUM_E2E_BINARY` when its build stamp matches the tree, and `bun run src/cli/index.ts` otherwise. A **stale** binary stops the run with the rebuild command; it never falls back to source, because a quiet fallback would make "ran on the binary" unfalsifiable. `scripts/dev/e2e-run.ts` prints which runtime the run uses.
- Under `SOVRIUM_E2E_BINARY`, global setup has the binary itself precompile the shared generic stylesheet, because a server serves that file only when its stamp matches its own compile path (`specs/fixtures/precompile-css.ts`).
- A file pins `test.use({ serverRuntime: 'source' })` for behaviour that only exists on source: a `/src/` path asserted in a stack frame or a message (the binary's frames are `/$bunfs/root/…`), sqlite-vec acceleration (a compiled binary never loads a native SQLite extension), and `bun --watch`.

## CLI children beside an in-process server

An in-process boot writes its server's environment onto the worker's `process.env` and restores it at teardown. Every CLI child the harness spawns — `startCliWithConfigFile`, `startAssetProject`, `captureCliCommand`, `startBootstrapServer`, `generateStaticSite`, a `mode: 'spawn'` boot — starts from `childBaseEnv()` (`specs/fixtures/inprocess-env.ts`): the worker's own environment with every live in-process overlay undone, the caller's `env` on top. The child therefore never sees the in-process server's lock directory, data directory or `DATABASE_URL`, and a file that spawns such a child may itself run in-process. With no in-process server live, the base IS `process.env`, so spawn-mode files see no change.

## Runtime requirement

`src/` imports Bun built-ins (`bun:sqlite`, `drizzle-orm/bun-sql`), and Node's ESM loader cannot resolve the `bun:` protocol at all. The in-process mode is therefore only viable when Playwright itself runs under Bun. Under Node the fixture **throws at setup, naming ADR-028**, rather than falling back to spawn — a silent fallback would leave the suite green while the mode quietly did nothing.

## What isolation costs in a reused process

The spawned server gets isolation for free: a fresh child cannot see the previous test's state. In-process, the worker is reused, so the fixture resets the process-global state on every boot:

| State                                                            | Reset                                                                                |
| ---------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| `getDb()` memo (`src/infrastructure/database/drizzle/db-bun.ts`) | `resetDbCache()` before boot, so the client re-resolves the per-test `DATABASE_URL`  |
| Page cache + CSS cache                                           | `clearPageCache` + `clearCSSCache` before boot                                       |
| Rate limiters (sign-in, sign-up, admin, tables, AI, MCP, forms…) | Reset before boot, so one boot's attempts do not answer 429 on the next              |
| `process.env`                                                    | Overlay applied before boot, restored at teardown — including a spec's `options.env` |

The fixture boots through **`startServer`**, not `serverFactory.create`. The factory binds a listener and nothing else; the boot sequence around it — migrations, then the admin bootstrap that turns `AUTH_ADMIN_*` into a real admin — lives in `startServer`. `reload: true` suppresses only the startup banner, keeping the lock file, its install-once cleanup registration and the `listening on` line. What is skipped is `src/index.ts`'s `start()` and the gates listed in Rule 3.

The environment itself comes from `buildServerEnv`, shared with the spawned path so the two modes cannot drift. `SOVRIUM_CSS_FILE` matters most: without it every boot recompiles Tailwind.

### Acceptance Criteria

| Spec ID                               | Criterion                                                                                                                                      | Status |
| ------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| STATIC-INPROCESS-ISOLATION-001        | A test writes a record and creates a user against an in-process server, and both are visible in its own database                               | ✅     |
| STATIC-INPROCESS-ISOLATION-002        | The next test in the same worker sees neither the previous config's table, nor its user, nor its rows — while its own row and user ARE visible | ✅     |
| STATIC-INPROCESS-ISOLATION-003        | `adminBootstrap` creates an admin that can sign in — the boot sequence runs, not just the listener                                             | ✅     |
| STATIC-INPROCESS-ISOLATION-REGRESSION | Consecutive in-process boots inside one worker stay isolated across `resetDbCache`, the cache clears and the env restore                       | ✅     |

The positive control in `-002` is load-bearing: "the previous test's rows are gone" would also pass against a server that was broken, unmigrated, or serving nothing at all.

### Implementation References

- **In-process boot**: `specs/fixtures/server-inprocess.ts` (`startInProcessServer` — lazy graph import memoised per worker, `assertBunRuntime`, env snapshot/restore, `resetDbCache` + cache clears, boot through `startServer` with `reload: true`)
- **Shared environment**: `specs/fixtures/server.ts` (`buildServerEnv` — one source of truth for both modes, including `SOVRIUM_CSS_FILE`)
- **Mode dispatch**: `specs/fixtures.ts` (`startServerWithSchema`, per-call `mode`), option fixtures `serverMode` and `serverRuntime` declared in `specs/fixtures/types.ts`
- **One engine per worker**: `specs/fixtures/inprocess-engine-binding.ts` (`engineBindingRefusal`), pinned by `specs/fixtures/inprocess-engine-binding.test.ts`
- **CLI child environment**: `specs/fixtures/inprocess-env.ts` (`childBaseEnv`), pinned by `specs/fixtures/inprocess-env.test.ts`
- **Same-config reuse**: `specs/fixtures/server-reuse.ts` (`reuseIfSame` key and refusals), pinned by `specs/fixtures/server-reuse.test.ts`; `specs/fixtures/fresh-boot.ts` (`freshOnFirstBoot`)
- **Spawned runtime**: `specs/fixtures/spawn-sovrium.ts` (`SOVRIUM_E2E_BINARY`, freshness check, `serverRuntime`), `specs/fixtures/precompile-css.ts`, `scripts/dev/e2e-run.ts` (runtime line), each with its co-located `*.test.ts`
- **Server seam**: `src/application/ports/services/server-factory.ts`, `src/application/ports/services/page-renderer.ts`, `src/infrastructure/layers/app-layer.ts` (`createAppLayer`)
- **State reset hooks**: `src/infrastructure/database/drizzle/db-bun.ts` (`resetDbCache`), `src/infrastructure/server/cache/page-cache-service.ts` (`clearPageCache`), `src/infrastructure/css/cache/css-cache-service.ts` (`clearCSSCache`)
- **E2E Spec**: `specs/infrastructure/in-process-server-mode.spec.ts`
