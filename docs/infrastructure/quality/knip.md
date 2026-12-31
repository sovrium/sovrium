# Knip Dead Code Detector

## Overview

**Package**: `knip`
**Version**: `6.57.0` — exact pin (house style for tools whose behaviour moves the gate)
**Purpose**: Comprehensive tool for detecting and removing unused code, dependencies, exports, and configuration issues. Helps maintain a clean, optimized codebase by identifying dead code that accumulates over time.

### The 6.27.0 hold, and how it was lifted (2026-10-05)

**Knip 6.28.0 changed how unused _re-exports_ in entry barrel files are reported.**
Sovrium lists barrels as `entry` and sets `includeEntryExports: true` (see
`knip.config.ts`). Up to 6.27.0 a symbol re-exported by a barrel counted as used when
_anything_ imported the barrel; from 6.28.0 the re-export must itself be imported. On
2026-09-03 that failed the gate with 432 unused exports + 182 unused types, so knip was
held at an exact `6.27.0` (a caret would have let 6.28+ straight back in).

The hold was lifted with the 2026-10-05 dependency refresh. Re-measured on `6.39.0`:
**288** findings (171 exports + 117 types) — 138 in `src/`, 131 in `specs/`, 19 in
`scripts/` and `eslint/` — every one a genuinely dead re-export or an export nothing
imported, exactly as the hold's note predicted. They were cleared rather than ignored:
`codebase-refactor-auditor` took `src/`, `product-specs-architect` took `specs/` (the
`specs/fixtures/index.ts` barrel turned out to be imported by nobody — `@/specs/fixtures`
resolves to the sibling file `specs/fixtures.ts`), and the toolchain took its own trees.
No ignore and no `@public` tag was added. One config line was: `specs/global-setup.ts`
and `specs/global-teardown.ts` are excluded from the `specs/**/*.ts` entry glob, because
Playwright consumes their default exports through `playwright.config.ts` and the project
glob plus `includeEntryExports` would otherwise report them.

**The lesson for the next bump**: a knip release that reports more is usually reporting
the truth. Measure the findings by tree, route each tree to its owner, and keep the pin
exact so the next behaviour change arrives as a deliberate bump rather than through a
caret.

## What Knip Detects

1. **Unused Files** - Source files that aren't imported anywhere in the project
2. **Unused Dependencies** - Packages listed in `package.json` but never used in code
3. **Unused devDependencies** - Development tools that aren't actually referenced
4. **Unused Exports** - Functions, classes, or variables exported but never imported
5. **Unreachable Code** - Dead code paths that can never be executed
6. **Duplicate Exports** - Same identifier exported multiple times
7. **Unlisted Dependencies** - Imports that aren't declared in `package.json`
8. **Configuration Issues** - Missing or incorrect tool configurations

## Why Knip is Important

- Reduces bundle size by removing unused code
- Speeds up TypeScript compilation by eliminating unused files
- Identifies unused dependencies that can be removed
- Maintains codebase hygiene during refactoring
- Catches errors like missing dependencies early
- Provides visibility into actual code usage patterns

## Running Knip with Bun

```bash
# Detection only (no modifications) - recommended first step
bun run clean

# Auto-fix unused exports (recommended after reviewing findings)
bun run clean:fix

# Alternative: Direct bunx commands
bunx knip                     # Detection only
bunx knip --fix               # Auto-fix

# Check specific issues
bunx knip --dependencies      # Only check dependencies
bunx knip --exports           # Only check exports
bunx knip --files             # Only check unused files

# Generate detailed report
bunx knip --reporter json     # JSON output
bunx knip --reporter markdown # Markdown report

# Watch mode (continuous monitoring)
bunx knip --watch

# Include/exclude patterns
bunx knip --include "src/**/*"
bunx knip --exclude "**/*.test.ts"
```

## The --fix Flag

### What --fix Does Automatically

- Removes unused exports from source files
- Cleans up dead code that can be safely deleted
- Auto-fixes simple issues without manual intervention

### What --fix Does NOT Do

Requires manual action:

- Remove unused dependencies from `package.json` (suggests removal)
- Delete unused files (reports them but doesn't delete)
- Modify complex export patterns (reports issues)
- Fix configuration problems (reports recommendations)

## Understanding Knip Output

### Example Output

```bash
Unused files (2)
  src/old-module.ts
  src/deprecated.ts

Unused dependencies (1)
  lodash

Unused devDependencies (1)
  @types/jest

Unused exports (3)
  src/utils.ts: helperFunction, CONSTANT_VALUE
  src/types.ts: OldInterface

Unlisted dependencies (1)
  lodash (imported in src/formatter.ts)
```

## Addressing Knip Findings

1. **Unused Files**: Review and delete if truly unused, or add imports if needed
2. **Unused Dependencies**: Run `bun remove <package>` to remove from `package.json`
3. **Unused Exports**: Run `bun run clean:fix` to auto-remove, or keep if part of public API
4. **Unlisted Dependencies**: Run `bun add <package>` to add to `package.json`

## Integration with Bun

- Command: `bun run clean` (runs `knip` - detection only)
- Command: `bun run clean:fix` (runs `knip --fix` - auto-fix unused exports)
- Execution: Knip runs via `bunx` (Bun's package executor)
- Speed: Fast analysis leveraging Bun's performance
- Compatibility: Works seamlessly with Bun's module resolution

## Configuration

**The live configuration is `knip.config.ts` at the repository root, and it is the only
one.** There is no `knip.json`; Knip supports one (and a `"knip"` field in
`package.json`), but this repo uses the TypeScript form so the reasoning behind each
entry can live beside it as a comment. Read that file — this section explains the
_shape_ and the traps, not the values, which rot.

Two settings do most of the work:

| Setting                   | Value  | Why                                                                                                                                                   |
| ------------------------- | ------ | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `includeEntryExports`     | `true` | Without it an entry file's exports are never reported, and with a wildcard entry set that means no export is ever reported. See the blind spot below. |
| `ignoreExportsUsedInFile` | `true` | A helper used only by its own module is not dead code.                                                                                                |

### The `entry` set is a REACHABILITY ROOT SET, and that is a load-bearing distinction

Knip starts from `entry` and walks imports. Whatever it reaches is "used". So an entry
pattern is not a hint about where to look — it is an assertion that those files are
roots and therefore, by construction, **never unused**.

The entry list is deliberately the narrowest set that still resolves the whole live
graph: `src/index.ts`, the two browser bundles (`presentation/islands/client.ts`,
`islands/island-client.tsx`), the page-search worker entry, and the test/tooling trees
that are genuinely their own roots (`src/**/*.test.{ts,tsx}`, `eslint/**`, `scripts/**`,
`specs/**`).

Islands need no enumeration: `island-registry.ts` registers each one with a literal
`lazy(() => import('./…'))` specifier, which Knip resolves statically.

`src/cli/index.ts` is deliberately absent — `src/index.ts` reaches it, and adding it
back makes Knip report a redundant entry pattern (which fails the gate).

### The blind spot that hid three dead SDKs for four months

`src/**/index.{ts,tsx}` used to sit in `entry`, on the stated reason "layer-internal
barrels, which callers import by directory". Moving it to `ignore` on 2026-09-03 is the
single most important thing to understand about this config, because a barrel matched by
an entry glob silences **three axes at once**:

1. the barrel is a reachability root, so it is never reported as an unused FILE, no
   matter who imports it — or whether anyone does;
2. everything it re-exports is therefore reachable, so those leaf files are never
   reported either;
3. and the leaves' `import`s count as real package usage, so the packages underneath
   look USED to the dependency axis.

The deleted **src/infrastructure/ai/providers/** was exactly that shape: an orphan barrel re-exporting
two SDK-constructor wrappers, each carrying a `@public` tag (a Knip built-in
always-ignored tag, so the export axis was blind too). Four axes silent, for four
months, over three AI SDKs and ~27 MB of `node_modules`.

**`ignore` is not a weaker `entry` — it is a different thing.** `ignore` removes a file
from the _report_ without making it a _root_. A barrel with a real importer stays
reachable through that importer; one without simply becomes invisible, and the files
under it are judged on their own importers. That is what was wanted all along. Measured:
with the glob as an entry `bun run clean` is green; moved to `ignore` it immediately
reported an eight-file orphan cluster and the unused dependencies underneath it.

The wider clean-up that followed (16 packages) was found by hand with `rg`
over every `*.ts`/`*.tsx` outside `node_modules/` and `vendor/`. Knip found the AI
subtree once the hole was closed; it did not find the other thirteen, because a package
imported by a reachable file is used as far as Knip is concerned even when the importer
itself is dead weight.

**Before adding anything to `entry`, ask whether it is genuinely a root.** If the answer
is "no, but I want Knip to stop reporting it", the entry you want is `ignore`.

### `@public` is a Knip BUILT-IN tag, and it can never hint

The forward-prep opt-out is a `@public` JSDoc tag above an export. It needs no
configuration: `analyze.js` calls `isAlwaysIgnored(jsDocTags)` and `continue`s on the
first line of its per-export loop, before any user `tags` setting is read. `@beta` and
`@alias` behave identically.

Two consequences:

- `knip.config.ts` carries **no `tags` entry**. A `tags: ['-public']` line lived there
  and was inert — verified by deleting it and getting a byte-identical report. It was
  removed rather than kept with a caveat, because reading it as _the mechanism_ is what
  put a false claim into two source-of-truth files.
- Because that `continue` fires before Knip's tag-hint path, **Knip can never emit a
  hint about a `@public` tag** — not "this tag is now redundant", not any hint. A stale
  `@public` on an export that has since gained a real consumer accumulates silently, and
  only a manual audit finds it. Procedure, and the rename option that would make hints
  fire: `docs/infrastructure/quality/knip-forward-prep.md`.

Knip is not blind to dead exports in general — only to `@public`-tagged ones. An
untagged unreferenced export is still reported and still fails the gate.

| Scenario                                    | Action                      |
| ------------------------------------------- | --------------------------- |
| Schema authored ahead of route wiring       | `@public` + reason in JSDoc |
| Helper that has clearly no future consumer  | Delete the export           |
| Branded type awaiting adoption at callsites | `@public` + adoption note   |
| Unsure / needs review                       | `@public` + `TODO(audit):`  |

### `ignore` — every entry needs a reason AND an exit condition

`ignore` is path-level, and it is the only mechanism for an unused _file_: `@public`
silences an unused _export_, so a file whose every export is tagged still reports.

The list holds two kinds of entry, and the difference matters:

1. **Structural conventions** — `src/**/index.{ts,tsx}`. No exit condition; barrels are
   how this codebase is organised.
2. **Genuinely unreachable fixtures** — e.g. the ESLint known-bad/known-good fixture that
   its sibling `.test.ts` lints by PATH, so the exports are read as source text and never
   imported. Exit condition: delete the entry when the fixture goes.
   A third kind, a **frozen orphan backlog**, is the pattern to reach for when a fix
   surfaces dead files that the toolchain may not delete itself (deleting `src/` belongs to
   `codebase-refactor-auditor`): baseline them as path entries, each with its own exit
   condition, so the NEXT orphan fails the gate while the frozen ones drain — the
   `eslint-suppressions.json` pattern applied to Knip. The barrel fix of 2026-09-03 froze
   seven such files this way; they were deleted on 2026-10-29 and the block went with them,
   so the list holds none today.

There is a counter-example in the file worth reading before adding an entry:
`src/domain/models/app/tables/record-comment.ts` has no importer, yet ignoring it would COST
coverage — its co-located test is matched by the `src/**/*.test.{ts,tsx}` entry pattern,
so the test already makes it reachable, and an ignore would additionally hide any
unreferenced export added to it. Verified by probe.

### `ignoreDependencies` — packages Knip cannot resolve, not packages that are unused

Every entry names a package that IS used, by a route Knip's static analysis cannot see:
a binary spawned as a subprocess (`impeccable`, `@effect/tsgo`), a compiler
alias (`@typescript/native`), a CSS-only package (`tw-animate-css`), or forward-prep
that is honestly labelled as such.

A package that is genuinely unused belongs in `bun remove`, not here. The AI SDK entries
are the cautionary case: they sat in `ignoreDependencies` as "forward-prep for the
multi-provider adapters" until the argument expired and they were removed.

A package whose only importer is itself a baselined orphan is the one case where an
entry may knowingly hide something; it must say so and carry the same exit condition as
the orphan's line. `@react-pdf/renderer` was that case until 2026-10-29, when its sole
importer was deleted and the package removed with it.

### `ignoreBinaries` tracks Knip's OWN built-in list, so it moves on upgrade

These are OS/process binaries spawned by test and cleanup scripts (`ps`, `pkill`,
`taskkill`, `which`, `where`, `pgrep`, `lsof`, `tail`) — never npm packages, so Knip
cannot resolve them as dependencies.

The trap: Knip ships its own built-in binary allowlist (`knip/dist/constants.js`), and it
changes between versions. An upgrade that ADDS a name makes the entry here redundant — a
hint, which fails the gate. One that DROPS a name makes the missing entry a real
unlisted-binary finding. `systemctl` and `open` are absent from the list for exactly this
reason: `specs/fixtures/docker.ts` still spawns both, but knip 6.27 carries them
built-in. **Re-derive against `constants.js` on upgrade rather than guessing.**

### The workspace note that used to be a coverage gap

`packages/types` was a workspace Knip never analyzed: its `package.json`
`main`/`exports` pointed at an uncommitted generated `dist/`, so no entry file resolved
and the workspace contributed nothing to the graph. An unreferenced export added there
was never reported.

That workspace is gone. The config-type surface now lives in `src/index.ts`, which IS an
entry — so it is inside the graph, but note what that does and does not buy: as an entry
its exports are not reported unused, so Knip still will not tell you a config type is
dead. What guards that surface is `scripts/drift/check-sovrium-specifier-surface.ts`, which
checks it from the consumer side instead.

### Common Configuration Options

- `entry`: Entry point files (where analysis starts)
- `project`: Files to include in analysis
- `ignore`: Files/patterns to exclude (glob syntax)
- `ignoreDependencies`: Dependencies to skip checking
- `ignoreExportsUsedInFile`: Ignore exports used in same file

## When to Run Knip

1. **Weekly Maintenance** (recommended):

   ```bash
   bun run clean       # Detect unused code/dependencies
   bun run clean:fix   # Auto-fix unused exports (after review)
   ```

2. **Before Major Releases** (critical):

   ```bash
   bun run clean  # Full report before release
   ```

3. **During Refactoring** (helpful):

   ```bash
   bunx knip --watch  # Monitor changes in real-time
   ```

4. **After Dependency Updates** (recommended):

   ```bash
   bun run clean  # Verify no unused dependencies
   ```

5. **When Bundle Size Matters** (optimization):
   ```bash
   bun run clean  # Identify code to remove
   ```

## Knip vs Other Tools

| Tool                 | Purpose                       | When to Run             | Auto-Fix               |
| -------------------- | ----------------------------- | ----------------------- | ---------------------- |
| **Knip**             | Find unused code/dependencies | Weekly, before releases | Partial (exports only) |
| **TypeScript (tsc)** | Type checking                 | Before commits, CI/CD   | No                     |
| **Prettier**         | Code formatting               | Before commits, on save | Yes (full)             |
| **Bun Test**         | Functionality testing         | After changes, CI/CD    | No                     |

## Knip is NOT

- A linter (doesn't check code style or patterns)
- A type checker (doesn't validate types)
- A formatter (doesn't modify code style)
- A pre-commit check (too slow for every commit)

## Knip IS

- A maintenance tool (run periodically)
- A dead code detector (finds unused code)
- A dependency auditor (checks package usage)
- A codebase cleaner (helps remove cruft)

## Common Scenarios

### Scenario 1: After Refactoring

```bash
# You removed a feature and want to clean up leftover code
bun run clean           # Detect unused code
bun run clean:fix       # Auto-fix unused exports
# Review unused files and dependencies
# Remove unused dependencies: bun remove <package>
# Delete unused files manually
```

### Scenario 2: Optimizing Bundle Size

```bash
# Find what's not being used
bunx knip --reporter markdown > knip-report.md
# Review report and remove unused code
# Measure bundle size improvement
```

### Scenario 3: Dependency Audit

```bash
# Check if all dependencies are actually used
bun run clean --dependencies
# Remove unused ones: bun remove <package>
# Add missing ones: bun add <package>
```

### Scenario 4: Before Release

```bash
# Full cleanup before shipping
bun run clean           # Detect all issues
bun run clean:fix       # Auto-fix what can be fixed
# Address remaining findings manually
# Run again to verify: bun run clean
# Proceed with release if clean
```

## Performance Considerations

- Knip analyzes the entire codebase (can be slow on large projects)
- First run may take time as Knip builds dependency graph
- Subsequent runs are faster due to caching
- Use `--include`/`--exclude` to focus analysis on specific areas

## False Positives

Knip may report false positives in these cases:

- **Dynamic imports**: `import(dynamicPath)` may not be detected
- **Side-effect imports**: `import './side-effects'` without exports
- **Type-only exports**: Exports used only in type positions
- **Build-time usage**: Code used by build tools but not in source

### Handling False Positives

**There is no `@knip-ignore` comment, and there never was.** An earlier revision of this
page showed `// @knip-ignore` and `// @knip-ignore-file`; neither string appears anywhere
in Knip's source (`grep -rn "knip-ignore" node_modules/knip/dist/` finds nothing), so
both were inert decoration that read as an escape hatch.

The real mechanisms, in order of preference:

| Situation                                | Mechanism                                                                         |
| ---------------------------------------- | --------------------------------------------------------------------------------- |
| An export authored ahead of its consumer | `@public` JSDoc tag above the export (built-in, needs no config)                  |
| A whole FILE with no importer            | a path entry in `ignore` in `knip.config.ts`, with a reason and an exit condition |
| A package Knip cannot resolve statically | `ignoreDependencies`                                                              |
| A spawned OS binary                      | `ignoreBinaries`                                                                  |

`@public` silences an _export_, never a _file_ — a file whose every export is tagged
still reports as unused. That asymmetry is why `ignore` exists.

## Integration with CI/CD

Knip runs as its own step of the Tier-1 quality pipeline (`bun run quality` →
`Knip`), and a finding **fails the gate**. It is not advisory here.

Do not add a `continue-on-error` variant: this gate's whole value is that a new dead
export or dead package cannot land, and any frozen backlog in `ignore` /
`ignoreDependencies` exists precisely so the gate can be strict while old debt drains.

## Best Practices

1. **Run regularly** - Don't let dead code accumulate
2. **Review before auto-fixing** - Understand what will be removed
3. **Commit Knip config** - Share configuration with team
4. **Use in combination with other tools** - Knip complements TypeScript/Prettier
5. **Document exceptions** - Every `ignore` / `ignoreDependencies` entry carries a reason AND an exit condition; delete it when the reason goes
6. **Start with detection only** - Run without `--fix` first to understand findings
7. **Clean incrementally** - Don't try to fix everything at once

## Troubleshooting

### Knip reports too many false positives

- Check the `entry` set in `knip.config.ts` — but read "The `entry` set is a REACHABILITY
  ROOT SET" above first. Widening `entry` to quiet a report is how three dead SDKs
  survived four months; the setting you almost always want is `ignore`.
- Use `ignoreDependencies` for a package Knip cannot resolve statically (a spawned
  binary, a compiler alias, a CSS-only package) — never for one that is simply unused.
- Tag a forward-prep export `@public`, with a reason in the JSDoc.

### Knip is too slow

- Use `--include` to focus on specific directories
- Enable `skipLibCheck` in `tsconfig.json`
- Run on subsets of codebase rather than everything

### Knip removes code I need

- Review changes before committing (use `bunx knip` first)
- Add exports to public API if they're meant to be used externally
- Use `ignoreExportsUsedInFile: true` for utility functions

## References

- Knip documentation: https://knip.dev/
- Configuration guide: https://knip.dev/reference/configuration
- Rules reference: https://knip.dev/reference/rules
