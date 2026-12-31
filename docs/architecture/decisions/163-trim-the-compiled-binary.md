# ADR 163: The compiled binary is built with `bun build --trim` (experimental), and drops it on the first removed API

**Status**: Accepted, under the exit conditions in D3
**Date**: 2026-12-20
**Decision Makers**: Founder + Architecture Review
**Related**: [ADR-047 — E2E architecture: in-process, binary and gated CI](./047-e2e-architecture-in-process-binary-and-gated-ci.md) (CI's spawned servers run the compiled binary, which is what keeps this decision watched) · `docs/infrastructure/runtime/bun.md` § 1.5.0 notes, row "Runtime size" · `docs/architecture/testing-strategy/20-packaging-tier-binary-testing.md`

---

## Context

Bun 1.5.0's executable is 56% larger than 1.4.5's, and `bun build --compile` embeds it: the
standalone binary grew from 336.9 MB to 385.4 MB on darwin-arm64 with the same source, and with it
the Homebrew bottle, the Docker image and the desktop sidecar. Bun 1.5 adds `--trim`, marked
EXPERIMENTAL: "Remove the Bun and Node.js APIs your code never calls from the executable. Requires
`--compile`." An API it removed throws `ERR_FEATURE_REMOVED` when called. It also turns off the
autoloading of `bunfig.toml` by default (as `--aot` does).

Two facts make the risk specific to Sovrium. The analysis is static, over the bundle `bun build`
sees; and the binary runs code it never saw at build time: an operator's `app.ts` config graph
(built and imported at run time) and automation `code` steps (run in the embedded worker). If
`--trim` removed an API such code calls, the operator would meet `ERR_FEATURE_REMOVED` in
production.

## Evidence (measured 2026-12-20, darwin-arm64, Bun 1.5.0, same tree built twice)

| Probe                                                                                                                                                                                                                                                                                                                                                                                                             | Untrimmed                   | Trimmed (`--trim`)                                                                                                                                  |
| ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Size of `./sovrium` (`bun run build:binary`, release flags `--minify --sourcemap --bytecode`)                                                                                                                                                                                                                                                                                                                     | 383.6 MB                    | 315.6 MB (bun: "67.4 MB trimmed"), -17.7%                                                                                                           |
| The whole `@packaging` tier, one file at a time (`bun test:e2e -- <file>`)                                                                                                                                                                                                                                                                                                                                        | green in CI on every change | 72 passed, 2 skipped (the two Linux ELF checks, platform-gated), 0 failed, 7 files                                                                  |
| 22 CLI verbs (`init` of three templates, `validate`, `docs`, `schema`, `types`, `client`, `templates`, `licenses`, `changelog`, `advise`, `design-system`, `build`, `migrate`, `seed`, `skills`, `library`, `add`)                                                                                                                                                                                                | exit codes and output       | identical to the untrimmed binary's, byte for byte but one timing line                                                                              |
| An `app.ts` config whose module body calls 80 Bun, Node and web APIs (hashing, `Bun.password`, compression, `Bun.$`, `Bun.spawnSync`, `Bun.Transpiler`, YAML/TOML, `Bun.S3Client`, `bun:sqlite`, `node:crypto` ciphers and key generation, `vm`, `v8`, `http2`, `dgram`, `tls`, `worker_threads`, `Intl` in four locales, WebAssembly, `HTMLRewriter`…), loaded by `sovrium validate`                             | 80 ok                       | 80 ok, the same results                                                                                                                             |
| A second config: dynamic `import()` of 29 `bun:`/`node:` modules (`bun:ffi`, `bun:jsc`, `node:inspector`, `node:repl`, `node:cluster`, `node:sqlite`, `node:test`…), the full key list of `Bun`, an FFI `dlopen`, a `node:http` server, `node:sqlite`                                                                                                                                                             | 155 results                 | the same 155 results (only `node:sea` fails, on both: Bun has no such module)                                                                       |
| The `@regression` test of 23 spawned-server spec files, run with `SOVRIUM_E2E_BINARY` naming the trimmed binary: automations (`code`, `crypto`, `email`, `sovrium`, runs API, XLSX parse and generate, PDF, DOCX, image, `transfer`, `ssh`), AI (chat conversations, agent runtime, MCP client), pages (code highlighting), buckets, forms, signatures, `import data`, `backup`/`restore`, `init`, authentication | n/a                         | all passed; the string `FEATURE_REMOVED` absent from every log (server output included)                                                             |
| Every release target built on darwin-arm64 with `--trim` (`bun run build:binary -- --target <t>`)                                                                                                                                                                                                                                                                                                                 | n/a                         | all four build: linux-arm64 320.5 MB (61.5 MB trimmed), linux-x64 328.0 MB (70.4 MB), darwin-x64 319.4 MB (71.8 MB), windows-x64 333.3 MB (67.7 MB) |
| The linux-arm64 trimmed binary in an `ubuntu:24.04` container: `--version`, `init`, `validate`, `docs`, both API-probe configs, a `start` answering `/api/health` and `/`                                                                                                                                                                                                                                         | n/a                         | all exit 0; probes as on macOS (80 ok; 155 results, `node:sea` the only failure); health 200, home 200; no `FEATURE_REMOVED` in the server log      |

Nothing found what `--trim` removed: no probe of user-reachable code differs between the two
binaries. `bun build` offers no report of the removed APIs outside `--aot` (`--explain=trim`
answers "--explain requires --aot"), so this table is the evidence, not a list.

## Decision

### D1 — `scripts/build/build-binary.ts` passes `--trim` for every target

Every `bun run build:binary` (CI, release, desktop sidecar, Docker, Homebrew, the `@packaging`
gate's local build) produces a trimmed binary. `bunfig.toml` autoloading, which `--trim` turns off,
stays off: the engine reads its configuration from its own files and the environment, never from a
`bunfig.toml` in the operator's working directory.

An escape hatch exists for diagnosis only: `SOVRIUM_BUILD_NO_TRIM=1 bun run build:binary` builds
the untrimmed binary, to tell a trim fault from any other in one rebuild.

### D2 — the binary under test is the binary that ships

CI's E2E shards run every spawned server on `./sovrium` (`SOVRIUM_E2E_BINARY`, ADR-047), built by
the same script, so the whole `@regression` suite runs on a trimmed binary on every push, and the
release preflight's full suite does too. That is the standing check; no separate gate is added.

### D3 — exit conditions

Drop `--trim` (one line in `build-binary.ts`) and amend this ADR, without waiting for a review date,
on ANY of:

1. one `ERR_FEATURE_REMOVED` reported from a released binary, a CI run or a crash report, in engine
   code or in an operator's config or code step: the release that follows ships untrimmed;
2. a Bun release that changes `--trim`'s meaning, or a red CI run that a `SOVRIUM_BUILD_NO_TRIM=1`
   rebuild turns green;
3. a target whose trimmed build fails or does not run (the release workflows build every target
   with this script).

When Bun marks `--trim` stable, this ADR loses its "experimental" qualifier and nothing else
changes.

## Consequences

- About 68 MB less per binary on darwin-arm64 (383.6 to 315.6 MB), carried into every artifact the
  binary is copied into: the Homebrew bottle, the Docker image, the desktop app's sidecar.
- A new class of runtime failure becomes possible (an API missing at run time for code the build
  never saw). the probes above found none; D2 watches for it on every push; D3 says what happens if it
  appears.
- `bunfig.toml` in an operator's working directory is no longer read by the binary (it was before,
  by Bun's default). Nothing Sovrium ships writes one.

## Review

Review date: 2027-06-20, or at the first exit condition, whichever comes first.
