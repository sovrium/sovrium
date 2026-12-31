# Bun Runtime and Package Manager

## Overview

**Package**: none (the Bun runtime itself — gated by `scripts/drift/check-bun-version-drift.ts`, which binds three declarations at once; every CI job installs that version)
**Version**: 1.5.0
**Purpose**: All-in-one JavaScript/TypeScript runtime and package manager replacing Node.js and npm
**Full Reference**: https://bun.sh/llms.txt
**Upstream source**: `vendor/bun/`, brought by `bun run vendor:fetch --only bun` (see below)

## Vendored Upstream Source

`bun run vendor:fetch --only bun` brings the **whole** `oven-sh/bun` repository, at the `bun-v<version>` tag of the
runtime `packageManager` declares, into `vendor/bun/`: a gitignored, read-only copy
([ADR-031](../../architecture/decisions/031-vendor-foundational-dependencies-as-squashed-subtrees.md)). It is the heavy one, over 100,000 files and about 750 MB on disk, so fetch it when a
question needs it.

**Bun's implementation is Rust**, not Zig. At `bun-v1.5.0` `src/` holds 5,239 `.rs`,
578 `.h`, 492 `.cpp` and 620 `.ts` files, with `Cargo.toml` and
`rust-toolchain.toml` at the repository root. Do not write "Zig" about this tree.

| Read this                           | For                                                                              |
| ----------------------------------- | -------------------------------------------------------------------------------- |
| `@vendor/bun/src/**/*.rs`           | what a `Bun.*` API actually does — the runtime implementation itself             |
| `@vendor/bun/test/**`               | executable behaviour; most of its files are the AOT compiler corpus (`test/aot`) |
| `@vendor/bun/docs/**`               | upstream prose, including pages `bun.sh/llms.txt` summarises away                |
| `@vendor/bun/packages/bun-types/**` | the `.d.ts` surface as authored, beside the source that implements it            |

**Why this copy earns its place.** `bun-types` gives signatures and JSDoc, not
semantics. Three questions answered from upstream source during this campaign,
none of them answerable from the `.d.ts` or from `llms.txt`:

- `S3Client.list()` takes the bucket in its **second** argument, not the first.
- The `bun` image backend ships **no AVIF encoder** on Linux, which is why
  `storage/image-transform-live.ts` hardcodes WebP (the ecoconception R1 rule in
  `CLAUDE.md` turns on exactly this).
- S3 pagination uses `continuationToken`.

**Look in `node_modules` first.** The installed `bun-types` carries the `.d.ts` files **and upstream's
doc pages** under `node_modules/bun-types/docs/`. What it withholds is the **implementation** and the
**test suite**, which is the whole case for fetching this one.

- **This document is authoritative** for Sovrium's usage rules: the SIGTERM/SIGINT
  lifecycle, the lock-file contract, `bun test` pattern filtering, and the
  Bun-vs-Node differences below.
- **The upstream source is for implementation detail only** — never import from it
  (`sovrium/no-vendor-import` fails the lint gate), and read it by explicit
  `@vendor/bun/...` path rather than by scanning.
- **A Bun bump records the new tag in the same commit.** See the
  [bump checklist](../dependency-bump-checklist.md) → "Bun".

## Why Bun for Sovrium

- Native TypeScript execution without compilation
- Built-in JSX/TSX support
- Fastest JavaScript runtime (JavaScriptCore engine)
- Built-in package manager, test runner, and bundler
- Native Web API support (fetch, WebSocket, etc.)
- Native PostgreSQL support via `bun:sql` module

## Sovrium-Specific Configuration

### Essential Commands

```bash
# Development
bun install                 # Install dependencies
bun run start               # Run application via CLI (src/cli/index.ts)
bun run src/index.ts        # Run application directly

# Testing
bun test:unit               # Unit tests (PATTERN FILTER: .test.ts .test.tsx only)
bun test:e2e                # E2E tests (Playwright)
bun test:all                # All tests (unit + E2E regression)

# Quality
bun run quality             # Full code quality pipeline
bun run lint                # ESLint
bun run format              # bun fmt (ADR-049)
bun run typecheck           # TypeScript type checking (bun check, ADR-044)

# Database
bun run db:generate         # Generate migration from schema changes
bun run db:migrate          # Apply migrations
bun run db:push             # Push schema changes (dev only)
bun run db:studio           # Launch Drizzle Studio
```

### Lock File

- **Lock File**: `bun.lock` (text)
- **Manifest**: `package.json` (standard npm format)
- Always commit `bun.lock` to ensure consistent installations

### Match the pinned version before regenerating assets

Check that `bun --version` equals the `packageManager` pin in `package.json` before running any
`build:*` generator. The bytes of the embedded runtime assets depend on the Bun version, so another
local version passes every local check and then fails `Generated Assets Drift` in CI.

### Install scripts and native add-ons

`package.json` declares `"trustedDependencies": []`, so `bun install` runs no dependency's install
script. Without the field Bun falls back to its default trusted list, which includes `ssh2` and
`cpu-features` and would build their native add-ons with node-gyp. A future dependency that needs
its install script is named in that list explicitly.

The compiled binary carries neither add-on, built or not: `scripts/build/binary-native-addons.ts`
passes a wildcard `--external` per add-on to every `bun build --compile`, and after each compile
fails the build if any `.node` file installed under those packages appears byte for byte in the
artefact ([ADR-061](../../architecture/decisions/061-parity-wave-1-runtime-dependency-intake.md)
D3, A2). To check it: `bun test scripts/build/binary-native-addons.test.ts` compiles a fixture
with and without the externals.

### Claude Code Permissions

Pre-approved in `.claude/settings.local.json`:

```json
{
  "permissions": {
    "allow": ["Bash(bun:*)"]
  }
}
```

### Environment Variables

Bun automatically loads `.env` files without additional packages:

```typescript
// Both work in Bun
console.log(process.env.API_KEY)
console.log(Bun.env.API_KEY)
```

**Priority order**: `.env.local` > `.env.[NODE_ENV]` > `.env`

### Watch Mode

```bash
bun --watch src/index.ts    # Auto-reload on changes
```

## Process lifecycle: SIGTERM/SIGINT

**Owner**: `src/infrastructure/server/lifecycle.ts` (`installShutdownHandlers`),
called once from `src/index.ts` on the real boot path. `createServer` must NOT
install handlers — it is also called from `server.test.ts`, which would put
`process.exit` handlers into the `bun test` runner.

### The sequence

| Step | What happens                                                                                                                                                                              |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1    | Signal arrives. The already-registered `cleanupLockFileSync` unlinks the lock file synchronously.                                                                                         |
| 2    | A 5 s watchdog is armed, **`unref`'d** so it cannot itself hold the loop open after a clean stop.                                                                                         |
| 3    | `createStopEffect` runs: cron scheduler disposed, then `Promise.race([server.stop(), Bun.sleep(150)])` to drain in-flight requests, then `server.stop(true)` to force-close what remains. |
| 4    | Listeners (`ai-compute`, `ai-knowledge`) stop; telemetry is flushed last.                                                                                                                 |
| 5    | `process.exit(0)`.                                                                                                                                                                        |

The `server.stop(true)` in step 3 is load-bearing, not belt-and-braces: SSE and
WebSocket heartbeats hold the event loop open indefinitely, so a drain-only stop
never completes. It is also what fixes `--watch` hanging on an open SSE tab.

### Exit codes

| Code  | When                                                                                                                 |
| ----- | -------------------------------------------------------------------------------------------------------------------- |
| **0** | Clean stop. Not 143 — once the signal is HANDLED, a clean stop is a success to every supervisor that reads the code. |
| **1** | The stop rejected, the 5 s watchdog fired, or a second signal arrived.                                               |

**A second signal is an order, not a repeat.** An operator pressing Ctrl-C twice
wants out now, so the second one exits 1 immediately rather than queueing
another stop behind the first. The handler is therefore registered with
`process.on`, not `process.once`.

**Install has replace semantics.** `--watch` re-enters `start()` with a fresh
server; a second `installShutdownHandlers` swaps the stop target and registers
nothing, so handlers never stack across reloads.

### Why an explicit `process.exit` is required

Registering ANY signal listener cancels Bun's (and Node's) default termination.
Sovrium already had one — the lock-file cleanup — which unlinked the file and
returned, leaving `Bun.serve()` holding the loop open indefinitely. The process
then survived SIGTERM entirely and died only when its supervisor escalated to
SIGKILL. Whoever handles the signal owns the exit.

A related trap: the handler must be installed on the boot fiber itself, not
inside `Effect.forkChild(...)`. Effect 4 interrupts a child fiber when its
parent completes, so a handler registered in one never runs. `install` is a
plain `Effect.sync` that registers and returns — nothing to interrupt.

### What this means operationally

- **`sovrium stop`** sends SIGTERM and then POLLS for the PID to disappear (up
  to 5 s, `waitForProcessExit` in `lock-file.ts`). On timeout it fails with a
  `kill -9` instruction and **keeps the lock file**, because the lock is still
  true — removing it would hide a live server from `sovrium start`, which would
  then boot a second one beside it. `sovrium restart` does the same and refuses
  to spawn before the old process is gone.
- **`docker stop`, systemd and hosting platforms** now complete in well under a second,
  where they previously waited out the full grace period (10 s for Docker) and
  killed. The `Dockerfile` needs no `STOPSIGNAL`: SIGTERM is Docker's default
  and the binary runs as PID 1 with no init shim.
- **The E2E suite** stops paying its 500 ms fixture grace timer on every
  teardown; see
  [`../testing/e2e-process-cleanup.md`](../testing/e2e-process-cleanup.md).

## Watch mode: why Bun's --hot / fullstack dev server do not apply

`sovrium start --watch` uses neither `bun --hot` nor Bun's fullstack dev server.
Both were re-evaluated on **2026-09-05** against the `bun-v1.4.1` source
and both were rejected for structural reasons rather than for taste, so the four
verdicts are recorded here with their evidence — the point is that the next Bun
bump re-reads the upstream source rather than re-litigating this from the
marketing pages. If a verdict flips at a new tag, rewrite the row; do not leave
it standing.

**Re-read at `bun-v1.4.2` (2026-09-20): all four verdicts stand, and every line
number below still resolves.** `bun_watcher: None` is still `bundle_v2.rs:2946`
and `fn boot_standalone` still `mod.rs:1336`; the SSR limitation is still
`fullstack.mdx:1082`, `$bunfs` still `executables.mdx:633`/`:640`,
`closeIdleConnections` still `serve.d.ts:956`, `reusePort` still `:838`, the
`reload` block still inside `:959-981`, and the upstream reload test still
`bun-server.test.ts:2896`. The one line this page says to re-check —
Vite-compatible `import.meta.hot` — is **still only "planned"**
(`watch-mode.mdx:149`), so the `--hot` verdict does not move.

| Bun mechanism                          | Verdict at `bun-v1.4.2`                                                   | Evidence                                                                           |
| -------------------------------------- | ------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| `bun --watch` / `bun --hot` file watch | Never sees an app's `config/**` — the config graph is outside Bun's graph | `vendor/bun/src/bundler/bundle_v2.rs:2946`                                         |
| `bun --hot` soft reload                | Global, not incremental; and inert inside a compiled binary               | `vendor/bun/docs/runtime/watch-mode.mdx`, `vendor/bun/src/runtime/cli/mod.rs:1336` |
| Fullstack dev server + HTML imports    | Wants a client-rendered HTML entry point; Sovrium has none                | `vendor/bun/docs/bundler/fullstack.mdx:1077-1087`                                  |
| `Bun.serve().reload(...)`              | **What Sovrium uses** — swaps the handler of a live listener              | `vendor/bun/packages/bun-types/serve.d.ts:959-981`                                 |

### 1. The config graph is not in Bun's module graph

`src/infrastructure/config/ts-config-graph.ts` does not `import()` an
`app.ts` directly. It runs `Bun.build` over the config entry point into a
temporary bundle and imports **that**, so the config's own module edges never
become edges of the running process's graph.

Bun's runtime `Bun.build` path initialises `bun_watcher: None`
(`vendor/bun/src/bundler/bundle_v2.rs:2946`). The watcher is installed only on
the `bun build --watch` path (`:3092`), and it is that field the bundler probes
before registering a source file for watching (`:7197-7222`). So the files a
config graph is made of are read, bundled, and forgotten — neither `bun --watch`
nor `bun --hot` can observe a save to any of them.

This is why Sovrium runs its own watcher over the resolved config graph. It is
not a preference; there is no Bun mechanism that would see those files at all.

### 2. `bun --hot` is global, not incremental — and inert in a compiled binary

`vendor/bun/docs/runtime/watch-mode.mdx` describes what a soft reload does under
"Implementation details": it resets the `require` cache and the ES module
registry (`Loader.registry`), runs a synchronous GC, and re-evaluates from the
entry point. The same page says in as many words that the implementation "isn't
particularly optimized", that it re-transpiles files that have not changed, and
that it makes "no attempt at incremental compilation". A Sovrium boot re-runs
migrations, the admin bootstrap, cron registration and the AI listeners; a
mechanism whose granularity is "re-evaluate everything" is the expensive path we
are trying to avoid, not a cheaper one.

It is also **unavailable where Sovrium actually ships**. The primary
distribution is a standalone binary, and `boot_standalone`
(`vendor/bun/src/runtime/cli/mod.rs:1336-1408`) hands user arguments straight
into `ctx.passthrough` without running Bun's flag parser over them — so `--hot`
on a compiled binary is an argument to the _app_, never to Bun. Even if it were
parsed, the embedded module graph lives under `/$bunfs/root/…`
(`vendor/bun/docs/bundler/executables.mdx:633-640`) and never changes on disk,
so there would be nothing for a watcher to observe.

`import.meta.hot` would be the finer-grained alternative. At this tag it does not
exist: `watch-mode.mdx` lists Vite-compatible `import.meta.hot` as _planned_.
Re-read that line at the next bump — it is the single upstream change that would
make this verdict worth revisiting.

### 3. The fullstack dev server is for client-rendered entry points

The fullstack dev server (`Bun.serve({ routes })` plus HTML imports, documented
at `bun.com/docs/bundler/fullstack`) bundles a client entry reachable from an
HTML file and serves it with browser HMR. Sovrium's HTML is produced **per
request** by `renderToString`, so there is no HTML entry point to hand it — and
`vendor/bun/docs/bundler/fullstack.mdx:1077-1087` lists "Server-side rendering
(SSR) is not built-in" under _Current Limitations_, with built-in SSR under
_Planned Features_.

Two adjacent traps, both easy to mistake for a reload lever:

- `bun.com/docs/bundler/hot-reloading` documents **that dev server's** browser
  HMR. It is not documentation for the `--hot` runtime flag, and reading it as
  such is how `--hot` acquires an incremental reputation it does not have.
- `reusePort` sets `SO_REUSEPORT` for multi-process load balancing
  (`vendor/bun/packages/bun-types/serve.d.ts:831-838`, defaulting to `false`).
  It lets a second process bind the same port; it does nothing to make one
  process reload faster.

### 4. What Sovrium uses instead: `Bun.serve().reload()`

`reload({ fetch, websocket })` replaces the handlers of a **live** listener
(`vendor/bun/packages/bun-types/serve.d.ts:959-981`). Upstream pins the
behaviour at `vendor/bun/test/js/bun/http/bun-server.test.ts:2896-2927`: two
back-to-back swaps each take effect on the next request against the same
`server.url`, with a forced GC in between — the socket is never rebound.
Dropping connections is a separate, explicit call (`closeIdleConnections()`,
`serve.d.ts:956`), which `reload` does not make, so idle keep-alive connections
survive a swap too.

Three modules implement the path:

| Module                                                       | Role                                                                             |
| ------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| `src/cli/commands/reload-scheduler.ts`                       | Debounce a save's event burst, and fold re-entrant changes into one catch-up run |
| `src/application/use-cases/config/classify-config-change.ts` | Decide hot-swap vs full restart by comparing the two DECODED configs             |
| `src/infrastructure/server/server-reload.ts`                 | Build the new Hono app and swap it into the running listener                     |

**The restart set is closed and hot is the default.** A change forces a full
restart only when it touches `tables`, `automations`, `auth`, `agents`,
`connections`, `env`, `analytics` or `buckets` — each of which installs
something a boot cannot re-run in place. Everything else hot-swaps, including
keys added to `AppSchema` later: the predicate is written as membership of the
restart list precisely so that a new key is hot by omission and moving it to the
expensive side has to be a deliberate edit. Read the list off
`classify-config-change.ts`, not off this paragraph.

> **`server.reload` must be called as a MEMBER on the server object.** Hoisting
> it into a local — `const swap = server.reload; swap(opts)` — typechecks, lints
> clean, and then throws
> `TypeError: Expected this to be instanceof DebugHTTPServer` on **every**
> reload. The method needs its receiver, and
> nothing in the type surface says so. Caught while live reload was built;
> `reloadBunServer` in `src/infrastructure/server/server.ts` keeps the member
> call for exactly this reason.

**Measured on macOS, on an app of about fifty config files**: an order of magnitude, not a budget:

| Stage              | Browser-perceived reload | Note                                                                             |
| ------------------ | ------------------------ | -------------------------------------------------------------------------------- |
| Before             | ~4 s                     | ~3 s of it the browser's default `EventSource` reconnect delay, no `retry:` sent |
| After phase 1      | 662 ms                   | Full restart, but the reconnect stall removed                                    |
| After the hot swap | ~450 ms                  | 300 ms is the deliberate fs debounce; ~110 ms is the swap itself                 |

The floor is therefore the debounce window, not Bun. Shortening it trades
reload latency for the risk of reading a half-written file — which is what the
debounce exists to prevent, so measure before moving it.

## 1.5.0 notes (bumped 2026-12-19)

A major feature release ([release notes](https://bun.com/blog/bun-v1.5.0)) with a long breaking-change list. Read it
before reading a red that appeared with the bump. Measured on darwin-arm64.

| Area                | Change                                                                                                                                                 | Where Sovrium meets it                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime size        | the `bun` executable is 56% larger (darwin-arm64 88.7 MB to 138.7 MB; linux-x64 archive 51.3 MB to 79.9 MB), and `bun build --compile` embeds it       | the standalone binary grew from 336.9 MB to 385.4 MB on darwin-arm64 (+48.5 MB, same source, measured 2026-12-19), and with it the Homebrew bottle, the Docker image and the desktop sidecar. Upstream's answer is `--trim` (EXPERIMENTAL), adopted for every target by [ADR-163](../../architecture/decisions/163-trim-the-compiled-binary.md): 383.6 MB to 315.6 MB on darwin-arm64, the `@packaging` tier and 23 spawned-server regressions green on the trimmed binary, no `ERR_FEATURE_REMOVED`; `SOVRIUM_BUILD_NO_TRIM=1` builds it untrimmed |
| `bun check`         | follows TypeScript 7.1 (no way back); honours `incremental: true` and writes and TRUSTS `tsconfig.bun-check.tsbuildinfo` beside `tsBuildInfoFile`      | the `TypeScript` gate passes `--force` (`BUN_CHECK_COMMAND`, the `typecheck` script) so it stays the uncached whole-program check ADR-044 measured; without it a no-change run took 80 ms against a 2.4 s full check                                                                                                                                                                                                                                                                                                                                |
| `@types/bun`        | `Bun.spawnSync().exitCode` is `number \| null` (null when a signal ended the process); `toEqual()` checks its expectation against the received type    | five call sites typed, three `toEqual` literals given `as const`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `bun test`          | `.resolves`, `.rejects` and `toThrow()` on an async function return a promise instead of blocking                                                      | an un-awaited `expect(p).rejects…` still fails its test when the assertion fails (probed on both runtimes); the six such lines in `src/infrastructure` unit tests are now awaited all the same                                                                                                                                                                                                                                                                                                                                                      |
| Top-level await     | a top-level await nothing can settle exits with code 13                                                                                                | a child kept alive with `await new Promise(() => {})` exits at once: `CommandService`'s termination tests now hold a pending timer instead                                                                                                                                                                                                                                                                                                                                                                                                          |
| Classes             | a class expression bound to a `const` takes the binding's name (`const T = class {}` has `name === 'T'`)                                               | `createTaggedError` returns its class straight from a function, so a tagged error's `constructor.name` is still `''`; the boot-failure fixture's stand-in was changed to match                                                                                                                                                                                                                                                                                                                                                                      |
| Regular expressions | JavaScriptCore gives up much later on a very long lexeme                                                                                               | the lexer still gives up, now between 8 and 10 million characters (1.4.5 already refused a 1 MB value), above the Retool ToolScript reader's default `maxLength`: a closed 1 MB attribute value now reads in full, an unclosed one is still refused, and the "too long to read" guard stays, its unit test reaching it through a raised bound                                                                                                                                                                                                       |
| `Bun.serve()`       | production mode unless `--hot` or `--watch`; `NODE_ENV=development` no longer turns development on; `development: false` no longer implies `reusePort` | the engine serves Hono through a `fetch` handler, with no HTML imports and no `development` or `reusePort` option, so only Bun's development error page goes (Hono answers errors first). `idleTimeout` now also applies before the first request                                                                                                                                                                                                                                                                                                   |
| `bun build`         | production by default; output printed differently, so chunk hashes change; CSS targets Chrome 111, Firefox 114, Safari 16.4 unless `--css-target`      | the island chunks and the runtime-asset manifest regenerate; CSS output keeps `oklch()`, logical properties and media ranges as written. The runtime builds (islands, client runtime) pass `development: !isProduction`, so a server not run with `NODE_ENV=production` still serves React's development build, and the `.ts` config graph keeps `process.env.NODE_ENV` a runtime read (a unit test pins it), where a bare 1.5 build would read it as `"production"` always                                                                         |
| `Bun.Archive`       | `extract()` keeps permissions and mtimes and is stricter about symlinks; `write("a.zip")` writes a zip                                                 | the self-update extraction (`update-replace.ts`) keeps the executable bit from the archive; `update-zip.ts`'s note that `Bun.Archive` reads tar only is still true for reading                                                                                                                                                                                                                                                                                                                                                                      |
| Compression         | gzip, deflate, Brotli and zstd produce different bytes (same data)                                                                                     | any hash of compressed output changes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `vendor/bun`        | the tag adds Bun's AOT compiler test corpus                                                                                                            | the snapshot grew from 24,738 files to 105,465 (425 MiB of blobs), 75,976 of them under `test/aot`                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

## 1.4.5 notes (bumped 2026-11-25)

A security release ([release notes](https://bun.com/blog/bun-v1.4.5)): fixes in HTTP/3, HTTP/1.1, TLS,
DNS and Zstandard; lsquic 4.11.2, c-ares 1.34.9, llhttp 9.4.4, BoringSSL November 2026, and the
bundled SQLite 3.53.4 → 3.54.1. Measured on darwin-arm64 and in `oven/bun:1.4.5` on Linux.

| Area         | Change                                                                                                                                                     | Where Sovrium meets it                                                                                                                                                                                                                                                                                                                              |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun:sqlite` | the notes say macOS now uses the system SQLite                                                                                                             | no change on the machine measured: 1.4.4 and 1.4.5 both report the system library (3.54.0 on macOS 27, built with `OMIT_LOAD_EXTENSION`), so `RAG_SQLITE_VEC=on` still needs the Homebrew `setCustomSQLite` path in `sql/sqlite-vec-extension.ts`. Linux, the Docker and server target, bundles 3.54.1                                              |
| `bun:sqlite` | SQLite 3.54.1 refuses `ALTER TABLE` adding, renaming (from or to) or dropping a column named `rowid`, `oid` or `_rowid_` (`cannot add rowid alias: rowid`) | a table field named `rowid` or `oid` passes `FieldNameSchema` (`_rowid_` does not: it starts with an underscore). On Linux, adding, renaming or dropping such a field on an existing SQLite table now fails at migration; creating the table with it still works. macOS's 3.54.0 does not refuse yet. A schema rule is owed, not added by this bump |
| `bun:sqlite` | `setAuthorizer()` now runs for functions in `DEFAULT` expressions                                                                                          | none: the engine registers no authorizer                                                                                                                                                                                                                                                                                                            |
| TLS          | custom root certificates validated more strictly (some legacy roots rejected); an expired certificate from an unknown issuer reports `CERT_HAS_EXPIRED`    | the per-connection `ca` of FTP(S) and SQL sources, and `NODE_EXTRA_CA_CERTS` (forwarded to the migrate child). The FTPS double's self-signed P-256 root passes its tests unchanged                                                                                                                                                                  |
| `bun check`  | no checker change named in the notes                                                                                                                       | ADR-044 parity probe re-run: identical on the clean tree and on 17 seeded errors                                                                                                                                                                                                                                                                    |

**Risk carried forward, not introduced here: the desktop app on old macOS.** Bun already used the
system SQLite on macOS at 1.4.4. The engine's SQLite dialect needs `RETURNING` and `DROP COLUMN`
(3.35) and `->>` (3.38), while the desktop app declares `minimumSystemVersion` 10.15, whose system
SQLite predates both. Unmeasured on a real old macOS: verify `select sqlite_version()` under the
desktop sidecar there before trusting that floor.

## 1.4.4 notes (bumped 2026-10-23)

What the [1.4.4 release](https://bun.com/blog/bun-v1.4.4) changed that Sovrium can feel. Read it
before reading a red that appeared with the bump.

| Area         | Change                                                                                                                                                                    | Where Sovrium meets it                                                                                                                                                                   |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun:sqlite` | `changes` counts only the statement's own rows — no longer rows written by triggers, foreign-key cascades or FTS5 shadow tables                                           | any affected-row count on the SQLite dialect (cascading deletes, search indexing)                                                                                                        |
| `bun:sqlite` | `{ readonly: true, create: true }` now throws a `TypeError`                                                                                                               | none today: `sql/sqlite-reader.ts` opens `create: false`, the backup workspace `readonly` alone                                                                                          |
| `bun:sqlite` | `PRAGMA hard_heap_limit` / `soft_heap_limit` are accepted but no longer enforced                                                                                          | none                                                                                                                                                                                     |
| `Bun.SQL`    | `affectedRows` is now populated on PostgreSQL and SQLite; `tx.close({ timeout })` rolls back instead of committing; the `PASSWORD` environment variable is no longer read | the PostgreSQL dialect, which connects through `DATABASE_URL`                                                                                                                            |
| `bun check`  | many TS2321 / TS2589 / TS2367 false positives and misses fixed; faster, lower peak memory                                                                                 | the `TypeScript` gate (ADR-044) — a newly reported error is a real one                                                                                                                   |
| `bun.lock`   | output is deterministic; peer resolution closer to pnpm; unknown install flags now error                                                                                  | the bump moved only `@types/bun` / `bun-types` (1.4.3 → 1.4.4)                                                                                                                           |
| `--compile`  | stability fixes; under `--disallow-code-generation-from-strings=strict` only, a compiled executable no longer runs JS/TS from disk                                        | the binary does not set that flag, so `sovrium start app.ts` still imports the config                                                                                                    |
| `bun fmt`    | new: a Prettier-compatible formatter that reads `.prettierrc*` and `.prettierignore`                                                                                      | the repository formatter since this bump ([ADR-049](../../architecture/decisions/049-bun-fmt-formatter.md), [`bun-fmt.md`](../quality/bun-fmt.md)): a Bun bump can now change formatting |

## Key Differences from Typical Stacks

- **NOT Node.js** — Use Bun exclusively
- **NOT npm/yarn/pnpm** — Use `bun install`, `bun add`, `bun remove`
- **NOT npx** — Use `bunx` for one-off commands
- **NOT ts-node** — Bun executes TypeScript natively
- **NOT nodemon** — Use `bun --watch` for a plain script. Sovrium's own dev loop is
  `sovrium start --watch`, which uses neither `bun --watch` nor `bun --hot` — see
  "Watch mode" above for why.

## References

- Official docs: https://bun.sh/docs
- LLM-optimized: https://bun.sh/llms.txt
- Package manager: https://bun.sh/docs/cli/install
