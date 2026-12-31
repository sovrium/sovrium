# `bun lint` — the repository linter

## Overview

**Package**: none (built into the Bun runtime; its version is the `packageManager` pin, held by `Bun Version Drift`)
**Version**: Bun 1.5.0
**Purpose**: Runs every rule of `eslint.config.ts` it can, as the first pass of the Tier-1 `Lint` step ([ADR-159](../../architecture/decisions/159-bun-lint-gate.md)); a narrow ESLint pass runs the three rules it cannot
**Full Reference**: https://bun.com/docs/lint

`bun lint` reads the ESLint flat config the repository already had (`eslint.config.ts` and
`eslint/`), runs ESLint's core rules and the `@typescript-eslint`, `import`, `react` and
`react-hooks` plugins natively, and runs every other plugin's rules (ours in `eslint/rules/`,
`functional`, `unicorn`, `boundaries`, `playwright` and the rest) from `node_modules` in a
JavaScript host. The rules themselves, their scoping and `eslint-suppressions.json` are
unchanged: [`eslint.md`](./eslint.md) still documents them.

## Commands

| Command                               | What it does                                                                              |
| ------------------------------------- | ----------------------------------------------------------------------------------------- |
| `bun run lint`                        | the gate: `scripts/quality/check-lint.ts`, both passes over the tree, one verdict         |
| `bun run lint <path>...`              | the same over named files or directories (the lane-mode check)                            |
| `bun run lint:fix`                    | both passes with `--fix --fix-type problem,suggestion,layout` (never a directive removal) |
| `bun run lint:cold`                   | the gate with the narrow pass's cache off (`--no-cache`)                                  |
| `bun run lint:prune-suppressions`     | `bun lint --prune-suppressions` with the three typed rules off by name                    |
| `bun lint --no-script --doctor`       | which rules run natively, which in JavaScript, which packages are removable               |
| `bun lint --no-script --explain <id>` | a native rule's documentation                                                             |

`lint:prune-suppressions` prunes with `bun lint` alone, so it would drop a row of one of the three
typed rules (off there). The file holds none today; if one is ever added, the prune fails closed:
the narrow pass reports the un-suppressed violation and the gate goes red.

`bun lint` with no argument runs the `lint` script, which is the driver: `package.json` has
one, and `bun lint` defers to it. `--no-script` runs the built-in linter itself.

## Why there are two passes

`bun lint` hands a JavaScript rule only a little of a type: its flags, how many call and
construct signatures it has, and its symbol's name. Three rules need more:

| Rule                                  | Reads                                                       |
| ------------------------------------- | ----------------------------------------------------------- |
| `functional/immutable-data`           | `checker.getBaseConstraintOfType`                           |
| `functional/no-expression-statements` | the same (its `ignoreVoid` option asks for the return type) |
| `functional/prefer-immutable-types`   | the same, then the whole type through `is-immutable-type`   |

`bun lint` refuses them with exit 2 ("3 rules did not run in 5341 files") instead of skipping
them. `--allow-unsupported` would turn that into a warning and skip them: the gate never passes
it. The driver turns those three off for `bun lint` by name (`--rule '<id>: off'`) and runs them
with ESLint through `eslint/functional-typed.config.ts`, which is the root config with every
other rule cut, over `src` and the root `*.config.ts` (`eslint/functional-typed-rules.ts`).

Each pass then reports the `eslint-disable` directives that name the other pass's rules as
unused (both linters treat a directive for a rule that is off as unused). The judge in
`scripts/lib/lint-passes.ts` keeps an unused-directive report only from the pass that owns the
rule it names, so an unused directive still fails the gate whichever rule it names.

`Lint Canary` (`scripts/drift/check-lint-canary.ts`) holds the split: it seeds violations of a
sample of rules from every family for `bun lint`, of the three typed rules for the narrow pass,
and fails when the pass that owns one stops reporting it.

## Numbers (2026-12-20, 14 cores, Bun 1.5.0)

| Run                                        | Wall                          | Peak memory             |
| ------------------------------------------ | ----------------------------- | ----------------------- |
| `bun lint` pass, whole tree (16,846 files) | 28 to 57 s                    | 5.0 GB footprint        |
| the whole gate, cold (`lint:cold`)         | 121 s (old `eslint .`: 400 s) | 9.65 GB (old: 10.74 GB) |
| the whole gate, warm                       | 32 s                          | 9.65 GB                 |
| `Lint Canary`                              | about 22 s                    | under 1 GB              |

The machine was under a load average of 50 to 90 from other sessions during every
measurement: read the walls as upper bounds. The passes run one after the other so their peaks
never add.

## Unicorn's `no-null`

`unicorn/no-null` is held to value positions by a wrapper in `eslint/unicorn.config.ts`: unicorn
81 added a report on `null` in a type (`T | null`, about 4,400 sites) with no option to turn it
off, and type-aware exemptions `bun lint` could not run. The wrapper drops the type-position
listener and gives the rule no program, so it keeps unicorn 80's verdicts plus 81's new built-in
browser-API exemptions. `Lint Canary` fails if the wrapper stops holding.

## Troubleshooting

| Symptom                                             | Cause and fix                                                                                                                       |
| --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| `Lint: bun lint exited 2: … rules did not run …`    | a rule reads more of a type than `bun lint` hands it. Add it to `TYPED_FUNCTIONAL_RULES` only if it is typed, and say so in ADR-159 |
| `Lint: ESLint typed pass exited 2`                  | the narrow config did not load, or a file is outside `tsconfig.eslint-typed.json` (see `eslint/functional.config.ts`)               |
| `Unused eslint-disable directive … (…, typed pass)` | the directive names a typed rule that no longer reports there: delete that name from it                                             |
| a typed rule's directive reported by `bun lint`     | impossible by construction; if it happens, the judge's owner test is wrong (`scripts/lib/lint-passes.test.ts`)                      |
| `bun lint` runs the driver again, forever           | a pass lost `--no-script`                                                                                                           |

## References

- [ADR-159 — `bun lint` is the lint gate](../../architecture/decisions/159-bun-lint-gate.md)
- [`eslint.md`](./eslint.md) — the rules, the config tree, the suppressions file
- `docs/architecture/quality-gates.md` — the `Lint` and `Lint Canary` contracts
