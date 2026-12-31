# ADR 027: Restore Effect Diagnostics on `@effect/tsgo`, without migrating to TypeScript 7

**Status**: Accepted. The typecheck gate is [ADR-044](./044-bun-check-typecheck-gate.md)'s `bun check`; `TSC_BIN` survives for the declaration emit only.
**Date**: 2026-08-14
**Decision Makers**: Founder + Architecture Review
**Related**: [Effect 4 Migration (ADR-026)](./026-effect-4-migration.md), [Dependency Bump Checklist](../../infrastructure/dependency-bump-checklist.md)

---

## Context

[ADR-026](./026-effect-4-migration.md) removed `@effect/language-service` and, with it, the `Effect Diagnostics` quality step. That step was `--include-effect`-gated, **off by default and never run in CI**, so it guarded nothing; its removal cost no real coverage. It also took with it a `prepare: effect-language-service patch` hook that mutated the local TypeScript install on every `bun install` — and which shipped with the published source, so Sovrium was distributing an install-time hook that patched consumers' TypeScript.

`@effect/tsgo` is the v4-era replacement. It was evaluated in May 2026 at v0.7.2 and rejected: self-declared Alpha, no standalone diagnostics CLI, no severity control. Both blockers have cleared at **0.36.4** — no Alpha label, a real `diagnostics` subcommand, and per-rule severity configuration.

The obstacle is what tsgo needs to run.

## The TypeScript 7 problem

`@effect/tsgo` is TypeScript-Go plus the Effect language service. Its compiler discovery (verified by reading `discoverTypeScript` in the shipped bundle) accepts exactly two package names — `typescript` and `@typescript/native` — and **rejects any whose major version is below 7**:

```js
const isNativeTypescriptVersion = (version) => {
  const match = /\d+/.exec(version.trim())
  return match !== null && Number(match[0]) >= 7
}
```

**TypeScript 7 cannot be this repo's `typescript`.** It is the Go rewrite, and the npm package is a different artifact, not a newer version of the same one:

| What TS 6 provides                                   | TS 7.0.2                                                                                                                                               |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `import ts from 'typescript'` → full compiler API    | `main: null`; `"."` exports `lib/version.cjs`, which exports `{ version, versionMajorMinor }` and nothing else. **`ts.createProgram` is `undefined`.** |
| `node_modules/typescript/lib/lib.*.d.ts` (107 files) | Absent — the stdlib moved inside `@typescript/typescript-<platform>-<arch>`                                                                            |
| `typescript-eslint` peer `>=4.8.4 <6.1.0`            | Out of range, and unsupportable: the API it consumes is gone                                                                                           |

Three things break at once, and the first is a **production runtime path**, not tooling:

1. `src/application/use-cases/automations/action-handlers/code.ts` does `import ts from 'typescript'` and calls `ts.createProgram` to type-check user automation `code` actions **at server startup**, inside the compiled binary. Under TS 7 that is a call to `undefined`. The replacement is `typescript/unstable/sync` — a different API surface the package itself labels _unstable_.
2. `typescript-eslint@8.66.0` peer-requires `<6.1.0`. The entire type-aware lint layer stops.
3. `embedded-ts-lib-types.generated.ts` asset-imports 107 `lib.*.d.ts` files from `node_modules/typescript/lib/`, which no longer holds them.

A TypeScript 7 migration is therefore a real project — rewriting the in-binary validator against an unstable API and waiting on typescript-eslint — and it is **not a prerequisite for Effect diagnostics**.

## Decision

**Keep `typescript` at 6. Install TypeScript 7 alongside it, as the npm alias `@typescript/native`, purely as tsgo's compiler.**

```json
"@effect/tsgo": "0.36.4",
"@typescript/native": "npm:typescript@7.0.2"
```

`@typescript/native` is the second name tsgo's discovery accepts, and it is unpublished on npm (404), so the alias claims a name nothing else will contest. Discovery walks `typescript` first, sees 6.0.3, rejects it as non-native, then finds the alias at 7.0.2 and uses its platform binary. Both packages are `devDependencies`; neither reaches the compiled binary.

### No `patch`, no `prepare`

`effect-tsgo diagnostics` runs **unpatched** — verified empirically, not from documentation. `effect-tsgo patch` exists to swap the Effect-enhanced compiler into an editor's language service; the diagnostics CLI needs none of it. **Nothing mutates a TypeScript install, and there is no `prepare` script.** This is strictly better than the pre-ADR-026 arrangement, which required the patch hook.

### The gate

```
effect-tsgo diagnostics --project tsconfig.tsgo.json --format text
```

- **Runs by default**, unlike its `--include-effect` predecessor. Measured **~30s over ~4300 files**, against the old plugin-based step's 240–320s. A gate nobody runs is not a gate; at 30s this one can simply always run. `--skip-effect-diagnostics` opts out.
- **Fails on ANY diagnostic — error, warning _or_ message.** See the amendment below; the original contract was error-level only.
- Placed immediately after the TypeScript step, because it builds the same program: diagnostics derived from broken inference are noise.
- No caching. Cold and warm runs both cost ~30s.
- **Wired into CI explicitly**, as an `Effect diagnostics` step of the CI workflow (today a job of `.github/workflows/ci.yml`). This is not redundant with the pipeline step: CI does **not** execute `bun run quality` — it runs the individual targets (`bun run lint`, `bun run typecheck`, `bun test:unit`, …). Restoring the step only inside `check-quality.ts` would have reproduced the exact defect ADR-026 called out, one layer down: a gate that runs on laptops and never on the branch that merges. The CI step repeats the checked-file assertion in shell for the same reason the pipeline does.
- In **file mode** (`bun run quality <file>`) it uses `--file`, which costs ~2s because tsgo builds only that file's dependency closure.

### The `plugins` entry lives in `tsconfig.tsgo.json`, NOT `tsconfig.json`

This was learned the hard way, after the branch merged. It is the single most important detail in this ADR.

`@effect/language-service` is the name the Effect language service registers under — tsgo kept the identifier when the package was renamed. It is _also_ the name of the **retired TypeScript-6-era package** that ADR-026 removed, and that package shipped an `effect-language-service patch` command which rewrote `node_modules/typescript/lib/_tsc.js` in place so a plain `tsc --noEmit` would load language-service plugins. Stock `tsc` does not.

ADR-026 removed the package and the `prepare` hook that ran the patch. **Nothing reverts a patched compiler or prunes an already-installed package.** So every checkout created before ADR-026 still carries a patched `_tsc.js`, dormant, waiting for a `plugins` entry to give it something to load. Putting one back in `tsconfig.json` re-armed it — measured on the merged tree, with the retired plugin still sitting in `node_modules` at `0.85.1`:

```text
./node_modules/typescript/bin/tsc --noEmit --incremental false  →  exit 2
  error TS lines:    0        ← not one type error
  warning TS lines:  3        ← effect(globalErrorInEffectFailure)
  message TS lines:  8        ← effect(unnecessaryEffectGen), effect(unnecessaryFailYieldableError), …
```

The TypeScript gate runs on plain exit-code semantics, so it failed on a tree with zero type errors — and fail-fast meant the five steps after it never ran. **This is the perturbed-exit-code problem that originally forced `tsc`'s success to be decided by scanning stdout for `): error TS####:`.** It came back because the `plugins` entry came back.

Three properties made it nasty:

- **Invisible in CI and on fresh clones.** A clean `bun install` produces an unpatched compiler, so the branch was green in its own worktree, green in CI, and red only on a long-lived checkout. The first reproduction attempt _also_ falsely passed — the incremental `.tsbuildinfo` short-circuited the run, so exit 0 proved nothing until `--incremental false` was forced.
- **Two green branches, red together.** The diagnostics only fire on code that has the patterns; sibling branches supplied the files that triggered them.
- **The two gates disagreed about severity.** `Effect Diagnostics` correctly tolerated warnings/messages (exit 0) while `TypeScript` failed on the same input. One of them was measuring the wrong thing.

**Decision: keep `plugins` out of `tsconfig.json` entirely.** It lives in `tsconfig.tsgo.json`, which `extends` the root and is used only by the diagnostics gate. With nothing configured to load, even a patched compiler emits nothing, so `tsc`'s exit code means types again — **structurally**, not by tolerance. The stdout scan stays dead, which is what the retired `typescript-check-outcome.ts` header always wanted.

Verified by reproducing the broken machine rather than reasoning about it: the patched `_tsc.js` and the stale `@effect/language-service@0.85.1` were copied into a clean worktree, the failure reproduced at `exit 2`, and then — _with the patched compiler still installed_ — the fix produced `tsc` exit 0 / 0 diagnostics while the gate still checked all 4297 files.

The rejected alternative is option 2: make the TypeScript step succeed iff no `error TS####:`. That tolerates the perturbation instead of removing it, resurrects the exact workaround ADR-026 deleted, and leaves `tsc`'s exit code meaningless for everyone. It would have been the honest choice only if the plugin had no way to be inert for `tsc`. It has one.

The cost is that an editor reading `tsconfig.json` no longer surfaces Effect diagnostics. That cost is close to zero: it only ever surfaced them if its TypeScript was patched — i.e. exactly the state where `tsc` is broken. Pointing an editor at `tsconfig.tsgo.json` is a deliberate opt-in.

**Related hygiene, not fixed here:** the primary checkout's `node_modules` still holds the retired `@effect/language-service@0.85.1` and a patched `_tsc.js`. Both are now inert, but a patched vendored compiler is worth clearing: `rm -rf node_modules && bun install`. Not done from a worktree — that directory is shared with concurrently running agents.

### Severity configuration

Per-rule, in the `plugins` entry of `tsconfig.tsgo.json`:

```jsonc
"plugins": [{
  "name": "@effect/language-service",
  "diagnosticSeverity": { "<rule>": "off" | "message" | "warning" | "error" }
}]
```

**No overrides are set today**, and after the amendment below the severity map no longer decides pass/fail at all — it decides only how a diagnostic is _labelled_. Setting a rule to `off` there is the one setting that makes it stop counting, which is why the sanctioned escape hatch is a per-line `// @effect-diagnostics-next-line <rule>:off` carrying a stated reason, not a repo-wide downgrade.

**`--severity` is deliberately NOT passed.** It reads like a display filter and is not: `--severity message` hides an error-level diagnostic _and flips the exit code to 0_. Using it to quiet output would be a silent way to make the gate vacuous. Output is bounded in the reporter instead — the failure reason, the first 40 diagnostic lines, and the summary counts, so a regression is legible without ~2000 lines per run.

---

## Amendment (2026-08-26): the gate fails on ANY diagnostic

**Status**: Accepted. Supersedes the "fails only on error-level diagnostics" clause above.

### What changed

The original contract deliberately mirrored the retired step: error-level diagnostics fail, warnings and messages print. The consequence was measured a fortnight later — `0 errors, 7 warnings and 2017 messages` across 4488 files, accumulated entirely behind a green gate. Nothing was ever red about them, so nothing ever stopped them growing. A tier that cannot fail is not a tier; it is a log line.

The census was driven to zero across `scripts/`, `src/domain/models/`, and the rest of `src/`, and the gate now fails on **any** Effect diagnostic.

### Why the exit code cannot express this

`effect-tsgo diagnostics` exits non-zero for **error-level diagnostics only**. Measured directly against a controlled one-file project:

| run                                    | tsgo exit code | old gate | new gate |
| -------------------------------------- | -------------- | -------- | -------- |
| `0 errors, 0 warnings and 1 messages.` | **0**          | PASS     | FAIL     |
| `0 errors, 1 warnings and 0 messages.` | **0**          | PASS     | FAIL     |
| `0 errors, 0 warnings and 0 messages.` | 0              | PASS     | PASS     |

So the predicate reads the three counts out of the `N errors, N warnings and N messages.` summary line (`parseDiagnosticCounts` in `scripts/lib/typescript-check-outcome.ts`). The exit code is still consulted as an independent second signal: a non-zero exit under a clean-looking summary means something went wrong the summary does not describe.

A **missing** summary line fails too — the same rule the checked-file count already follows. Output this gate cannot recognise is not evidence that everything was fine.

### Two implementations, on purpose

`scripts/quality/check-quality.ts` and the `Effect diagnostics` job in `.github/workflows/ci.yml` each implement the predicate, because CI runs the individual targets rather than `bun run quality`. The CI copy is shell-native and self-contained so it still guards when the TypeScript program is broken. **They must be flipped together**; a divergence means the branch that merges is judged by a different rule from the laptop.

### The escape hatch stays per-line

Some flagged shapes are the thing under test — a fixture that deliberately demonstrates the pattern, a migration probe whose whole purpose is to fingerprint `Schema.Number`'s v4 behaviour. Those carry `// @effect-diagnostics-next-line <rule>:off` with a comment stating why. That keeps every exception local, attributable, and visible in review, unlike a severity downgrade that silently exempts a whole repo.

### What this does NOT change

The `plugins` entry stays out of `tsconfig.json`, and `tsconfig.tsgo.json` still inherits `include`/`exclude` from the root config. Narrowing the tsgo program to reach zero would trade a visible failure for an invisible blind spot, which is the failure mode the checked-file guard exists to prevent.

## Consequences

### `tsc` on PATH is now TypeScript 7 — the one genuinely unpleasant cost

The alias carries its own `bin.tsc`, and the installer links it last:

```
node_modules/.bin/tsc -> ../@typescript/native/bin/tsc   # 7.0.2
```

So `bunx tsc`, `bun tsc` and a bare `tsc` all run TypeScript 7. Every deliberate TS 6 invocation is pinned to `./node_modules/typescript/bin/tsc` (`TSC_BIN` in `scripts/lib/typescript-check-outcome.ts`): the `typecheck` script, both `check-quality.ts` call sites, `CommandService.typecheck`, and `build.ts`'s release declaration emit. The shebang is `#!/usr/bin/env node`, so `NODE_OPTIONS=--max-old-space-size` still applies.

The mitigating fact is that the failure is **loud, immediate, and total** rather than silent: TS 7 rejects this tsconfig at parse time with `TS5102: Option 'baseUrl' has been removed`. A future naive `tsc` call cannot quietly type-check differently — it cannot start. It will, however, look like a tsconfig problem to whoever hits it, which is why the trap is documented in CLAUDE.md and at each call site.

The alternative — an isolated `tools/` package with its own `node_modules` — keeps `.bin` pristine but requires a second install step in CI and on every clone, and fails whenever someone forgets it. Pinning five call sites that a single grep enumerates was judged the smaller standing cost.

### The gate is proven to fail

`effect-tsgo diagnostics` reports

```text
Checked 0 files out of 4294 files.
0 errors, 0 warnings and 0 messages.
```

and **exits 0** whenever the Effect language service is not active — most easily by deleting the `plugins` entry from `tsconfig.tsgo.json`, but equally by pointing `--project` at a config whose `include` resolves to nothing. That is byte-identical, on stdout and on the exit code, to a clean full run. Trusting the exit code would reproduce the failure shape this repo has already paid for twice: a drift check that skipped itself when a directory was absent and stayed green for eight commits, and a walker blinded by a rename that reported success while comparing against nothing.

So the checked-file count is an explicit precondition: **a run that checked zero files fails**, with its own message, separate from "found no diagnostics". Verified end to end, through `bun run quality` rather than only at the CLI:

| Control                                                                   | Result                                                                                       |
| ------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| Injected `floatingEffect` anti-pattern                                    | `❌ Effect Diagnostics failed` — diagnostic printed, `quality` exit 1                        |
| `plugins` entry removed from `tsconfig.tsgo.json` (CLI alone exits **0**) | `❌ Effect Diagnostics checked no files` — `quality` exit 1                                  |
| Unmodified repo                                                           | `✅ Effect Diagnostics passed — 0 errors, 6 warnings and ~1970 messages`, 4297 files checked |

`parseCheckedFileCount` lives in `scripts/lib/typescript-check-outcome.ts` rather than inline in `check-quality.ts`, for the reason that module's header already gives: `check-quality.ts` runs the pipeline at import time and nothing in it can be unit-tested. It is covered by tests built from real CLI output.

### Disk

~171 MB of dev-only native binaries (`@effect/tsgo-darwin-arm64` 132 MB, `@typescript/typescript-darwin-arm64` 26 MB, wrappers ~13 MB). Platform-specific `optionalDependencies`; nothing ships.

### `peerDependencies` unchanged

`"typescript": "^5.9.3 || ^6.0.0"` stays as-is. Widening it to admit 7 would be a false claim: TS 7 breaks the in-binary validator.

## Review

**Review date**: 2027-02-14, or whenever `typescript-eslint` ships TypeScript 7 support — whichever comes first.

The alias is a workaround for a version-window problem, not a permanent shape. When TypeScript 7 becomes viable for the repo (unstable API stabilised, `typescript-eslint` supporting it, the embedded lib-corpus generator repointed at the platform package), `@typescript/native` should be dropped, `typescript` bumped to 7, and the five `TSC_BIN` call sites collapsed back to plain `tsc`. That bump also re-arms the mandatory `embedded-ts-lib-types.generated.ts` regeneration in the dependency-bump checklist, which this ADR does **not** trigger — `typescript` did not move.
