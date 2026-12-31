# ADR 049: `bun fmt` is the repository formatter; Prettier stays as a runtime library

**Status**: Accepted
**Date**: 2026-10-23
**Decision Makers**: Founder + Architecture Review
**Related**: [ADR-044 — `bun check` is the typecheck gate](./044-bun-check-typecheck-gate.md) (the same move, one tool earlier) · [ADR-031 — vendored foundational dependencies](./031-vendor-foundational-dependencies-as-squashed-subtrees.md) (`vendor/bun` moves with the runtime pin)

---

## Context

Bun 1.4.4 ([release notes](https://bun.com/blog/bun-v1.4.4), [reference](https://bun.com/docs/format))
ships `bun fmt`, a port of Prettier whose JavaScript and TypeScript printer comes from
`oxc_formatter`. It reads `.prettierrc*`, `prettier.config.*`, `.prettierignore`, `.gitignore`
and `.git/info/exclude`, accepts every Prettier option under the same name, and builds in the
plugins this repository used. Upstream reports that it passes 99.1 % of Prettier 3.9.9's own
formatting tests, with YAML the weakest at 95.9 %, and that 57 of 74 Prettier-formatted
open-source repositories came out byte-identical.

Before this ADR the repository had two formatters that agreed by coincidence:

- the Tier-1 gate and CI ran the Prettier CLI (`prettier --check .`), 2.6 minutes per run on
  this tree, with a cache that cannot follow a CI workspace;
- every script that writes a file the gate reads (`bun run progress`, the console-capture
  harness, the design-asset generators) called Prettier's API through `resolveConfig`.

The binary also ships Prettier: `sovrium build` formats generated HTML with it
(`src/application/use-cases/server/static-content-generators.ts`), the design-system import
writes its page sidecars with it, and `CLI-LIBRARY-BLOCKS-030` promises operators that the
fragments `sovrium` writes into their project are Prettier-clean. `bun fmt` has no
JavaScript API, and nothing documents it as reachable from a `bun build --compile`
executable.

## Evidence (measured 2026-10-23, Bun 1.4.4, Prettier 3.9.10, 14 cores)

| Probe                                                                                                                                                                        | Result                                                                                                                                                                                               |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `bun fmt --doctor`                                                                                                                                                           | reads `.prettierrc.json`; 14,075 files formatted natively; `prettier-plugin-tailwindcss` is BUILT IN; `not_supported: []`, `options_not_supported: []`                                               |
| File set: `bun fmt --list-files .` against `prettier.getFileInfo` over every tracked and untracked-unignored file                                                            | the SAME 14,075 files, zero on either side alone. The anchored `!` negations in `.prettierignore` hold: all eight `manifest.json` and eight `overrides.yaml` under `scripts/library/sources/` are in |
| `bun fmt --check .` on the tree Prettier had formatted                                                                                                                       | zero files differ; exit 0 in 1.06 s, against 2.6 min for `prettier --check .`                                                                                                                        |
| `bun fmt --debug-check .`                                                                                                                                                    | clean on all 14,075 files                                                                                                                                                                            |
| Formatting from a MANGLED input (each sample reflowed to width 40 with double quotes, then formatted back by both tools)                                                     | identical on 60/60 `.ts`, 60/60 `.tsx`, 60/60 `.md`, 60/60 `.yaml`, 60/60 `.json`, 17/17 `.yml`, 11/11 `.html`, 2/2 `.js`; 1/2 `.css` (below)                                                        |
| Tailwind class order (`className`, `cn()` arguments, template literals, HTML `class`, arbitrary and unknown utilities)                                                       | identical                                                                                                                                                                                            |
| Edge cases: YAML block and folded scalars, anchors, Markdown tables, generated-block comments, conflict markers, JSON array collapse, nested ternaries, `// prettier-ignore` | identical                                                                                                                                                                                            |

**The one divergence.** In a CSS custom-property value, Prettier with `singleQuote: true`
rewrites `--font-sans: "Geist Variable", sans-serif` to single quotes; `bun fmt` leaves the
double quotes alone. No committed file is affected. Both tools accept the single-quoted form
that an editor running Prettier produces.

**Exit codes.** 0 means clean, 1 means a file needs formatting, 2 means an error: a syntax
error, an unmatched pattern or an unsupported plugin. On exit 2, the affected files are
SKIPPED. `--check` on a tree where every file is ignored prints "All matched files use
Prettier code style!" and exits **0**.

## Decision

### D1 — The gate and every repo writer use `bun fmt`

- `bun run format` is `bun fmt .` and `bun run format:check` is `bun fmt --check .`. The
  Tier-1 step is named `Format` and keeps `--skip-format`. CI's Lint job runs
  `Format check (bun fmt)`.
- Scripts that write formatted files go through `scripts/lib/format.ts`:
  - `formatText(text, filepath)` pipes the text through `bun fmt --stdin-filepath`. A path
    the ignore files exclude comes back unchanged, as it does with Prettier.
  - A generator whose output is ignored by the gate but has always been written formatted
    (`*.generated.ts`) passes `ignore: 'none'`.
  - The helper spawns `process.execPath`, so an older Bun on PATH can never be the
    formatter.

### D2 — The gate fails closed

The step fails on exit 1 **and** exit 2. Before `--check`, it runs a `--list-files` census
(`scripts/quality/check-format.ts`), and an empty or unlistable tree counts as a failure.
`--check` alone would pass a tree that an ignore rule had swallowed. This is the same rule
`bun check` (ADR-044) and the tsgo gate already follow.

### D3 — One config, unchanged

`.prettierrc.json` and `.prettierignore` remain the only formatter config. `bun fmt` reads
both. Editors running the Prettier extension keep producing the same layout, so
`prettier-plugin-tailwindcss` stays a devDependency for them, even though `--doctor` reports
it removable. Moving the config to `bunfig.toml` `[fmt]` is deferred. Doing it would turn on
TOML formatting and drop the editor path.

### D4 — Prettier stays a runtime dependency of the binary

`prettier` stays in `dependencies`, for the three product uses in Context. Removing it from
the product would be a separate, product-owned decision. It would need a formatter that a
compiled executable can call.

## Consequences

- The mass reformat expected when this was planned did not happen. The tree was already
  byte-identical under `bun fmt`, so no `style:` commit and no `.git-blame-ignore-revs` were
  needed.
- The format step went from 2.6 minutes to about a second. Its idle budget dropped from
  120 s to 15 s, and nothing is left to cache.
- `bun run progress` formats only the user-story files its rewriter actually changed. The
  rest pass through, because the gate already holds them formatted.
- Bun is now the formatter as well as the runtime, test runner and type checker, so a Bun
  bump can change formatting. Rerun `bun fmt --check .` on every bump. A diff on the bump
  is a formatter change, and it goes in a `style:` commit of its own.
- Prettier's API is no longer exercised by any gate. `CLI-LIBRARY-BLOCKS-030` and the
  `sovrium build` specs still exercise the runtime library.

## Alternatives

- **Keep the Prettier CLI.** Rejected: 2.6 minutes per run, a cache that cannot follow a CI
  workspace, and a gate and writers that agree only by coincidence.
- **Hybrid: `bun fmt` for code, Prettier for YAML or Markdown.** It was the planned
  fallback if parity failed. The evidence above made it unnecessary.
- **Biome.** Evaluated and rejected on 2026-07-08: no Markdown formatting, and no
  equivalent of this repository's lint enforcement. That reasoning is unchanged and does
  not apply to `bun fmt`, which replaces only the formatter.
