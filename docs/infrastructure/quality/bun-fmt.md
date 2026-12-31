# `bun fmt` — the repository formatter

## Overview

**Package**: none (built into the Bun runtime; its version is the `packageManager` pin, held by `Bun Version Drift`)
**Version**: Bun 1.5.0
**Purpose**: Formats every source, config and prose file the gate covers, and is the Tier-1 `Format` step ([ADR-049](../../architecture/decisions/049-bun-fmt-formatter.md))
**Full Reference**: https://bun.com/docs/format

`bun fmt` is Bun's port of Prettier. It reads the Prettier config the repository already had.
Prettier itself is still a runtime dependency of the binary, for a different job: see
[`prettier.md`](./prettier.md).

## Commands

| Command                           | What it does                                                                   |
| --------------------------------- | ------------------------------------------------------------------------------ |
| `bun run format`                  | `bun fmt .`, which rewrites every covered file in place                        |
| `bun run format:check`            | `bun fmt --check .`, read-only; exits 1 if a file needs formatting             |
| `bun fmt --check <file>...`       | the lane-mode check: only the files you touched                                |
| `bun fmt --list-files .`          | the files the gate covers, one per line                                        |
| `bun fmt --debug-check .`         | fails if formatting a file would change what it means                          |
| `bun fmt --doctor`                | which config it read, which plugins are built in, which packages are removable |
| `bun fmt --stdin-filepath=<path>` | formats stdin AS that path and prints it; the path need not exist              |

**Exit codes**: 0 means clean, 1 means a file needs formatting, 2 means an error (a syntax
error, an unmatched pattern, an unsupported plugin). Treat 2 as a failure: it is the case in
which `bun fmt` skips files. `--cache` and `--cache-location` are accepted and do nothing;
every run formats every file, in about a second for this tree.

## Configuration

Two files, both unchanged from the Prettier era and read by `bun fmt` directly:

- **`.prettierrc.json`** sets `semi: false`, `trailingComma: "es5"`, `singleQuote: true`,
  `tabWidth: 2`, `useTabs: false`, `printWidth: 100`, `singleAttributePerLine: true`, and
  `plugins: ["prettier-plugin-tailwindcss"]`. `bun fmt` maps that plugin onto its built-in
  Tailwind class sorter.
- **`.prettierignore`**, read together with `.gitignore` and `.git/info/exclude`.
  Anchored `!` negations work: `scripts/library/sources/*/manifest.json` and
  `overrides.yaml` are re-included. `scripts/quality/format-ignore.test.ts` holds both
  directions.

There is no `[fmt]` section in `bunfig.toml`. Adding one would make `bun fmt` read it in
place of the Prettier config. Moving the config there is deferred (ADR-049 D3).

What the config means for code you write: no semicolons, single quotes, a 100-character
line, trailing commas where ES5 allows them, two-space indentation, and one JSX/HTML
attribute per line once an element wraps.

## Writing formatted files from a script

A script never formats by hand and never imports Prettier. It calls `scripts/lib/format.ts`:

```typescript
import { formatText } from '../lib/format'

// Formats AS the target path: the extension picks the language, and the
// ignore files apply exactly as they do to the gate.
writeFileSync(target, formatText(contents, target))

// A generator whose output the gate IGNORES (`*.generated.ts`) but which has
// always been written formatted:
writeFileSync(target, formatText(contents, target, { ignore: 'none' }))
```

- An ignored path comes back unchanged with exit 0, and so does a path outside the
  repository. Prettier behaves the same way.
- Text that does not parse, or a path whose language cannot be inferred, throws a
  `FormatError` naming the file.
- The helper runs `process.execPath`, never the first `bun` on PATH.

## The gate

The `Format` step (`--skip-format`) in `scripts/quality/check-quality.ts` runs in two parts:

1. A census, `bun fmt --list-files .` (`scripts/quality/check-format.ts`). Zero files, or a
   listing that failed, is a FAILURE. `--check` prints "All matched files use Prettier code
   style!" and exits 0 when an ignore rule has swallowed the whole tree.
2. `bun fmt --check .`, where any non-zero exit fails the step.

CI's Lint job runs the same `bun run format:check` as `Format check (bun fmt)`.

## Troubleshooting

| Symptom                                          | Cause and fix                                                                                                                                           |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Format` fails with `[warn] <file>`              | Run `bun run format` (or `bun fmt <file>`), then commit the result                                                                                      |
| `Format` fails with exit 2                       | `bun fmt` could not parse a file, or a pattern matched nothing. The error names the file; fix the syntax                                                |
| `Checked no files`                               | An ignore rule now matches the whole tree. Read the last change to `.prettierignore` or `.gitignore`                                                    |
| `error: Script not found "fmt"`                  | Your Bun is older than 1.4.4 (1.4.3 prints exactly this). Install the `packageManager` version                                                          |
| A merge left conflict markers in a Markdown file | Resolve them BEFORE formatting. A formatter reads `<<<<<<<` as prose and reflows it                                                                     |
| Your editor formats differently from the gate    | It is running Prettier with a different config, or none. `.prettierrc.json` is the config; `bun fmt` and Prettier agree on this tree (ADR-049 Evidence) |

## Known difference from Prettier

In a CSS custom-property value, `bun fmt` keeps double quotes (`--font-sans: "Geist
Variable"`), where Prettier with `singleQuote: true` rewrites them to single. Both tools
accept the single-quoted form, and no committed file is affected.
