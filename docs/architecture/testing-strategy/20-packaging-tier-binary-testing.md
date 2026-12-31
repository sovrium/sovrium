# Packaging-Tier Binary Testing (`@packaging`)

## Overview

The `@packaging` tier is the **authority for validating the shipped binary**. Sovrium's
primary distribution is a standalone executable (`bun build --compile`) that embeds the whole
runtime — CLI surface, migrations, client/island bundles, agent templates, example configs,
and the native-free CSS engine. Locally, ordinary `@spec`/`@regression` E2E specs run against the
from-source runtime (`bun run src/cli/index.ts`) or in-process. Since 2026-10-16 CI and the release
preflight spawn every server from the compiled binary instead (`SOVRIUM_E2E_BINARY`, see below), but
in-process files never touch the binary, and no ordinary spec asserts on binary-only concerns
(embedded assets read from `$bunfs`, the clean temp cwd). The `@packaging` tier owns those
guarantees.

Specs live in `specs/infrastructure/binary-packaging-tier/`, tagged
`{ tag: ['@spec' | '@regression', '@domain:packaging'] }` with `@packaging` in the describe
title, and use the `CLI-PACKAGING-{CLI,CSS,ASSET,RUNTIME}-NNN` spec-ID scheme. The owning
user story is
[`as-developer/infrastructure/binary-packaging-tier.md`](../../user-stories/as-developer/infrastructure/binary-packaging-tier.md);
the architectural decision is [ADR-015](../decisions/015-packaging-tier-binary-testing.md),
which refines the Testing Trophy ([ADR-010](../decisions/010-testing-trophy-strategy.md)).

## The clean-temp-dir invariant (hard rule)

The historical "disk-read bug class": the compiled binary, in `isCompiled` mode, must read its
embedded assets — never the repo's on-disk `dist/`, `src/`, or `specs/` trees. A binary launched
from the repo root can silently fall back to repo files that exist on the developer's machine
but **not on a customer's**, masking a packaging defect.

**Rule:** any spec asserting embedded-vs-disk isolation MUST spawn the binary inside a fresh
`mkdtemp` directory with `cwd` set to that temp dir, so the only assets reachable are the ones
genuinely embedded in the executable. There is no assertion you can write from the repo root that
distinguishes an embedded read from a disk read — both succeed. The clean cwd is the necessary and
sufficient condition that makes `isCompiled`-path correctness observable.

Specs that test only command recognition or themed-CSS-over-HTTP (where a disk fallback is not the
risk under test) MAY run from the repo root with `captureCliCommand` / a local `startServerProcess`
helper. These are the GREEN tests migrated from the deleted `specs/cli/binary-compilation.spec.ts`.
Promoting them to the clean-cwd harness is a follow-up, not a precondition.

## The clean-cwd helper contract

The shared harness `spawnBinaryInTempDir(binaryPath, args, opts)` encapsulates the invariant. It
lives in `specs/fixtures/cli.ts` alongside `captureCliCommand` and `requireExecutableBinary`; the
clean-cwd specs import it directly. The contract:

```ts
export interface SpawnBinaryOptions {
  readonly env?: Record<string, string>
  readonly files?: Readonly<Record<string, string>> // written into the temp cwd pre-spawn
  readonly waitForServer?: boolean // resolve on startup URL vs. exit
  readonly timeoutMs?: number // default 30_000
  readonly cwd?: string // reuse a prior spawn's cwd (lock-collision test)
  readonly lockDir?: string // reuse a prior spawn's lock dir (pairs with cwd)
  readonly cleanupDirs?: boolean // default !reuse — false leaves reused dirs alive
}

export interface SpawnBinaryResult {
  readonly output: string // combined stdout+stderr
  readonly exitCode: number | null // null when killed / still running (server)
  readonly url?: string // present when waitForServer was true
  readonly cwd: string // the fresh temp dir the binary ran in
  readonly lockDir: string // the isolated lock dir the binary used
  readonly cleanup: () => Promise<void>
}

export function spawnBinaryInTempDir(
  binaryPath: string,
  args: readonly string[],
  opts?: SpawnBinaryOptions
): Promise<SpawnBinaryResult>
```

What it guarantees:

- a fresh `mkdtemp` `cwd` with no repo tree reachable (assert `existsSync(join(result.cwd, 'dist'))`
  is `false`, etc.);
- an isolated `SOVRIUM_LOCK_DIR` per spawn (parallel-safe), `PORT=0`, deterministic
  `SOVRIUM_ENCRYPTION_KEY`;
- `files` written into the clean cwd before spawn (e.g. `{ 'app.yaml': 'name: x' }`) so a spec
  can author a config without touching the repo;
- `waitForServer: true` resolves once the startup URL is detected; otherwise resolves on exit;
- passing `cwd`/`lockDir` reuses a prior spawn's directories (the lock-collision test launches a
  second instance in the same dir); reuse implies `cleanupDirs: false` so the first call owns teardown;
- `cleanup()` kills the process and removes both temp dirs (unless dir-reuse is in effect) — always
  call it in a `finally`.

## When to write a `@packaging` spec

Write one when the assertion is about the **artifact**, not the feature:

| Concern                                              | Group                     | Harness                          | Status today |
| ---------------------------------------------------- | ------------------------- | -------------------------------- | ------------ |
| Command recognized + output equivalent to source     | `CLI-PACKAGING-CLI-*`     | `captureCliCommand` (repo root)  | GREEN        |
| Native-free themed CSS served over HTTP              | `CLI-PACKAGING-CSS-*`     | `startServerProcess` (repo root) | GREEN        |
| Embedded client/island/lang bundles over real routes | `CLI-PACKAGING-ASSET-*`   | `spawnBinaryInTempDir`           | GREEN        |
| Build artifact integrity, headers, isolation         | `CLI-PACKAGING-RUNTIME-*` | mixed (see below)                | GREEN        |

`RUNTIME` splits deliberately by harness: artifact integrity (build produces one native executable,
ELF/Mach-O header, `files`/`.gitignore` exclusion) runs from the repo root with `captureCliCommand`;
clean-cwd reachability, embedded-vs-disk isolation, and byte-deterministic CSS across two temp dirs
run through `spawnBinaryInTempDir`. Both are GREEN against a built binary.

Do **not** write a `@packaging` spec for behavior already covered by a from-source `@spec` — that is
the trophy's E2E layer's job. The tier's unique value is "the shipped thing works on a clean machine."

## Migrated specs stayed GREEN — never downgraded to `.fixme()`

The tier was assembled by migrating the deleted `specs/cli/binary-compilation.spec.ts` specs and
adding the genuinely-new clean-cwd specs. The migration rule: specs that already pass against a built
binary are NOT downgraded to `.fixme()` just to relocate them — downgrading would discard real
coverage (the issue #19 CSS guard, cross-platform headers, command recognition). The new clean-cwd
specs (ASSET, RUNTIME-007..009) were authored against the centralized `spawnBinaryInTempDir` harness
and are GREEN. Every binary-execution spec gates on `requireExecutableBinary`, which throws when the
binary is absent (a missing build is a hard failure, not a silent skip) and skips only on a host that
cannot execute the produced binary (e.g. unsigned Mach-O on macOS 26.x). See
[04 — Managing RED tests with `.fixme()`](04-managing-red-tests-with-fixme.md) for the general
`.fixme()` workflow this tier deliberately avoided for its migrated coverage.

## CI gating: inline in the `e2e` job

The tier runs **inline in the existing `e2e` job** (`.github/workflows/ci.yml`), not a separate
workflow. Each of the job's ten shards builds the host binary (`bun run build:binary`, beside its
`--list`), and the same `./sovrium` then serves every spawned server of the shard's ordinary suite
([ADR-047](../decisions/047-e2e-architecture-in-process-binary-and-gated-ci.md) D3). The regression grep
is extended from `--grep "@regression"` to `--grep "@regression|@packaging"` so packaging regressions
fail the same PR that introduces them. A separate, manually-dispatched packaging workflow was
rejected — it would let the artifact rot between releases.

Cross-compiled targets (Linux x64/arm64, macOS) are **not** built in CI; the platform-specific specs
skip on non-matching hosts via `process.platform` / `process.arch` guards, and every binary-execution
spec skips when no executable binary is present (`canBinaryExecute`).

## The `CLI-PACKAGING-*` ID-prefix workaround

The content-quality validator (`scripts/progress/check-progress.ts`) only allows spec-ID prefixes `APP-`,
`API-`, `CLI-`, `MIGRATION-`, `ADMIN-`, `STATIC-`. The tier exercises the compiled **CLI binary**, so
`CLI-` is the natural domain; the grouped `PACKAGING-{CLI,CSS,ASSET,RUNTIME}` suffix preserves the
partition-by-concern scheme without adding a top-level prefix the validator would reject. This is a
deliberate workaround for the fixed allowlist, documented in ADR-015 — not a new domain.

## The ordinary suite on the binary (`SOVRIUM_E2E_BINARY`)

Separate from the `@packaging` tier, any E2E run can spawn its servers from the compiled binary
instead of source by setting `SOVRIUM_E2E_BINARY=./sovrium`. **CI sets it on every E2E shard**, and
the release preflight's regression stage sets it, so every spawned boot in those runs is the
binary (0.20 s to listen against 0.83 s from source, p50, measured 2026-10-17). Nobody sets it by
hand; the local default is source. A file that needs source behaviour pins
`test.use({ serverRuntime: 'source' })`. `specs/fixtures/spawn-sovrium.ts` owns
that decision, and `specs/global-setup.ts` verifies the binary fresh once before any worker forks; a
stale binary stops the run with the rebuild command rather than validating old code.

Global setup also compiles the app-free stylesheet once and hands it to every server as
`SOVRIUM_CSS_FILE`. A server serves that file only when its first-line stamp matches the one it
computes itself, and the stamp covers the compile path: source compiles through PostCSS, the binary
compiles native-free with a safelist baked at build time. A file compiled from source would be
refused by every binary server, each of which would then recompile Tailwind at boot and log it. So
under `SOVRIUM_E2E_BINARY` the harness asks the verified binary to write the file, by running it with
`SOVRIUM_E2E_PRECOMPILE_CSS=<path>` in the child's environment only
(`specs/fixtures/precompile-css.ts`, handled by `src/cli/runtime/precompile-generic-css.ts`). That
variable is a harness-only seam: it is not a verb, and it is deliberately absent from the help text
and the public manual.

## Standing rules

- **The `@packaging` tier owns binary-artifact guarantees.** No other tier asserts about the shipped
  executable.
- **Embedded-vs-disk specs MUST use the clean-temp-dir harness.** Repo-root specs cannot observe the
  disk-read bug class.
- **Always `await result.cleanup()` in a `finally`.** Each spawn allocates a temp `cwd` + lock dir.
- **Keep GREEN green when migrating.** Never downgrade a passing artifact spec to `.fixme()` to relocate it.
- **Build the host binary in the `e2e` job and grep `@regression|@packaging`.** Inline gating keeps the
  artifact honest on every change.

## See also

- [ADR-015 — Packaging-Tier Binary Testing](../decisions/015-packaging-tier-binary-testing.md)
- [ADR-010 — Testing Trophy Strategy](../decisions/010-testing-trophy-strategy.md)
- [04 — Managing RED tests with `.fixme()`](04-managing-red-tests-with-fixme.md)
- [06 — Test File Naming Convention](06-test-file-naming-convention.md)
- [18 — Fixture Quick Reference](18-fixture-quick-reference.md)
- [Binary Packaging Tier user story](../../user-stories/as-developer/infrastructure/binary-packaging-tier.md)
- `specs/fixtures/cli.ts` — `captureCliCommand`, `canBinaryExecute`, `requireExecutableBinary`, and `spawnBinaryInTempDir`
