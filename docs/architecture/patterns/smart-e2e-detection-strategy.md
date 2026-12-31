# Smart E2E Detection Strategy

## Overview

Sovrium's `bun run quality` command includes **smart E2E detection** to prevent timeouts during development. Instead of running all E2E tests on every change, the system intelligently detects which specs are affected by your changes and runs only those tests.

## Problem Statement

### Without Smart Detection

**Traditional Approach**:

```bash
bun run quality
  → ESLint ✓
  → TypeScript ✓
  → Unit Tests ✓
  → E2E Tests (ALL 500+ specs) ❌ Timeout after 90 minutes
```

**Issues**:

- Developer feedback loop is slow (10+ minutes for full E2E suite)
- Wastes CI resources running irrelevant tests
- Documentation-only changes trigger full E2E suite

### With Smart Detection

**Smart Approach**:

```bash
bun run quality
  → ESLint ✓
  → TypeScript ✓
  → Unit Tests ✓
  → Analyzing changed files... (3 files, mode: local)
  → E2E will run: 2 specs (@regression only)
     - specs/app/version.spec.ts
     - specs/api/auth/sign-up/email/post.spec.ts
  → E2E Regression Tests ✓ (2 min instead of 90 min)
```

**Benefits**:

- Fast feedback (minutes instead of hours)
- Relevant tests only (changed functionality)
- Documentation changes skip E2E entirely

## Architecture

### Detection Modes

The system operates in two modes based on environment:

| Environment   | Mode    | Detection Strategy                                                                         | Use Case                |
| ------------- | ------- | ------------------------------------------------------------------------------------------ | ----------------------- |
| **Local Dev** | `local` | Working tree (staged + unstaged + untracked) **∪** this branch's commits over local `main` | Developer workflow      |
| **CI/PR**     | `ci`    | Diff from merge-base with `origin/main`                                                    | Pull request validation |

**Auto-Detection**:

```typescript
// File: scripts/lib/effect/git-service.ts
export const getMode = (): Effect.Effect<'local' | 'ci', never, CommandService> =>
  Effect.gen(function* () {
    const cmd = yield* CommandService

    // Check if running in GitHub Actions
    if (process.env.GITHUB_ACTIONS === 'true') {
      return 'ci'
    }

    // Check if we're in a CI environment
    const ciEnvVars = ['CI', 'CONTINUOUS_INTEGRATION', 'BUILD_NUMBER']
    if (ciEnvVars.some((v) => process.env[v])) {
      return 'ci'
    }

    return 'local'
  })
```

### File Change Detection

#### Local Mode (Working Tree ∪ Branch Commits)

```bash
# Working tree
git diff --name-only                       # Unstaged
git diff --name-only --cached              # Staged
git ls-files --others --exclude-standard   # Untracked

# ...UNION this branch's own commits over the LOCAL base branch
git rev-parse --verify --quiet main        # prefer local main; fall back to origin/main
git merge-base HEAD main
git diff --name-only <merge-base>...HEAD
```

**Example**:

```
src/domain/models/app/version.ts (modified, unstaged)
src/application/use-cases/GetVersion.ts (modified, staged)
specs/app/version.spec.ts (new file, untracked)
src/domain/models/app/theme.ts (committed earlier on this branch)
```

##### Why the union

The working tree alone is not enough: once a change is committed the tree is clean, and the final
pre-merge run would select nothing. The branch's own commits are therefore always part of the
change set.

Two details are load-bearing:

- **Local ref before `origin/`.** A worktree is routinely rebased onto local
  `main` while `origin/main` lags by several merges. Diffing against the stale
  remote over-selects every file the local base already carries.
- **A failed git query degrades to `[]`, never to an error.** It may widen or
  narrow the selection; it must not turn a quality run red on its own.

On the base branch itself there is no branch delta: a clean tree gives an empty
selection and a **loud** skip (see below).

#### CI Mode (Branch Diff)

```bash
# Git commands used
git merge-base origin/main HEAD  # Find common ancestor
git diff --name-only <merge-base> HEAD  # All changes since branch diverged
```

**Example** (feature branch with 5 commits):

```
src/infrastructure/auth/better-auth/auth.ts
src/presentation/api/auth/sign-up.ts
specs/api/auth/sign-up/email/post.spec.ts
docs/architecture/patterns/auth-flow.md
```

### Mapping Rules and Change Classes

> Rewritten 2026-10-05. The example table that stood here named a `SPEC_MAPPINGS`
> constant, a `getSpecs` callback and spec trees (`specs/app/`, `specs/api/auth/`)
> that do not exist; it described a design, not the code.

Two modules, one answer:

| Module                                       | Answers                                                                                                                                                                                                     |
| -------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `scripts/lib/effect/spec-mapping-service.ts` | Which specs the rule table names for a change set, RANKED (pinned, affinity, round-robin across tiers). `selectSpecsFromCorpus` is the pure core; the Live layer lists the corpus once and delegates to it. |
| `scripts/lib/e2e-selection.ts`               | Whether that is ENOUGH. Every changed file gets exactly one class.                                                                                                                                          |

| Class      | Meaning                                                                                                                                                                                                | Forces the full suite in CI? |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------- |
| `spec`     | an edited `specs/**/*.spec.ts` — pinned                                                                                                                                                                | no                           |
| `mapped`   | runtime source a rule selects ≥ 1 spec for                                                                                                                                                             | no                           |
| `core`     | under a `CORE_PATHS` entry: cross-cutting (`infrastructure/database`, `server`, `layers`, `auth`, the `start` command, `domain/kernel`, …)                                                             | **yes**                      |
| `unmapped` | runtime source no rule selects anything for                                                                                                                                                            | **yes**                      |
| `harness`  | the E2E machinery: `bun.lock`, `package.json`, `playwright.config.ts`, `specs/fixtures/**`, `specs/global-setup.ts`, `scripts/build/**`, `.github/workflows/ci.yml`, `drizzle/**`, … (`HARNESS_PATHS`) | **yes**                      |
| `ignored`  | docs, prose under `src/**/*.md`, unit tests, generated payloads, tooling outside `HARNESS_PATHS`                                                                                                       | no                           |

**Locally** (`bun run quality`) a full-suite change runs the mapped specs first,
then one spec per top-level domain as a smoke pass (`breadthSample`), under the
`MAX_E2E_SPECS` cap, and WARNS: it names the files, says CI runs everything,
and prints the `bun test:e2e:domain <dir>` commands covering what was mapped.
Loud failure was rejected: a core change has no local fix but `--skip-e2e`, and
a gate whose only exit is a skip flag trains everyone to pass it.

**Never a silent zero.** Before 2026-10-05 a file no rule named contributed
nothing: replayed over the 200 commits before that date (all parents), 12
changed runtime source and selected ZERO specs — Smart E2E green over nothing —
and 27 more left at least one runtime file uncovered. The same replay against
today's table: 0 and 0.

**`Spec Mapping Coverage`** (`scripts/drift/check-spec-mapping-coverage.ts`,
`--skip-spec-mapping-coverage`, inside the Global Drift Check) keeps it that way:
every shipped `src/` file is classified by the SAME `classifyFile`, and an
`unmapped` one fails — no ignore list, no baseline. A new `src/` directory
therefore fails until it gets a rule (named after the spec tier that exercises
it) or a `CORE_PATHS` entry with its reason. A `CORE_PATHS`/`HARNESS_PATHS`
entry matching no file fails too.

**Measuring a change to the table**: replay history through it.

```bash
bun run scripts/harness/replay-e2e-selection.ts --commits 200          # one unit per first-parent commit
bun run scripts/harness/replay-e2e-selection.ts --pushes 48 --verbose  # one unit per push (origin/main reflog)
bun run scripts/harness/replay-e2e-selection.ts --range <base>..<head>
```

It applies TODAY's table and corpus to past changes; that is the question, and
its limit.

### Spec Filtering (@regression Only)

After mapping, the system filters to `@regression` specs only for faster feedback.

**Why @regression and not @spec?**

- `@spec` tests are exhaustive (100+ assertions per feature)
- `@regression` tests are optimized (5-10 critical paths)
- Smart detection runs frequently (every `bun run quality`)
- Full `@spec` suite runs on CI merge to main

**Filter Logic**: the regression-only intent is enforced by Playwright itself,
at the invocation site:

```bash
bunx playwright test --grep @regression <selected specs>
```

> **Do not introduce a path-shaped proxy for a tag-shaped question.** A path-substring filter on
> top of the mapping layer's output discards specs that layer correctly selected
> (`specs/design-system/**`, `specs/theming/**`), and a run that then selects nothing still ends
> green. The code carries the same warning.

**Consequence to keep in view**: because the invocation greps `@regression`, a
newly authored `@spec` test is never executed by this gate, even when its own
file is in the selection. A green `bun run quality` is not evidence that a new
`@spec` passes — run it directly.

## Implementation Flow

```
┌─────────────────────────────────────────────────────────────┐
│ 1. User runs: bun run quality                               │
└────────────────┬────────────────────────────────────────────┘
                 │
                 ▼
┌─────────────────────────────────────────────────────────────┐
│ 2. Detect mode: local or ci                                 │
│    - GitHub Actions → ci                                     │
│    - CI env vars → ci                                        │
│    - Otherwise → local                                       │
└────────────────┬────────────────────────────────────────────┘
                 │
                 ▼
┌─────────────────────────────────────────────────────────────┐
│ 3. Get changed files                                         │
│    Local: git diff HEAD + untracked                         │
│    CI: git diff <merge-base> HEAD                           │
└────────────────┬────────────────────────────────────────────┘
                 │
                 ▼
┌─────────────────────────────────────────────────────────────┐
│ 4. Map files to specs (using SPEC_MAPPINGS)                 │
│    - Direct spec changes → [spec]                           │
│    - version.ts → [version.spec.ts]                         │
│    - auth/** → [all auth specs]                             │
└────────────────┬────────────────────────────────────────────┘
                 │
                 ▼
┌─────────────────────────────────────────────────────────────┐
│ 5. Filter to @regression specs only                         │
│    - Include: /app/, /api/, /static/                        │
│    - Exclude: /migration/ (not tagged)                      │
└────────────────┬────────────────────────────────────────────┘
                 │
                 ▼
┌─────────────────────────────────────────────────────────────┐
│ 6. Decision: run E2E or skip                                │
│    - If specs.length > 0 → Run E2E                          │
│    - If specs.length === 0 → Skip E2E                       │
└────────────────┬────────────────────────────────────────────┘
                 │
                 ▼ (if specs > 0)
┌─────────────────────────────────────────────────────────────┐
│ 7. Run E2E tests with Playwright                            │
│    bunx playwright test --grep @regression [spec1] [spec2]  │
└─────────────────────────────────────────────────────────────┘
```

## Usage Examples

### Example 1: Domain Model Change

**Changed Files**:

```
src/domain/models/app/version.ts (modified)
```

**Detection Output**:

```
→ Analyzing changed files... (1 file, mode: local)
→ E2E will run: 1 spec (@regression only)
   - specs/app/version.spec.ts
→ E2E Regression Tests... ✓ (1 spec, 30s)
```

**Command Executed**:

```bash
bunx playwright test --grep @regression specs/app/version.spec.ts
```

### Example 2: Auth Infrastructure Change

**Changed Files**:

```
src/infrastructure/auth/better-auth/auth.ts (modified)
src/infrastructure/auth/better-auth/schema.ts (modified)
```

**Detection Output**:

```
→ Analyzing changed files... (2 files, mode: local)
→ E2E will run: 15 specs (@regression only)
   - specs/api/auth/sign-up/email/post.spec.ts
   - specs/api/auth/sign-in/email/post.spec.ts
   - specs/api/auth/sign-out/post.spec.ts
   - specs/api/auth/forgot-password/post.spec.ts
   - specs/api/auth/reset-password/post.spec.ts
   ... and 10 more
→ E2E Regression Tests... ✓ (15 specs, 5 min)
```

**Command Executed**:

```bash
bunx playwright test --grep @regression \
  specs/api/auth/sign-up/email/post.spec.ts \
  specs/api/auth/sign-in/email/post.spec.ts \
  # ... (15 specs total)
```

### Example 3: Documentation Change

**Changed Files**:

```
docs/architecture/patterns/auth-flow.md (modified)
README.md (modified)
```

**Detection Output**:

```
→ Analyzing changed files... (2 files, mode: local)
⏭ Skipping E2E: no modified specs or related source files
─────────────────────────────────────────────
✅ All quality checks passed! (18896ms)
```

**No E2E tests run** (documentation-only change).

### Example 4: Direct Spec Change

**Changed Files**:

```
specs/app/version.spec.ts (modified)
```

**Detection Output**:

```
→ Analyzing changed files... (1 file, mode: local)
→ E2E will run: 1 spec (@regression only)
   - specs/app/version.spec.ts
→ E2E Regression Tests... ✓ (1 spec, 25s)
```

**Why It Runs**: Direct spec file changes always trigger the spec itself.

### Example 5: Multiple Unrelated Changes

**Changed Files**:

```
src/domain/models/app/version.ts (modified)
src/domain/models/app/theme.ts (modified)
src/infrastructure/css/compiler.ts (modified)
```

**Detection Output**:

```
→ Analyzing changed files... (3 files, mode: local)
→ E2E will run: 2 specs (@regression only)
   - specs/app/version.spec.ts
   - specs/app/theme.spec.ts
→ E2E Regression Tests... ✓ (2 specs, 1 min)
```

**Note**: CSS compiler changes don't map to specs (infrastructure detail, no E2E coverage).

## CI vs Local Behavior

### Local Development

```bash
# Developer makes changes
git add src/domain/models/app/version.ts
# Don't commit yet

# Run quality check
bun run quality

# Smart detection sees:
# - Mode: local
# - Changed files: src/domain/models/app/version.ts (staged)
# - Mapped specs: specs/app/version.spec.ts
# - E2E runs: 1 spec (@regression)
```

**Fast feedback loop** (seconds to minutes).

### CI Pull Request

```bash
# GitHub Actions workflow
- name: Run quality checks
  run: bun run quality

# Smart detection sees:
# - Mode: ci (GITHUB_ACTIONS=true)
# - Changed files: git diff $(git merge-base origin/main HEAD) HEAD
# - All changes since branch diverged from main
# - Mapped specs: All specs related to changed files
# - E2E runs: N specs (@regression)
```

**Validates only affected functionality** (minutes instead of hours).

### CI Merge to Main

```yaml
# ci.yml (pull requests, pushes to main), one of ten shards
- name: Run the E2E tests
  # Playwright CLI called directly, NOT through scripts/dev/e2e-run.ts, so the
  # local full-suite guard does not apply here.
  run: bun --bun ./node_modules/.bin/playwright test --grep "@regression|@packaging"
# NO smart detection
# Runs ALL @regression specs (not filtered by changes)
# Final validation before deployment
```

**Full regression suite** (ensures nothing broke across entire app).

## When E2E Tests Skip

The system skips E2E tests in these scenarios:

| Scenario                       | Reason                                             | Example                         |
| ------------------------------ | -------------------------------------------------- | ------------------------------- |
| **Documentation-only changes** | No source code modified                            | `docs/*.md`, `README.md`        |
| **Unit test changes**          | Not related to E2E specs                           | `*.test.ts` files               |
| **Script changes**             | Utility scripts, not app code                      | `scripts/**/*.ts`               |
| **No changed files**           | Clean tree AND no branch commits over local `main` | fresh branch, nothing done yet  |
| **No mapped specs**            | Changed files don't map to specs                   | CSS utilities, type definitions |

**Example Output (skip)**:

```
→ Analyzing changed files... (2 files, mode: local, working tree ∪ branch commits vs local main)
⚠️ E2E Regression Tests: 0 specs ran (no modified specs or related source files).
   NOT verified: every @regression spec, and every @spec test in the suite
   (this gate only ever selects @regression).
   If this change moved runtime behaviour, run bun test:e2e:domain <dir> for each
   domain it touches — the full sweep is release-only (.claude/rules/e2e-scope.md).
```

A skip is printed at **warning** volume and names what went unverified. A
silent `⏭` inside an otherwise-green summary reads as "E2E passed"; it did
not run. The summary row is likewise labelled
`E2E Regression Tests (0 specs ran — see warning above)` rather than a bare
green tick.

Note the second clause of that warning, which holds on **every** run, skip or
not: this gate invokes Playwright with `--grep @regression`, so a newly
authored `@spec` test is invisible to it even when its own file is selected.
A green `bun run quality` is not evidence that a new `@spec` passes.

## Performance Impact

### Before Smart Detection

**Typical quality check** (with all E2E tests):

```
ESLint: 3s
TypeScript: 5s
Unit Tests: 15s
E2E Tests (ALL): 90 min 
────────────────────────────────
Total: ❌ Timeout
```

### After Smart Detection

**Typical quality check** (with smart E2E):

```
ESLint: 3s
TypeScript: 5s
Unit Tests: 15s
E2E Tests (2 affected specs): 2 min
────────────────────────────────
Total: ✓ 2 min 23s
```

**Improvement**: 97% faster (2 min vs 90 min).

## Override Options

### Skip E2E Entirely

```bash
bun run quality --skip-e2e
```

**Use Case**: Rapid iteration on non-functional changes (documentation, comments).

### Run One Domain (@regression)

```bash
bun test:e2e:domain tables/views          # = specs/tables/views --grep=@regression
bun test:e2e:domain theming -- --list     # show what would run, run nothing
```

**Use Case**: the end of a plan or dev process, when runtime behaviour changed — once per
touched domain. A directory with more than 60 `@regression` files is refused and its
subdirectories are listed with their counts.

**Never the whole suite.** `bun test:e2e:regression` and every other path-less run exit 2
from `scripts/dev/e2e-run.ts` unless `SOVRIUM_FULL_REGRESSION=1` is set, which is
`release-manager`'s alone, once per cut. CI runs the full suite on every push. Rule:
`.claude/rules/e2e-scope.md`.

### Run Specific Spec

```bash
bun test:e2e -- specs/cli/help-command.spec.ts --grep <ID>
```

**Use Case**: Debug a specific failing spec. Go through the wrapper rather than calling
Playwright directly; the wrapper also keeps the host awake and runs Playwright on Bun.

### Clean Run (No Cache)

```bash
bun run quality --no-cache
```

**Use Case**: After config changes (ESLint, TypeScript) where stale caches may produce incorrect results. Disables the ESLint, Declaration Emit and Knip caches. (The Format gate, `bun fmt`, keeps no cache.)

### All Quality Flags Reference

| Flag              | Effect                                            |
| ----------------- | ------------------------------------------------- |
| `--skip-e2e`      | Skip E2E tests entirely                           |
| `--skip-coverage` | Skip domain coverage check                        |
| `--skip-format`   | Skip the Format check (`bun fmt`)                 |
| `--skip-knip`     | Skip unused code detection                        |
| `--no-cache`      | Disable ESLint, Declaration Emit and Knip caching |

> `--include-effect` was removed with `@effect/language-service` in the Effect 4
> migration ([ADR-026](../decisions/026-effect-4-migration.md)). It was off by
> default and never ran in CI, so it was guarding nothing.

## Configuration

### Adding New Mappings

**File**: `scripts/lib/effect/spec-mapping-service.ts`

```typescript
const SPEC_MAPPINGS: readonly SpecMapping[] = [
  // ... existing mappings

  // Add new mapping for custom feature
  {
    sourcePattern: /^src\/domain\/models\/app\/custom-feature\.ts$/,
    getSpecs: () => ['specs/app/custom-feature.spec.ts'],
  },

  // Map infrastructure change to multiple specs
  {
    sourcePattern: /^src\/infrastructure\/email\/.*$/,
    getSpecs: async (fs) => {
      return await fs.glob('specs/api/auth/**/*.spec.ts')
    },
  },
]
```

**Pattern Types**:

- **Exact file match**: `/^src\/exact\/path\.ts$/`
- **Directory match**: `/^src\/directory\/.*$/`
- **File extension match**: `/.*\.test\.ts$/`

### Debugging Detection

Add `--verbose` flag (not implemented yet) or check logs:

```bash
bun run quality 2>&1 | grep "E2E"

# Output:
# → Analyzing changed files... (3 files, mode: local)
# → E2E will run: 2 specs (@regression only)
#    - specs/app/version.spec.ts
#    - specs/app/theme.spec.ts
```

## Related Documentation

- `@docs/architecture/testing-strategy.md` - Complete testing strategy
- `CLAUDE.md` - Smart E2E detection usage in quality command

## Summary

Smart E2E detection provides:

1. **Fast Feedback** - Minutes instead of hours for quality checks
2. **Relevant Tests** - Only runs specs related to changed files
3. **CI Efficiency** - Reduces CI resource usage
4. **Developer Experience** - Quick iteration without waiting for full E2E suite

The system automatically detects the environment (local vs CI), identifies changed files, maps them to related specs, and runs only the necessary @regression tests for fast, reliable feedback.
