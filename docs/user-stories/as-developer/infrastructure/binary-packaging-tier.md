# Binary Packaging Tier

> **Feature Area**: Infrastructure / Distribution - Compiled-Binary Packaging Integrity
> **Schema**: N/A (packaging integrity is verified at runtime against a compiled binary, not declared in app schema)
> **API Routes**: `GET /assets/output.css`, `GET /assets/client.js`, `GET /assets/islands/*`, `GET /assets/language-switcher.js`
> **Build target**: `bun run build:binary` (Bun's native `bun build --compile`)
> **E2E Specs**: `specs/infrastructure/binary-packaging-tier/cli-command-parity.spec.ts`, `specs/infrastructure/binary-packaging-tier/themed-css-pipeline.spec.ts`, `specs/infrastructure/binary-packaging-tier/embedded-asset-serving.spec.ts`, `specs/infrastructure/binary-packaging-tier/runtime-integrity.spec.ts`, `specs/infrastructure/binary-packaging-tier/typescript-validator-lib-types.spec.ts`

---

## Overview

Sovrium ships as a **standalone binary** (`bun build --compile`) as its primary distribution channel. The binary embeds the entire runtime — CLI command surface, migrations, client bundles, example template trees (including each template's `CLAUDE.md`), the agent skills and the config editor agent file, the native-free CSS engine, and the pre-built island bundle — into a single executable that runs with no Bun or Node.js on the target host.

This story is the **single authority** for compiled-binary packaging integrity. It covers two concerns:

1. **Command-surface integrity** — that `--version`, `validate`, `build`, `schema`, and `init` are recognized in binary mode and emit output equivalent to the from-source runtime, sourced from the artifacts the binary _embeds_ (schema definition, example template trees and their per-template Claude bundle, validation logic).
2. **Embedded-payload & runtime integrity** — that the embedded artifacts are present, served correctly over HTTP from a binary-launched server, and behave identically when the operator runs the binary from an arbitrary working directory (not the repo root).

### Why a clean-working-directory harness matters

The compiled binary, in `isCompiled` mode, must read its embedded assets — never the repo's on-disk `dist/`, `src/`, or `specs/` trees. A binary launched from the repo root can silently fall back to reading repo files that won't exist on a user's machine, masking a packaging defect. The clean-working-directory specs in this tier (`CLI-PACKAGING-ASSET-*` and `CLI-PACKAGING-RUNTIME-007..009`) therefore spawn the binary inside a **fresh `mkdtemp` directory** with `cwd` set to that temp dir — the only assets reachable are the ones genuinely embedded in the executable. The clean-temp-dir invariant is the hard rule that makes the embedded-vs-disk distinction observable. The command-surface, themed-CSS, and artifact-integrity specs run from the repo root.

### What must NOT be embedded (payload hygiene)

The specs in this story assert that everything required IS embedded. The inverse
guarantee, that nothing **un**required is embedded, is held one level earlier, in
the generator.

`scripts/build/generate-embedded-static-assets.ts` walks `src/templates/` and
applies the repository's own `.gitignore` rules: what git ignores (the runtime
data directory `.sovrium/`, `.env`, `.DS_Store`, `node_modules/`) is never
embedded, and the tracked dotfiles a template ships (`public/.gitkeep`) are. An
unreadable `.gitignore` fails the build.

The coverage is a unit test, `scripts/build/generate-embedded-static-assets.test.ts`
(ADR-010): given a template tree that _contains_ a `.sovrium/` directory, the
emitted file list must exclude it. An end-to-end assertion on a built binary
would pass vacuously on a clean checkout. The committed manifest is checked there
too.

### Spec-ID scheme

Packaging-integrity specs use a grouped `CLI-PACKAGING-*` prefix, partitioned by concern. The `CLI-` domain prefix is required by the content-quality spec-ID prefix allowlist (`APP-`, `API-`, `CLI-`, `MIGRATION-`, `ADMIN-`, `STATIC-`); the `PACKAGING-{CLI,CSS,ASSET,RUNTIME}` suffix preserves the grouped scheme. All four groups exercise the compiled CLI binary, so `CLI-` is the natural domain.

- `CLI-PACKAGING-CLI-*` — command-surface integrity.
- `CLI-PACKAGING-CSS-*` — the native-free themed CSS pipeline served over HTTP by a binary-launched server.
- `CLI-PACKAGING-ASSET-*` — embedded client bundles, island chunks, and language-switcher script served over HTTP from a clean cwd.
- `CLI-PACKAGING-RUNTIME-*` — binary process lifecycle: artifact integrity (RUNTIME-001..006) plus clean-cwd reachability / embedded-vs-disk isolation / determinism (RUNTIME-007..009).

The clean-cwd specs drive the binary through the shared `spawnBinaryInTempDir(args, opts)` harness in `specs/fixtures/cli.ts`. The command-surface and themed-CSS specs use the existing `captureCliCommand` / local `startServerProcess` harnesses. Every binary-execution spec gates on `requireExecutableBinary` (also in `specs/fixtures/cli.ts`), which throws if the binary is absent and skips only on a host that cannot execute the produced binary (e.g. unsigned Mach-O on macOS 26.x).

---

## US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-001: CLI command parity

> **CLI command-surface integrity for the compiled binary** (`@packaging` tier).

**As a** developer distributing Sovrium as a standalone binary,
**I want to** run every supported CLI command through the compiled binary and get output equivalent to the from-source runtime,
**so that** I can trust that a customer who downloads the binary gets the same command behavior I see in development — because the schema definition, example template trees (with their Claude bundle), and validation logic are genuinely embedded in the executable.

### How It Works

The compiled binary is invoked for each supported command and its output is checked for correctness (and, for `schema`/`--version`, byte-equivalence with the from-source runtime). Because the binary cannot read the repo's TypeScript sources, any command that produces correct output proves the relevant payload is genuinely embedded.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                                                          | Status |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-PACKAGING-CLI-001          | `sovrium --version` exits 0 and prints a semver (version is embedded, not derived at runtime)                                                                                                                                                      | ✅     |
| CLI-PACKAGING-CLI-002          | `sovrium schema` prints valid JSON Schema sourced from the embedded definition (`$schema`/`type`/`properties` present)                                                                                                                             | ✅     |
| CLI-PACKAGING-CLI-003          | `sovrium validate <config>` validates a valid config against the embedded schema and exits 0                                                                                                                                                       | ✅     |
| CLI-PACKAGING-CLI-004          | `sovrium` recognizes the `start` command surface (config-load path validated without binding a port)                                                                                                                                               | ✅     |
| CLI-PACKAGING-CLI-005          | `sovrium build <config>` recognizes the build command surface (static-site build completes or command is recognized)                                                                                                                               | ✅     |
| CLI-PACKAGING-CLI-006          | `sovrium init --template website` scaffolds a config from the embedded example templates                                                                                                                                                           | ✅     |
| CLI-PACKAGING-CLI-007          | `sovrium init --template website` from the binary writes `CLAUDE.md`, the embedded agent skills (`.claude/skills/sovrium-app/SKILL.md`) and the config editor agent file, byte-identical to its source (`.claude/agents/sovrium-config-editor.md`) | ✅     |
| CLI-PACKAGING-CLI-008          | Binary and from-source `schema`/`--version` output are identical (same top-level key set, same version)                                                                                                                                            | ✅     |
| CLI-PACKAGING-CLI-009          | `sovrium mcp` answers a stdio JSON-RPC session from the binary, with stdout carrying JSON only                                                                                                                                                     | ✅     |
| CLI-PACKAGING-CLI-010          | `sovrium docs search <term>` searches every embedded article body and names real addresses                                                                                                                                                         | ✅     |
| CLI-PACKAGING-CLI-011          | `sovrium docs <section>/<slug>` renders an article byte-identically to the from-source runtime                                                                                                                                                     | ✅     |
| CLI-PACKAGING-CLI-012          | `sovrium docs --full` renders the whole embedded manual as prose, not headings alone                                                                                                                                                               | ✅     |
| CLI-PACKAGING-CLI-013          | `sovrium docs --export <dir>` writes the same files byte for byte as the from-source runtime                                                                                                                                                       | ✅     |
| CLI-PACKAGING-CLI-014          | `sovrium changelog` prints the entry of the binary's own version, and one release byte-identically to the from-source runtime                                                                                                                      | ✅     |
| CLI-PACKAGING-CLI-015          | `sovrium restart` from the binary starts a new server from the same binary, with no Sovrium source or `bun` needed                                                                                                                                 | ✅     |
| CLI-PACKAGING-CLI-REGRESSION   | Complete binary CLI command-surface workflow passes regression test                                                                                                                                                                                | ✅     |
| CLI-PACKAGING-CLI-REGRESSION-2 | The binary's `sovrium mcp` stdio surface, split from the GREEN roll-up above                                                                                                                                                                       | ⏳     |
| CLI-PACKAGING-CLI-REGRESSION-3 | The binary's embedded-manual surface, split from the GREEN roll-up above                                                                                                                                                                           | ✅     |
| CLI-PACKAGING-CLI-REGRESSION-4 | The binary's manual export, split from the GREEN manual roll-up above                                                                                                                                                                              | ✅     |
| CLI-PACKAGING-CLI-REGRESSION-5 | The binary scaffolds a template with its embedded agent skills, split from the GREEN main regression                                                                                                                                               | [ ]    |
| CLI-PACKAGING-CLI-REGRESSION-6 | The binary prints its own release notes from a clean directory, split from the GREEN roll-up above                                                                                                                                                 | [ ]    |
| CLI-PACKAGING-CLI-REGRESSION-7 | The binary restarts its own server from a clean directory, split from the GREEN roll-up above                                                                                                                                                      | [ ]    |

### Implementation References

- E2E spec: `specs/infrastructure/binary-packaging-tier/cli-command-parity.spec.ts`
- Harness: `captureCliCommand` from `specs/fixtures/cli.ts` (spawns the binary directly when given an absolute path)
- Binary build: `bun run build:binary` (`bun build --compile`)
- Embedded runtime assets: `src/infrastructure/assets/embedded-runtime-assets.ts` (`getRuntimeAssets`)
- Compiled-mode detection: `isCompiled` from `src/infrastructure/process/package-paths.ts`

---

## US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-002: Themed CSS pipeline

> **Native-free themed CSS served by a binary-launched server** (`@packaging` tier).

**As a** developer distributing Sovrium as a standalone binary,
**I want to** start a server from the binary in a clean working directory and have the native-free CSS engine serve a complete, themed stylesheet over HTTP,
**so that** end users see correctly styled pages even though the binary cannot load the native `.node` CSS addons.

### How It Works

`sovrium start <config>` is launched from the compiled binary against a themed config. The binary boots the HTTP server and `GET /assets/output.css` returns the compiled, cascade-layered stylesheet produced by the native-free engine (build-time candidate scan unioned with the operator's authored utility classes).

### Acceptance Criteria

| Spec ID                      | Criterion                                                                                                                                                                                                                                          | Status |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-PACKAGING-CSS-001        | Binary `sovrium start` boots the HTTP server and answers a root request with a 2xx–4xx (never a crash at the CSS phase)                                                                                                                            | ✅     |
| CLI-PACKAGING-CSS-002        | `GET /assets/output.css` from the binary server returns 200, `Content-Type: text/css`, and a non-empty (>1 KB) body                                                                                                                                | ✅     |
| CLI-PACKAGING-CSS-003        | The served stylesheet contains `@layer` and never contains `CSS compilation failed` or a raw `ResolveMessage`                                                                                                                                      | ✅     |
| CLI-PACKAGING-CSS-004        | A config with a custom `design:` block produces `--color-*` design tokens with the configured hex values emitted verbatim                                                                                                                          | ✅     |
| CLI-PACKAGING-CSS-005        | The served stylesheet includes utility selectors for classes used by the app's pages AND by its interactive island components                                                                                                                      | ✅     |
| CLI-PACKAGING-CSS-006        | Compiled binary CSS for the default-theme app is equivalent to dev/from-source CSS (same `@theme` tokens, same `@layer` set, binary selector set ⊆ dev set)                                                                                        | ✅     |
| CLI-PACKAGING-CSS-007        | Fail-fast: if native-free compilation fails, the binary serves the embedded fallback CSS and logs an actionable error, never an empty stylesheet                                                                                                   | ✅     |
| CLI-PACKAGING-CSS-008        | Binary-served CSS emits the runtime-composed arbitrary-var popup-surface utilities (`var(--sv-bg-overlay,` / `var(--sv-border,` / `var(--shadow-lg,`), recoverable only via the build-time arbitrary-var safelist, so a popup is never transparent | ✅     |
| CLI-PACKAGING-CSS-REGRESSION | Complete binary-served themed-CSS workflow passes regression test                                                                                                                                                                                  | ✅     |

### Implementation References

- E2E spec: `specs/infrastructure/binary-packaging-tier/themed-css-pipeline.spec.ts`
- Harness: local `startServerProcess` helper (spawns the binary or the from-source CLI; used for the binary-vs-dev equivalence check)
- Native-free CSS compiler: `src/infrastructure/css/native-free-compiler.ts`
- Build-time CSS assets: `src/infrastructure/css/generated-css-assets.generated.ts`
- Pipeline branch: `src/infrastructure/css/compiler.ts` (`compileCSSRaw` branches on `isCompiled`)
- CSS route: `src/infrastructure/server/route-setup/static-assets.ts` (`/assets/output.css`)
- Test fixture: `specs/fixtures/themed-binary-app.yaml`

---

## US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-003: Embedded asset serving

> **Embedded client bundles and island chunks served over HTTP** (`@packaging` tier).

**As a** developer distributing Sovrium as a standalone binary,
**I want to** have the binary serve its embedded client runtime, island bundle, and language-switcher script over the standard asset routes,
**so that** interactive pages hydrate correctly on an end user's browser without any repo `dist/` directory present on the host.

### How It Works

With a server launched from the binary in a clean temp dir via the shared `spawnBinaryInTempDir` harness, the client-side payloads embedded at compile time are requested over their real routes: `/assets/client.js`, `/assets/islands/island-entry.js`, and `/assets/language-switcher.js`. Each must respond 200 with a JavaScript content type and a non-empty body sourced from the embedded asset map (`isCompiled` path), never from disk.

#### Deploy-safe caching (ASSET-007..011)

The four client entries have stable names, but the island entry imports content-hashed chunks that every release replaces. A browser that kept an old entry would import chunks the server does not have, and every island on the page would stay unmounted. The contract:

1. **Hashed entries.** Each entry is also published under a content-hashed name, and the rendered HTML references that name. HTML is not long-cached, so each deploy's pages ask for that deploy's entries. Hashed entries are `immutable`, like the chunks.
2. **Revalidating aliases.** The unhashed names keep answering for one release, for HTML a browser cached before the upgrade, served `no-cache` with an `ETag` so every use revalidates (a cheap 304 when nothing changed).
3. **One-time recovery.** If a dynamically imported chunk still fails, the island loader reloads the page once; a `sessionStorage` guard stops a chunk that keeps failing from reloading in a loop.

Harness limit: a genuinely stale entry needs two releases' chunk sets, which one binary cannot serve, so ASSET-010/011 inject the chunk 404 with a Playwright route on the accordion island's chunk.

**Page search (ASSET-012/013).** A site with a page-scoped `search-input` gets a search index and a small browser runtime at `/sovrium-search/index.json` and `/sovrium-search/runtime.js`, generated at `start` (under the data directory) and at `build` (into the output directory). The runtime (`src/presentation/islands/search/page-search-runtime-entry.ts`) is prebuilt with the other client payloads (`dist/page-search-runtime.js`) and embedded in the binary; a source checkout still compiles it on the fly.

These two specs need more than a clean cwd. `./sovrium` sits at the repository root, beside `src/`, so a binary run from there finds the source file and would hide a missing embed. ASSET-012/013 therefore copy the binary into a directory of its own and run it against a one-file docs app, written by the spec, in another — the layout of a release download, Homebrew, Scoop and the Docker image.

**One island runtime per document (ASSET-015).** A served page loads the island runtime by its content-hashed name, `island-entry-<hash>.js`, pinned `immutable`. The runtime is downloaded once per document, under the name the page used, however many client-side swaps follow; the `no-cache` alias `island-entry.js` (ASSET-007) is only ever reached by HTML cached from an older release. A page holding no island downloads no island script at all and only names the runtime's hashed file in an inert `<template data-island-entry>`; the first swap that brings an island in imports it under that name, so the one download moves from the page load to that swap. Only a compiled or bundled build serves the entry under two names, which is why this lives in the binary tier rather than with client-side navigation.

**Authentication at boot (ASSET-014).** An app that declares `auth:` loads the authentication module during boot, through a lazy import. The passkey plugin needs the `reflect-metadata` polyfill installed before one of its packages loads, so the polyfill is loaded from a module of its own, first in the plugin, an order the bundler keeps. ASSET-014 runs a copy of the binary from a directory of its own against `specs/fixtures/auth-binary-app.yaml` (email-and-password sign-in) and asserts the server comes up, `/api/health` answers 200, and the `/login` form mounts with its email and password fields.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                                                                                                                                                                                | Status |
| ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-PACKAGING-ASSET-001        | `GET /assets/client.js` from the binary server returns 200 with a JavaScript content type and a non-empty body                                                                                                                                                                                           | ✅     |
| CLI-PACKAGING-ASSET-002        | `GET /assets/islands/island-entry.js` returns 200 with a JavaScript content type and a non-empty body from the embedded island bundle                                                                                                                                                                    | ✅     |
| CLI-PACKAGING-ASSET-003        | `GET /assets/language-switcher.js` returns 200 with a JavaScript content type and a non-empty body                                                                                                                                                                                                       | ✅     |
| CLI-PACKAGING-ASSET-004        | A request for a non-existent island chunk (`/assets/islands/does-not-exist.js`) returns 404: the embedded lookup fails closed instead of crashing                                                                                                                                                        | ✅     |
| CLI-PACKAGING-ASSET-005        | BFS-crawl of the island import graph from `island-entry.js`: every reachable chunk is 200 + JavaScript content-type + non-empty                                                                                                                                                                          | ✅     |
| CLI-PACKAGING-ASSET-006        | `/controls` hydrates in a real browser against the binary: at least one island reaches `data-island-ready` with zero module/MIME console errors                                                                                                                                                          | ✅     |
| CLI-PACKAGING-ASSET-007        | The unhashed entry names (`/assets/islands/island-entry.js`, `/assets/client.js`, `/assets/language-switcher.js`, `/assets/scroll-animation.js`) still answer for one release as aliases, served `cache-control: no-cache` with an `ETag`; a request carrying that `ETag` in `If-None-Match` answers 304 | ✅     |
| CLI-PACKAGING-ASSET-008        | The rendered HTML references each of those four entries by a content-hashed name (`island-entry-<hash>.js`, `client-<hash>.js`, `language-switcher-<hash>.js`, `scroll-animation-<hash>.js`) and never by its unhashed name, so every deploy changes the URL a page asks for                             | ✅     |
| CLI-PACKAGING-ASSET-009        | A content-hashed entry answers 200 with `cache-control: public, max-age=31536000, immutable` and the same bytes as its unhashed alias; the content-hashed chunks the island entry imports stay `immutable`                                                                                               | ✅     |
| CLI-PACKAGING-ASSET-010        | When a page's island chunk fails to load (a browser still holding an entry from a previous release), the island loader reloads the page once and every island mounts on the reloaded page, with no hard refresh                                                                                          | ✅     |
| CLI-PACKAGING-ASSET-011        | A chunk that keeps failing reloads the page only once, never in a loop: the reloaded page stays put, the islands whose chunks load still mount, and the failed island keeps its server-rendered markup                                                                                                   | ✅     |
| CLI-PACKAGING-ASSET-012        | An installed binary (nothing beside the executable) starting a docs app with a page-scoped search box logs no `Search index not built` line, serves `/sovrium-search/index.json` listing the home page by title, and serves `/sovrium-search/runtime.js` as a non-empty script                           | ✅     |
| CLI-PACKAGING-ASSET-013        | An installed binary building that docs app exits 0 and writes `dist/sovrium-search/index.json` listing the home page by title, with a non-empty `runtime.js` beside it                                                                                                                                   | ✅     |
| CLI-PACKAGING-ASSET-014        | An installed binary starting an app that declares email-and-password sign-in comes up without `Authentication module could not be loaded`, answers 200 on `/api/health`, and mounts the `/login` form with its email and password fields                                                                 | ✅     |
| CLI-PACKAGING-ASSET-015        | A page with no island downloads no island runtime; a swap to a page carrying one downloads it once, under the hashed name the first page named, never as the unhashed `island-entry.js`                                                                                                                  | ✅     |
| CLI-PACKAGING-ASSET-REGRESSION | Complete embedded-asset serving workflow passes regression test                                                                                                                                                                                                                                          | ✅     |

### Implementation References

- E2E spec: `specs/infrastructure/binary-packaging-tier/embedded-asset-serving.spec.ts`
- Shared harness: `specs/fixtures/cli.ts` — `spawnBinaryInTempDir(binaryPath, args, opts)`
- Asset routes: `src/infrastructure/server/route-setup/static-assets.ts` (`/assets/client.js`, `/assets/islands/*`, `/assets/language-switcher.js`, `/assets/scroll-animation.js`)
- Entry script tags: `src/presentation/render/page/dynamic-page.tsx`, `src/presentation/render/page/page-body-scripts.tsx`
- Island loader: `src/presentation/islands/island-client.tsx`
- Caching fixture: `specs/fixtures/asset-cache-binary-app.yaml`
- Embedded runtime assets: `src/infrastructure/assets/embedded-runtime-assets.ts` (`getRuntimeAssets`)
- Island entry (compiled): `island-entry.js` served at `/assets/islands/island-entry.js`
- Page search generation: `src/application/use-cases/server/generate-search-index.ts` (`readRuntimeJs`, via the `StaticSiteGenerator` port), called by `prebuild-search-index.ts` at `start` and by `src/index.ts` at `build`
- Package root in compiled mode: `SOVRIUM_PACKAGE_ROOT` in `src/infrastructure/process/package-paths.ts` (the executable's directory)
- Page search runtime source (embedded / `dist/` / on-the-fly): `src/infrastructure/assets/page-search-runtime.ts`, prebuilt by `scripts/lib/runtime-assets.ts`
- Page search fixture: the one-file docs app inlined in `specs/infrastructure/binary-packaging-tier/embedded-asset-serving.spec.ts` (`DOCS_APP_YAML`, home page title `DOCS_HOME_TITLE`)

---

## US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-004: Runtime integrity

> **Process lifecycle and embedded-vs-disk isolation** (`@packaging` tier).

**As a** developer distributing Sovrium as a standalone binary,
**I want to** confirm the binary process behaves correctly across its lifecycle from a clean working directory and never depends on the repo source tree,
**so that** I can certify the artifact is self-contained before publishing a release.

### How It Works

This story carries two kinds of guarantee. The artifact-integrity specs (RUNTIME-001..006) run from the repo root with the existing `captureCliCommand` harness: the build produces a single native executable, the executable's header is platform-correct, and build artifacts are excluded from the source tree and npm manifest. The clean-working-directory specs (RUNTIME-007..009) spawn the binary inside a fresh `mkdtemp` cwd via `spawnBinaryInTempDir` and assert the server is reachable on its advertised URL, serves embedded assets with no repo `dist/`/`src/`/`specs/` present, and produces byte-deterministic CSS across independent temp dirs (no working-directory contamination). The clean-cwd harness is the hard rule that makes the embedded-vs-disk distinction observable. The two arch-specific specs (RUNTIME-003 Linux x64, RUNTIME-004 Linux arm64) skip on non-matching hosts.

RUNTIME-010 covers the scripts a page carries inline. The release binary is minified, and a dev run is not, so a page script that calls a helper by its source name works from source and would break only in the release build. The spec boots the binary on a page holding such a form, picks a PNG (kept, chip drawn, no script error), then an SVG (refused with the field's own message, which proves the rule ran). The same flow from source is `APP-FORMS-283` in `specs/forms/file-uploads.spec.ts`.

### Acceptance Criteria

| Spec ID                          | Criterion                                                                                                                                            | Status |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-PACKAGING-RUNTIME-001        | `bun run build:binary` produces a single executable file (>1 MB) in the project root                                                                 | ✅     |
| CLI-PACKAGING-RUNTIME-002        | The binary is a native executable (ELF / Mach-O / universal header) that runs without Bun or Node.js installed                                       | ✅     |
| CLI-PACKAGING-RUNTIME-003        | On Linux x64 the binary is executable and carries the ELF magic                                                                                      | ✅     |
| CLI-PACKAGING-RUNTIME-004        | On Linux arm64 the binary is executable and carries the ELF magic                                                                                    | ✅     |
| CLI-PACKAGING-RUNTIME-005        | On macOS the binary is executable and carries Mach-O / universal magic                                                                               | ✅     |
| CLI-PACKAGING-RUNTIME-006        | Build artifacts are excluded from version control (`.gitignore`) and the npm `files` manifest                                                        | ✅     |
| CLI-PACKAGING-RUNTIME-007        | A server started from the binary in a clean temp dir is reachable on its advertised startup URL and answers `GET /` within the timeout               | ✅     |
| CLI-PACKAGING-RUNTIME-008        | Asset serving works when the binary's `cwd` is a temp dir with no `dist/`, `src/`, or `specs/`, proving embedded-asset reads                         | ✅     |
| CLI-PACKAGING-RUNTIME-009        | The same binary launched from two independent temp dirs serves byte-identical `/assets/output.css` for the same config (deterministic)               | ✅     |
| CLI-PACKAGING-RUNTIME-010        | On a page served by the binary, a form field with an `accept` list keeps an accepted file and refuses another, with no script error                  | ✅     |
| CLI-PACKAGING-RUNTIME-011        | Starting the compiled binary twice (a fresh database, then a restart over it) leaves no unpacked `sovrium-migrations-*` folder in the temp directory | ✅     |
| CLI-PACKAGING-RUNTIME-012        | The compiled binary runs a code step that awaits context.actions and returns its output, so the code-step worker is embedded in the binary           | ✅     |
| CLI-PACKAGING-RUNTIME-REGRESSION | Complete runtime-integrity workflow passes regression test                                                                                           | ✅     |

### Implementation References

- E2E spec: `specs/infrastructure/binary-packaging-tier/runtime-integrity.spec.ts`
- Artifact-integrity harness: `captureCliCommand` from `specs/fixtures/cli.ts` (RUNTIME-001..006)
- Clean-cwd harness: `spawnBinaryInTempDir(binaryPath, args, opts)` from `specs/fixtures/cli.ts` (RUNTIME-007..009)
- Binary build: `bun run build:binary` (`bun build --compile`)
- Asset routes: `src/infrastructure/server/route-setup/static-assets.ts` (`/assets/output.css`, `/assets/islands/*`)
- Embedded runtime assets: `src/infrastructure/assets/embedded-runtime-assets.ts` (`getRuntimeAssets`)
- Compiled-mode detection: `isCompiled` from `src/infrastructure/process/package-paths.ts`
- Distribution manifest: `package.json` `files` field; `.gitignore` excludes `/sovrium`, `sovrium-*`, `*.bin`

---

## US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-005: TypeScript validator lib types

> **Standard-library `lib.*.d.ts` reachability inside the compiled binary's TypeScript validator** (`@packaging` tier).

**As a** developer distributing Sovrium as a standalone binary,
**I want to** ship an `app.yaml` whose `runTypescript` action bodies reference the standard ES `lib.*.d.ts` generics — `Record<K, V>`, `Partial<T>`, `Pick<T, K>`, `Omit<T, K>`, `Promise<T>`, `Map<K, V>`, `Set<T>` — and have the compiled binary accept them at boot,
**so that** customer automations that type their `execute()` locals and return values with the universal lib-es5 / lib-es2015 idioms validate identically whether sovrium runs from source (`bun run start`) or as the compiled binary (`sovrium start app.yaml`).

### How It Works

The TypeScript validator at `src/infrastructure/automations/typescript-validator/layer.ts` runs `ts.createProgram` over an in-memory virtual file system whose `CompilerHost` reads the standard `lib.*.d.ts` corpus on demand. The corpus is embedded in the engine (`embedded-ts-lib-types.generated.ts`), alongside the migrations, client bundles, agent templates and example configs, and surfaced through the CompilerHost's `readFile` / `fileExists` hooks, so the binary needs no `node_modules/` on the host.

The behavior contract is: any `app.yaml` accepted by `sovrium start` from source MUST be accepted by the compiled binary too.

This story locks the contract via three @spec rows that spawn the binary in a fresh `mkdtemp` cwd (the @packaging clean-cwd harness used by `US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-004` runtime-integrity rows) and assert the binary boots its HTTP listener against an `app.yaml` whose `runTypescript` body references the relevant generic. If the embedded lib corpus is missing, `sovrium start` exits 1 before `spawnBinaryInTempDir` can resolve the advertised URL, and the test fails.

### Acceptance Criteria

| Spec ID                                   | Criterion                                                                                                                                                                            | Status |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| CLI-PACKAGING-TS-VALIDATOR-LIB-001        | Compiled binary in a clean temp dir accepts an `app.yaml` whose `runTypescript` body returns `Record<string, unknown>`: embedded `lib.es5.d.ts` is read by the binary's CompilerHost | ✅     |
| CLI-PACKAGING-TS-VALIDATOR-LIB-002        | Compiled binary accepts a body that uses `Promise<T>` as an explicit return-type annotation, so embedded `lib.es2015.promise.d.ts` is reachable                                      | ✅     |
| CLI-PACKAGING-TS-VALIDATOR-LIB-003        | Compiled binary accepts a body that constructs and annotates `Map<K, V>` and `Set<T>`, so embedded `lib.es2015.collection.d.ts` is reachable                                         | ✅     |
| CLI-PACKAGING-TS-VALIDATOR-LIB-REGRESSION | Complete binary-mode standard-library reachability workflow passes regression test                                                                                                   | ✅     |

### Implementation References

- E2E spec: `specs/infrastructure/binary-packaging-tier/typescript-validator-lib-types.spec.ts`
- Source-mode sibling: `specs/automations/actions/code.spec.ts` (`APP-AUTOMATION-ACTION-CODE-LIB-001..002`) — locks the `Record` + `Partial`/`Pick`/`Omit` cluster against the validator running from `bun run start`
- TypeScript validator: `src/infrastructure/automations/typescript-validator/layer.ts` and the virtual compiler host beside it, where `lib.*.d.ts` resolution happens
- Clean-cwd harness: `spawnBinaryInTempDir(binaryPath, args, opts)` from `specs/fixtures/cli.ts`
- Binary build: `bun run build:binary` (`bun build --compile`)
- Embedded runtime assets: `src/infrastructure/assets/embedded-runtime-assets.ts` (`getRuntimeAssets`)
- Compiled-mode detection: `isCompiled` from `src/infrastructure/process/package-paths.ts`

---

## US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-006: Image transform pipeline

**As a** self-hoster running the distributed binary,
**I want to** have image transforms actually transform images,
**so that** the resize and format-conversion features I configured produce the images I
asked for rather than silently returning the originals.

### What the specs assert

Image transforms run on the runtime's own image support (`Bun.Image`), which the binary
carries. A transform that quietly returned the original bytes would still answer `200` with
a plausible `Content-Type` and a non-empty body, so the specs assert the DECODED DIMENSIONS
and the CONTAINER FORMAT of the returned bytes, against a deliberately non-square 400x100
source that a passthrough gives away immediately.

### Acceptance Criteria

| Spec ID                        | Criterion                                                                                                                                     | Status |
| ------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-PACKAGING-IMAGE-001        | The compiled binary actually resizes a stored image: `?width=200` on a 400x100 PNG returns bytes decoding to exactly 200x50, aspect preserved | ✅     |
| CLI-PACKAGING-IMAGE-002        | Binary `?format=webp` returns bytes carrying the WebP container magic, not the stored PNG                                                     | ✅     |
| CLI-PACKAGING-IMAGE-003        | Binary `?format=avif` is refused with 400: AVIF is withdrawn, and the refusal is identical on every host                                      | ✅     |
| CLI-PACKAGING-IMAGE-REGRESSION | Complete binary image-transform workflow, including resize and transcode composed in one request                                              | ✅     |

### Implementation References

- E2E spec: `specs/infrastructure/binary-packaging-tier/image-transform-pipeline.spec.ts`
- Byte oracles: `specs/fixtures/image.ts` (`makeTestPng`, `readPngDimensions`, `detectImageFormat`) — dependency-free, so they run under the specs' Node runtime
- Source-mode sibling: `specs/buckets/image-transforms/on-the-fly-image-resize.spec.ts` — the SAME oracle from source.
- Clean-cwd harness: `spawnBinaryInTempDir(binaryPath, args, opts)` from `specs/fixtures/cli.ts`
- Binary build: `bun run build:binary` (`bun build --compile`)
- Image pipeline: `src/infrastructure/storage/{image-processor,image-transform-live,apply-image-transform}.ts`

---

## US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-007: TypeScript config authoring

**As a** developer authoring a Sovrium app in TypeScript,
**I want to** source the types from the binary I already installed,
**so that** I can get full editor checking without a `package.json`, a
`node_modules/`, or any npm step at all.

### How the types reach the author

The standalone binary leaves bare-package specifiers unresolved, so a config cannot import
a **value** from a package. Authors write `import type { AppConfig } from 'sovrium'` plus
`satisfies`, and two independent halves make that work:

- **Runtime.** `import type` is stripped at transpile time, so the binary never attempts
  to resolve the specifier.
- **Editor.** The declaration only has to be _in the tsc program_ — not in
  `node_modules`, not behind a `paths` mapping. A `declare module 'sovrium'`
  file plus a `tsconfig.json` whose default glob picks it up is sufficient.

Hence `sovrium types` emits **two** files. Emitting only the declaration leaves
every config failing with TS2307.

### Acceptance Criteria

| ID                      | Criterion                                                                                                                                                                 | Status |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------ |
| CLI-PACKAGING-TYPES-001 | `sovrium types` emits both the declaration and a tsconfig into an empty directory                                                                                         | ⏳     |
| CLI-PACKAGING-TYPES-002 | The generated declaration exports types only — never a value                                                                                                              | ⏳     |
| CLI-PACKAGING-TYPES-003 | A generated workspace type-checks clean AND catches a misspelled property                                                                                                 | ⏳     |
| CLI-PACKAGING-TYPES-004 | `sovrium validate app.ts` exits 0 with no `package.json` and no `node_modules`                                                                                            | ⏳     |
| CLI-PACKAGING-TYPES-005 | A VALUE import from `sovrium` fails at type-check, not at boot                                                                                                            | ⏳     |
| CLI-PACKAGING-TYPES-006 | The documented `context.actions` call compiles under the tsconfig the same command emits                                                                                  | ⏳     |
| CLI-PACKAGING-TYPES-007 | An automation type-checks with `trigger` and with `triggers` alike                                                                                                        | ⏳     |
| CLI-PACKAGING-TYPES-008 | An automation step that omits a key with a default type-checks clean                                                                                                      | ⏳     |
| CLI-PACKAGING-TYPES-009 | `sovrium docs config` describes `automations[].trigger`                                                                                                                   | ⏳     |
| CLI-PACKAGING-TYPES-010 | A config typed `satisfies AppConfig` whose automation step misspells its `type` or its `operator` fails type-check, and the same step written correctly type-checks clean | ⏳     |
| CLI-PACKAGING-TYPES-011 | A `loop` step type-checks with the props of its own operator, and refuses a misspelt key or the props of the other operator                                               | ⏳     |

### The types describe the config as it is written

A schema has two sides: the shape an author writes, and the shape the engine
holds once it has decoded it, with every default filled in and a single
`trigger` folded into `triggers`. The binary validates the written side, the
manual documents it and `sovrium schema` emits it. A declaration describing the
decoded side instead refuses configs the binary accepts: `trigger` becomes an
unknown key, and every key with a default becomes one the author must write.
TYPES-007 and TYPES-008 pin the written side, each paired with a misspelling
that must still be refused, so an open or `any`-shaped type cannot satisfy them.
TYPES-009 pins the same rule for the option lookup, which answers by the path
the config writes. Refusing a config that declares both `trigger` and
`triggers` stays `sovrium validate`'s job; the types need not express it.

TYPES-010 pins the same rule one level up. The automation step schema's
written side is too large for TypeScript to spell out, so `AppConfig` — the
written app — takes its automations from `AutomationConfig`: both describe steps
from one source and cannot drift (DEC-895). App-level `components` stay loosely
typed: a component template's props accept `$variable` placeholders at every
position, which a strict written type cannot express.

TYPES-011 pins the two operators of a `loop` step. `each` walks `items` and
`repeat` runs `times` times, so the written step is a union of two shapes and
`operator` decides which props are legal. The criterion pairs both clean runs
with a misspelt key and with `repeat`'s props written under `operator: 'each'`,
so neither an open props type nor a merge of the two operators' props can
satisfy it.

### Why TYPES-002 is the load-bearing criterion

With a declaration exporting both `AppConfig` and a `defineConfig` helper, tsc
exits 0 and the binary exits 1. Type-checking clean and then dying at boot is the
worst outcome, because it defers the error past the point where the author is
looking.

Keeping values out of the emitted declaration makes a value import unreachable
_by construction_ — it fails type-check for the ordinary reason that no such
export exists. TYPES-005 asserts that from the author's side; TYPES-002 asserts
the property that guarantees it.

`CLI-PACKAGING-TYPES-003` carries the same shape of reasoning: "tsc exits 0" is
satisfied just as well by a declaration that declares nothing useful, so the
clean run is paired with a misspelled property that must be rejected.

### Implementation References

- E2E spec: `specs/infrastructure/binary-packaging-tier/typescript-config-authoring.spec.ts`
- Generator: `scripts/build/build-types.ts` (already emits a self-contained,
  import-free `.d.ts`, so it wraps in `declare module` unmodified)
- Config loader: `src/infrastructure/config/file-loader.ts` (`loadSchemaFromTsFile`)
- Precedence: an ambient `declare module 'sovrium'` **wins** over a real
  `node_modules/sovrium`, so the deprecated `sovrium` npm package
  cannot silently shadow the generated types. Every remaining failure mode is a
  loud one (TS2307 or TS2353).

---

## Coverage Summary

| User Story                                  | Title                          | Spec Count | Status      |
| ------------------------------------------- | ------------------------------ | ---------- | ----------- |
| US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-001 | CLI command parity             | 9          | Implemented |
| US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-002 | Themed CSS pipeline            | 9          | Implemented |
| US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-003 | Embedded asset serving         | 15         | Implemented |
| US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-004 | Runtime integrity              | 11         | Implemented |
| US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-005 | TypeScript validator lib types | 4          | Implemented |
| US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-006 | Image transform pipeline       | 4          | Implemented |
| US-INFRASTRUCTURE-BINARY-PACKAGING-TIER-007 | TypeScript config authoring    | 5          | Partial     |
| **Total**                                   |                                | **56**     |             |
