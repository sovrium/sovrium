# ADR 044: `bun check` is the TypeScript gate; TypeScript 6 stays for emit, API and lint

**Status**: Accepted
**Date**: 2026-10-11
**Decision Makers**: Founder + Architecture Review
**Amends**: [ADR-027](./027-effect-diagnostics-via-tsgo.md) (the TypeScript 6 / TypeScript 7 split)
**Related**: [Effect 4 Migration (ADR-026)](./026-effect-4-migration.md), [Dependency Bump Checklist](../../infrastructure/dependency-bump-checklist.md)

---

## Context

Bun 1.4.3 ships `bun check`: a port of the TypeScript 7 checker (TypeScript 7.0.2 semantics) into the runtime. It type-checks only, reads `tsconfig.json`, uses every core, and keeps no incremental cache.

[ADR-027](./027-effect-diagnostics-via-tsgo.md) left the repo in a split: `typescript` pinned at 6 because TypeScript 7 removes the JS compiler API, and TypeScript 7 installed beside it as `@typescript/native` only so `@effect/tsgo` could run. Every TypeScript gate ran TypeScript 6 by path (`TSC_BIN`), under a 12 GB Node heap.

Two things blocked `bun check` before any measurement was possible:

1. **It could not read our tsconfig.** `bun check` stopped on `TS5102: Option 'baseUrl' has been removed` and three `TS5090: Non-relative paths are not allowed`: "Found 4 errors in 1 file, checked 0 files", exit 1. Fixed by dropping `baseUrl` and `ignoreDeprecations: "6.0"` and writing each `paths` target `./`-relative, which TypeScript 6 also accepts.
2. **It can only replace the `--noEmit` gate.** It emits nothing and exposes no compiler API.

## Decision

`bun check --no-pretty` is the TypeScript gate: `bun run typecheck`, the quality pipeline's `TypeScript` step, `CommandService.typecheck`, and the `TypeCheck` job of `.github/workflows/ci.yml`. All four run the same argv, `BUN_CHECK_COMMAND` in `scripts/lib/typescript-check-outcome.ts`. A unit test pins `package.json`'s script to that constant.

TypeScript 6 stays, by path (`TSC_BIN`) with its 12 GB heap (`tscChildEnv()`), for the jobs a type-check-only tool cannot do:

| Job                                                                 | Why `bun check` cannot do it                                     |
| ------------------------------------------------------------------- | ---------------------------------------------------------------- |
| Declaration Emit gate (`typecheck:declarations`)                    | needs the `.d.ts` transform (TS7056/TS4023/TS4058/TS2883)        |
| Release declaration emit (`scripts/build/build.ts`)                 | emits                                                            |
| `scripts/build/build-types.ts`, the in-binary code-action validator | call `ts.createProgram`                                          |
| `typescript-eslint`                                                 | peer `<6.1.0`, consumes the TS 6 API                             |
| Effect Diagnostics                                                  | stays on `@effect/tsgo`, which needs the language-service plugin |

So the repo now checks **correctness with TypeScript 7 semantics** and keeps **TypeScript 6 for emit, API and lint**.

## Evidence (Phase 0, 2026-10-11)

A 14-core laptop with 48 GB; Bun 1.4.3; TypeScript 6.0.3.

### Parity

| Probe                                                                                                                                                                                            | Result                                                                                                                                                                                                          |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Clean tree: `tsc --noEmit --pretty false --incremental false` vs `bun check --no-pretty --all`, both sorted                                                                                      | Both empty, both exit 0. **Identical.**                                                                                                                                                                         |
| 12 seeded errors across `src/`, `specs/`, `scripts/`: TS2322, alias TS2307 (`@/…` and `@/specs/…`), bare-module TS2307, `noUncheckedIndexedAccess` (array and `Record`), `noUnusedLocals` TS6133 | Byte-identical sorted output, the "Type 'undefined' is not assignable" continuation lines included.                                                                                                             |
| Program membership (`--listFilesOnly` vs `bun check --listFiles`)                                                                                                                                | Identical: 8,225 project files, 3,756 `node_modules` files. Bun also lists its 109 bundled `lib.*.d.ts`, which `tsc` reads from `node_modules/typescript/lib`. So `include`/`exclude` are honoured identically. |
| An empty program (`include` matching nothing → TS18003; `files: []` → TS18002)                                                                                                                   | `checked 0 files`, **exit 1**.                                                                                                                                                                                  |
| Summary line                                                                                                                                                                                     | stderr: `✓ No type errors in 8,196 files [1.86s]`, or `Found N errors in M files, checked 8,196 files`.                                                                                                         |

Even though an empty program already exits 1, the gate does not lean on that. `bunCheckRun` fails any exit-0 run whose summary is missing or reports zero checked files. That is the same rule the Effect Diagnostics gate applies to tsgo's `Checked 0 files out of N` (ADR-027), and it pins the behaviour against a future release that changes it.

### Time and memory

| Run                                                                           |            Wall |         Peak RSS |
| ----------------------------------------------------------------------------- | --------------: | ---------------: |
| `tsc --noEmit --incremental false` (cold, the `--no-cache` gate)              |          60.1 s |          5.32 GB |
| `tsc --noEmit` incremental, empty cache                                       |          56.6 s |          4.51 GB |
| `tsc --noEmit` incremental, warm                                              |           8.0 s |          3.19 GB |
| **`bun check --no-pretty`** (no cache; three runs)                            | **1.71–1.74 s** | **2.44–2.47 GB** |
| `bun check --threads=4`                                                       |           3.0 s |                — |
| `bun check --threads=2`                                                       |           5.6 s |                — |
| bare `node_modules/.bin/tsc` (TypeScript 7.0.2, now that the tsconfig parses) |           6.7 s |          7.88 GB |

Against the cold check this is about 35× faster with less than half the memory. Against a warm incremental `tsc` it is about 4.6× faster and uses about 0.75 of the memory, with no cache to go stale. The `--threads` rows bound the CI runner, which has fewer cores than this machine: even at two threads the check is roughly ten times faster than a cold `tsc`.

### What goes away

- **The incremental cache and its trust verdict.** `typecheckCacheVerdict` existed because on 2026-10-05 the gate passed on a `.tsbuildinfo` another `tsc` had rewritten mid-run. A checker with no cache cannot answer for another tree, so the verdict, `TYPECHECK_BUILD_INFO` and `typecheckRunCommand` are deleted. `--no-cache` no longer changes the TypeScript step.
- **The heap flag on the gate.** `bun check` is not a Node process.
- **ADR-027's "loud failure" mitigation.** With `baseUrl` gone, a bare `tsc` (TypeScript 7) no longer refuses the config with TS5102. It type-checks, with TypeScript 7 semantics, the same semantics as the gate. That is no longer a wrong answer for `--noEmit`. It is still the wrong compiler for a declaration emit, which is why `TSC_BIN` survives for exactly the two emit call sites.

### Effect Diagnostics, before and after the tsconfig fix

`effect-tsgo diagnostics --project tsconfig.tsgo.json` was clean both before and after the fix: 0 errors, 0 warnings, 0 messages. A probe file that calls an `@/`-aliased Effect without yielding it was flagged `floatingEffect` in both states. So tsgo was already resolving `@/*` despite TS5102, because tsgo swallows the config error silently. The fix changed nothing for that gate, but it removed a config error that one tool reported and another hid.

### Re-run on the Bun 1.4.5 bump (2026-11-25)

Apple Silicon, Bun 1.4.5 (`a7733435c`), TypeScript 6.0.3, measured under a machine load average near 60 from peer sessions, so the `tsc` wall times below are not comparable with the Phase 0 table.

| Probe                                                                                                                                                                                                                                                                              | Result                                                                                                                                                 |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Clean tree: `bun check --no-pretty --all` vs `tsc --noEmit --pretty false --incremental false`, sorted                                                                                                                                                                             | Both empty, both exit 0. **Identical.** `✓ No type errors in 14,835 files [3.31s]`; peak RSS 2.7 GB (`bun check`) and 7.8 GB (`tsc`, 539 s under load) |
| 17 seeded errors across `src/`, `specs/`, `scripts/`: TS2322 (incl. `Promise<T>` mismatch), alias TS2307 (`@/…`, `@/specs/…`, `@/scripts/…`), bare-module TS2307, `noUncheckedIndexedAccess` (array, `Record` index and property), excess property TS2353, `noUnusedLocals` TS6133 | Byte-identical sorted output (23 lines each, continuation lines included)                                                                              |
| Exit code on errors                                                                                                                                                                                                                                                                | `bun check` exits **1**, `tsc` exits **2**. The gate reads the summary line, never the exit value, so this is recorded, not acted on                   |

### Re-run on the Bun 1.5.0 bump (2026-12-19)

Apple Silicon, Bun 1.5.0 (`9749a871a`), TypeScript 6.0.3. `bun check` now follows TypeScript 7.1.

| Probe                                                                                                                                                                                        | Result                                                                                                                                                                                                                                                |
| -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Clean tree: `bun check --no-pretty --force` vs `tsc --noEmit --pretty false --incremental false`, sorted                                                                                     | Both empty, both exit 0. **Identical.** `✓ No type errors in 16,856 files [2.07s]`; `tsc` 168 s                                                                                                                                                       |
| 12 seeded errors across `src/`, `specs/`, `scripts/`: alias and bare-module TS2307, TS2322 (incl. `Promise<T>`), `noUncheckedIndexedAccess`, excess property TS2353, `noUnusedLocals` TS6133 | Same 12 diagnostics, same codes, files and lines. **One cosmetic divergence**: for an unused import (TS6133) `bun check` reports the binding's column (`8,10`), `tsc` the statement's (`8,1`). The gate reads the summary line, so nothing acts on it |

**`bun check` gained an incremental mode, and the gate refuses it.** Bun 1.5.0 honours `incremental: true` from `tsconfig.json`: it writes `tsconfig.bun-check.tsbuildinfo` beside `tsBuildInfoFile` (`node_modules/.cache/tsc/`), and the next run trusts it. A no-change run fell from about 2.4 s to 80 ms. That is the cache this ADR deleted the trust verdict for, so the gate passes `--force` (`BUN_CHECK_COMMAND` in `scripts/lib/typescript-check-outcome.ts`, and the `typecheck` script, which its test holds equal): every run stays the whole-program, uncached check measured above. `bun check -i` stays available by hand, never in a gate.

## Risks

- **Two checkers, two semantics.** Lint, the declaration emit and the in-binary validator still see TypeScript 6. A construct TypeScript 7 accepts and TypeScript 6 rejects (or the reverse) would now be caught only where TS 6 runs. Parity was exact on this tree; it is not guaranteed for the next one. If the two diverge, the Declaration Emit gate (TS 6, over `src/`) is the first place it shows.
- **The checker moves with the runtime.** A Bun bump is now also a TypeScript-checker bump. The [dependency bump checklist](../../infrastructure/dependency-bump-checklist.md) should re-run the parity probe above whenever `packageManager` moves.
- **No incremental mode in the gate.** Every run is a whole-program check. At about 2 s that is cheaper than a warm `tsc` was, so nothing was lost. Since Bun 1.5.0 `bun check` can cache (`incremental: true`); the gate passes `--force` to keep this property (see the 1.5.0 re-run above).

## Review

**Review date**: 2027-02-14, together with ADR-027, or as soon as `typescript-eslint` supports TypeScript 7. At that point `typescript` can move to 7, `@typescript/native` can go, and the last `TSC_BIN` call sites can be retired.
