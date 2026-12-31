# ADR 159: `bun lint` is the lint gate; a narrow ESLint pass keeps the three typed `functional/*` rules

**Status**: Accepted
**Date**: 2026-12-20
**Decision Makers**: Founder + Architecture Review
**Related**: [ADR-049 — `bun fmt` is the repository formatter](./049-bun-fmt-formatter.md) and [ADR-044 — `bun check` is the typecheck gate](./044-bun-check-typecheck-gate.md) (the same move for the formatter and the type checker) · [ADR-031 — vendored foundational dependencies](./031-vendor-foundational-dependencies-as-squashed-subtrees.md) (`vendor/bun` carries the `bun lint` source read for this decision)

---

## Context

Bun 1.5.0 ships `bun lint` ([reference](https://bun.com/docs/lint)). It reads an ESLint flat
config, runs ESLint's core rules and the `@typescript-eslint`, `import`, `react` and
`react-hooks` plugins natively, and runs every other plugin's rules from `node_modules` in a
JavaScript host. Until this ADR the `ESLint` step of `bun run quality` was `eslint .`: about
five minutes cold on an idle machine, 4.3 to 10.5 minutes measured under load, a 12 GB Node
heap, and a per-file cache whose cross-file hole is documented in `quality-gates.md`.

## Evidence (measured 2026-12-19 and 2026-12-20, Bun 1.5.0, 14 cores, load average 50 to 90 from other sessions)

| Probe                                                                     | Result                                                                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `bun lint --no-script --doctor`                                           | `eslint.config.ts` read; 16,846 files; 106 rules native, 142 in JavaScript (59 of them `eslint/rules/plugin.ts`); only `eslint-import-resolver-typescript` reported removable                                                                                                                          |
| `bun lint --no-script --max-warnings 0 .`                                 | every rule but three ran on every file: "3 rules did not run in 5341 files because rules that run in JavaScript cannot read this from a type: `functional/immutable-data`, `functional/no-expression-statements`, `functional/prefer-immutable-types` (`TypeChecker.getBaseConstraintOfType`)", exit 2 |
| Whole tree, `bun lint` pass                                               | 28 s (idle-ish) to 57 s (load 88); 4.99 GB peak footprint; no finding                                                                                                                                                                                                                                  |
| Could those three run under `bun lint`?                                   | No. `bun lint` hands a JavaScript rule only a type's flags, its call and construct signature counts and its symbol name (`vendor/bun/docs/lint/plugins.mdx`). `prefer-immutable-types` walks the whole type through `is-immutable-type`; no shim of one checker method would make it equivalent        |
| Is there an untyped rule that reports the same?                           | No. Each of the three decides on the TYPE of an expression (is this array readonly, does this call return void, is this parameter's type mutable); a syntax rule cannot see that                                                                                                                       |
| The whole gate against the old `eslint .`, same tree, same hour, no cache | `bun run lint:cold`: 121 s wall, 238 s user, 9.65 GB peak footprint (load 31 to 46). `eslint . --max-warnings 0`: 400 s wall, 437 s user, 10.74 GB peak (load 37 to 57). Both found zero problems. Warm (narrow pass cache restored): 32 s, 9.65 GB                                                    |
| The narrow pass alone, cold, at load 60                                   | 589 s wall, 239 s user, 10.5 GB peak: the wall is the machine's load, the user time is the work                                                                                                                                                                                                        |
| The narrow pass on seeded violations                                      | reports exactly the four messages the full ESLint config reports on the same file (two `no-expression-statements`, one each of the other two)                                                                                                                                                          |
| `eslint-suppressions.json`: 270 suppressed vs 269 found                   | the one row neither linter matches is `src/presentation/api/tables/comment-create-handler.ts`, `sovrium/no-raw-request-body`: ESLint prunes it too, so it was stale under ESLint already (hidden by `--pass-on-unpruned-suppressions`). Removed in this change; zero unexplained                       |
| Directives naming a rule turned off                                       | both linters report them as unused: `bun lint` reports 252 directives naming a typed rule, the narrow pass 449 naming the others; every one of them is used by the pass that owns its rule                                                                                                             |

## Decision

### D1 — `bun run lint` is `scripts/quality/check-lint.ts`, two passes judged as one

- **Pass 1, `bun lint`**, over the tree with `eslint.config.ts`, the three typed rules turned
  off BY NAME (`--rule '<id>: off'`). Never `--allow-unsupported`: a rule `bun lint` cannot run
  is exit 2, and exit 2 fails the gate. A rule the config adds tomorrow that `bun lint` cannot
  run fails the gate the day it lands; it never goes quiet.
- **Pass 2, ESLint**, with `eslint/functional-typed.config.ts`: every block of the root config,
  its `rules` cut to the three typed ones. Their file scoping, options and every downstream
  `'off'` are the root config's by construction. It lints `src` and the root `*.config.ts`
  (`eslint/functional-typed-rules.ts`), the `files` of the only block that attaches the plugin
  and its typed parser options.
- **The judge** (`scripts/lib/lint-passes.ts`): an unused-directive report counts only from the
  pass that owns the rule it names; every other problem counts, warnings included. That is the
  `--max-warnings 0` contract of the old step.
- The passes run one after the other: their peaks would otherwise add on a 16 GB runner that
  runs other gates in the same job.
- `--fix` passes `--fix-type problem,suggestion,layout`: each pass would otherwise delete the
  other pass's directives as unused.
- The quality step is renamed `Lint`, the lane step `lint`. CI's Lint job keeps running
  `bun run lint`; its ESLint cache now serves the narrow pass alone.

### D2 — `Lint Canary` holds the split

`scripts/drift/check-lint-canary.ts`, enforcing, no baseline. It seeds a sample of every rule
family for `bun lint` (native core, native plugin, JavaScript plugins, `sovrium/*`) and the
three typed rules for the narrow pass, through each pass's own command line or config, and
fails when the owner stops reporting one, when a pass reports a rule it does not own, or when a
typed rule is on in a top-level directory the narrow pass does not lint. Injected breaks (a
rule cut from the narrow config, a `sovrium/*` rule turned off for `bun lint`, the `no-null`
wrapper's listener renamed) each turned it red.

### D3 — `eslint-plugin-unicorn` 81, with `no-null` held to value positions

Unicorn 81 makes `no-null` report `null` in a type (`T | null`): about 4,400 new sites, with no
option to turn it off. It also adds type-aware exemptions that `bun lint` could not run (the same
refusal as D1). `eslint/unicorn.config.ts` registers the rule under its own id, wrapped: the
`TSNullKeyword` listener is dropped and the rule gets no program, so it reports what unicorn 80
reported, minus the browser APIs 81 learnt to exempt. The tree had no finding before and has
none after; no directive or suppression changed meaning. Rewriting type-position `null` to
`undefined` is not a lint fix: it changes what the types say about values the code does not own
(DOM, drivers, JSON), and the rule itself offers it only as a suggestion. **The founder accepts
or rejects this scoping** (owed).

### D4 — What stays ESLint's

- ESLint, `typescript-eslint` and every plugin stay installed: the narrow pass loads the whole
  config (a directive naming any rule must resolve), and editors run ESLint on `eslint.config.ts`.
  `eslint-import-resolver-typescript`, which `--doctor` reports removable, stays for the same two
  readers.
- The config tests under `eslint/` keep using ESLint's API (`eslint/untyped-eslint.ts`).
- `ESLint Files Liveness` and `Boundary Pattern Liveness` read the config tree, not a linter, and
  are unchanged.

## Consequences

- A cold gate goes from about 400 s to about 120 s on the same machine and hour, a warm one to about
  30 s. The narrow pass is most of what is left: it builds the same bounded type-aware program and
  runs the costliest rule. `bun lint` alone lints the whole tree in about half a minute.
- Memory: `bun lint` peaks near 5 GB, the gate near 9.7 GB (the old run peaked at 10.7 GB; the
  narrow pass is bounded by the same `tsconfig.eslint-typed.json` the old run was). On the
  16 GB CI runner the two never overlap; the job still runs drift, Knip and the progress check
  beside the lint, as before.
- Bun is now the linter as well as the runtime, test runner, formatter and type checker. A Bun
  bump can change lint verdicts: run `bun run lint` on every bump, and re-read `--doctor` for a
  rule that moved between native and JavaScript.
- The CI runners must carry Bun 1.5.0 (`bun-version-guard` fails otherwise): a host
  change, asked of the maintainer.

## Alternatives

- **`--allow-unsupported`.** Rejected by the founder's design: it skips the three rules in
  5,341 files and prints a warning nobody reads.
- **Drop the three rules.** Rejected: they are the immutability half of the functional
  programming law in `domain/` and `application/` (`docs/architecture/functional-programming.md`).
- **Keep `eslint .` as the gate.** Rejected: five minutes of Node for 245 rules, 242 of which
  `bun lint` runs in seconds.
- **A shim for `getBaseConstraintOfType` in a wrapper plugin.** Rejected after reading the
  `bun lint` type host: the other two-thirds of what `prefer-immutable-types` reads are not there
  either.
