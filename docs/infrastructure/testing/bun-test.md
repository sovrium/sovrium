# Bun Test Runner (Unit Tests)

## Overview

**Purpose**: Built-in fast test runner for unit testing isolated functions, classes, and utilities. Bun Test runs unit tests, while Playwright handles end-to-end (E2E) tests.

## Test File Patterns (Unit Tests)

Bun Test supports multiple test file patterns:

- `*.test.ts`, `*.test.tsx` (RECOMMENDED for unit tests)
- `*.spec.ts`, `*.spec.tsx`
- `*_test.ts`, `*_test.tsx`
- Files in `__tests__` directories

## IMPORTANT: Test File Location

- **Unit Tests (Bun)**: Place `*.test.ts` or `*.test.tsx` files alongside source code (e.g., `src/domain/kernel/format/byte-format.test.ts`)
- **E2E Tests (Playwright)**: Place `*.spec.ts` files in `specs/` directory (e.g., `specs/login.spec.ts`)
- **Script Tests (Bun)**: Place `*.test.ts` files alongside scripts (e.g., `scripts/release/analyze-commits.test.ts`)

## Test File Naming Convention

**File naming convention is CRITICAL for avoiding test runner conflicts**:

| Test Type        | Extension  | Location               | Example                                        |
| ---------------- | ---------- | ---------------------- | ---------------------------------------------- |
| **Unit Tests**   | `.test.ts` | Co-located with source | `src/domain/kernel/format/byte-format.test.ts` |
| **Script Tests** | `.test.ts` | Co-located with script | `scripts/release/analyze-commits.test.ts`      |
| **E2E Tests**    | `.spec.ts` | `specs/` directory     | `specs/login.spec.ts`                          |

**Why this convention is REQUIRED**:

- **Pattern Filtering**: Bun test command uses `.test.ts` as a **pattern filter** (NOT a file path)
- **Automatic Separation**: `.test.ts` matches ONLY unit tests, `.spec.ts` matches ONLY E2E tests
- **No Conflicts**: Playwright spec files (`.spec.ts`) are automatically excluded from Bun test runs
- **Tool Compatibility**: Bun recognizes both patterns, Playwright defaults to `.spec.ts`
- **Industry Standard**: Matches patterns used by Jest, Vitest, Playwright
- **Searchability**: Easy to find all unit tests (`**/*.test.ts`) or E2E tests (`specs/**/*.spec.ts`)

**DO NOT use `.spec.ts` for unit tests** - This will cause Bun to discover Playwright E2E test files and fail with "test.describe is not a function" errors.

## Test Commands

### ✅ Pattern Filter Approach (RECOMMENDED)

**CORRECT - Use pattern filters to match only unit test files:**

```bash
bun test:unit                        # Runs ONLY .test.ts and .test.tsx files (project-wide)
bun test:unit lane-gates             # Only the unit files whose path contains the pattern
CLAUDECODE=1 bun test:unit           # AI-optimized output (failures only)
bun test:unit:concurrent             # Run tests concurrently (faster)
```

**Why this works**: The command `bun test .test.ts .test.tsx` uses `.test.ts` and `.test.tsx` as **pattern filters** (NOT file paths or directory paths). Bun searches the entire project and ONLY runs files whose names contain these patterns.

**Pattern Matching Behavior**:

- `bun test .test.ts` → Matches `calculator.test.ts`, `utils.test.ts`, etc.
- Pattern filters exclude `.spec.ts` files → No Playwright conflicts ✅
- Searches entire project → Finds tests in src/, scripts/, and subdirectories automatically
- Automatic separation → Unit tests (`.test.ts`) vs E2E tests (`.spec.ts`)
- Clean results → 681 unit tests pass, 0 Playwright spec files loaded

**Alternative approaches (also safe):**

```bash
bun test src/domain/kernel/format/byte-format.test.ts   # ✅ Specific file path (safe)
bun test --concurrent .test.ts .test.tsx  # ✅ Pattern filters with concurrency (safe)
bun test scripts/                    # ✅ Specific directory (safe if no .spec.ts files)
```

**❌ AVOID - Using `bun test` without pattern filters:**

```bash
bun test                             # ❌ Discovers ALL test files including .spec.ts
                                     # ❌ Result: "test.describe is not a function" errors
```

### PostgreSQL-gated files skip, and a skip reads like a pass

Unit tests that need a real PostgreSQL (the `*.pg.test.ts` files, the migration and upgrade tests
under `src/infrastructure/database/`, and a few beside them) go through `postgresContainerGate`
(`src/infrastructure/database/drizzle/postgres-test-container.ts`). They run only when
`RUN_PG_MIGRATION_TESTS` is set **and** a Docker endpoint answers; otherwise they log `SKIPPED` on
stderr and the run stays green. `bun test:unit` does not set the variable; CI's PostgreSQL shard
does. After touching a migration or PostgreSQL-only code, run the affected files yourself:

```bash
RUN_PG_MIGRATION_TESTS=1 bun test src/infrastructure/database/drizzle/migrate-upgrade-path.test.ts
```

Then read the output: a `skip` count in the summary, or `SKIPPED` on stderr, means nothing was proved.

### Native Command vs Script Wrapper

`bun test` is a **native Bun command** that directly invokes Bun's built-in test runner. The `bun test:unit` script wrapper uses pattern filters to ensure ONLY unit test files are discovered.

**Pattern Filter Command (Recommended)**:

```bash
bun test --concurrent .test.ts .test.tsx   # Pattern filters (NOT directory paths)
```

**Additional commands:**

```bash
# Filtering by test name (with pattern filters)
bun test --grep "calculator" .test.ts .test.tsx

# Bail on first failure (built into test:unit via check-quality.ts)
bun test --bail --concurrent .test.ts .test.tsx

# Timeout (with pattern filters)
bun test --timeout 5000 .test.ts .test.tsx
```

## AI-Assisted Development Optimization

### Recommended Command for AI Workflows

**For Claude Code (AI-assisted development)**:

```bash
CLAUDECODE=1 bun test:unit
```

**For humans (manual testing)**:

```bash
bun test:unit
```

These commands run `scripts/dev/unit-run.ts`, which spawns `bun test --isolate --parallel=N --timings=.cache/bun-test-timings.json --update-timings .test.ts .test.tsx` (the argv is built in `scripts/lib/unit-test-command.ts`, shared with the quality `Unit Tests` step): pattern filters for the file set, dropped when you name a file or a pattern of your own (Bun runs a file that matches any filter, so both together would run every unit file); `--isolate` (a fresh global and module registry per file) for CI parity, since CI's unit shards each run `bun test --isolate` and a file that leans on module state another file left behind passes in one process order and fails in another; and `--parallel=N`, Bun's own multi-process runner, which hands files to N workers with work stealing and prints one merged report. `N` defaults to half the cores; `SOVRIUM_UNIT_WORKERS=N` or `bun test:unit --workers N` overrides it, and `1` is the old single-process run. The gitignored timings file only makes each worker start its slowest file first. Measured 2026-10-20 on 14 cores: 548 s serial at load 28, 58 s on 7 workers at load 30, every file green.

CI does NOT use this wrapper: `.github/workflows/ci.yml` runs three path-hash shards from `scripts/dev/unit-shards.ts` (PostgreSQL lane pinned to shard 1) as plain `bun test --isolate <files>`.

**Why use pattern filters instead of directory paths?**

1. **Automatic separation** - `.test.ts` pattern matches ONLY unit tests, excludes `.spec.ts` (Playwright E2E)
2. **No Playwright conflicts** - Pattern filters prevent Bun from discovering Playwright spec files
3. **Consistent behavior** - Same command works everywhere (development, CI/CD)
4. **Future-proof** - Easy to update flags globally without changing every command
5. **Simpler command** - No need to list all directories (`src/`, `scripts/`, etc.)

### `--concurrent` Flag

**Purpose**: Run all tests concurrently within their respective files for maximum speed.

**Behavior**:

- Tests within each file execute in parallel
- Dramatically reduces total test execution time
- Safe for independent unit tests (no shared state)
- Maintains test isolation within files

**Example**:

```bash
# Sequential (default)
bun test:unit                            # parallel isolated workers (see above)
bun test --isolate .test.ts .test.tsx    # the single-process form (= SOVRIUM_UNIT_WORKERS=1)

# Concurrent
bun test:unit:concurrent                 # ~1.5 seconds for 50 tests
bun test --concurrent .test.ts .test.tsx # equivalent manual command
```

**When to Use**:

- ✅ Unit tests with no shared state
- ✅ Pure function tests
- ✅ Script tests in `scripts/` directory
- ❌ Tests that share mutable global state
- ❌ Tests that modify the same files/database

### `CLAUDECODE=1` Environment Variable

**Purpose**: Reduce test output verbosity for AI context efficiency while maintaining visibility into failures.

**Behavior**:

- ✅ **Test failures are displayed in detail** (full error messages, stack traces, diffs)
- ✅ **Summary statistics remain intact** (total tests, passed, failed, duration)
- ❌ **Passing test indicators are hidden** (no green checkmarks for each passing test)
- ❌ **Skipped test indicators are hidden** (no yellow indicators for skipped tests)
- ❌ **Todo test indicators are hidden** (no cyan indicators for todo tests)

**Why This Matters for AI Development**:

1. **Context Efficiency**: AI assistants have limited context windows. Hiding passing test noise preserves context for actual failures.
2. **Signal-to-Noise Ratio**: Only failures matter during development. Passing tests provide no actionable information.
3. **Faster Analysis**: Claude Code can immediately focus on failures without parsing hundreds of passing test lines.
4. **Token Conservation**: Reduced output means more tokens available for code analysis and fixes.

**Output Comparison**:

```bash
# WITHOUT CLAUDECODE=1 (verbose)
✓ calculator.add should add two numbers
✓ calculator.add should handle negative numbers
✓ calculator.add should handle zero
✓ calculator.subtract should subtract numbers
✗ calculator.divide should throw on division by zero
  Expected error to be thrown

  at divide (calculator.ts:15:10)
  at Object.<anonymous> (calculator.test.ts:28:12)

✓ calculator.divide should divide numbers
✓ calculator.multiply should multiply numbers
~ calculator.power is not implemented yet (skipped)
⏭ calculator.sqrt (todo)

Tests: 6 passed, 1 failed, 1 skipped, 1 todo, 9 total
Time: 145ms
```

```bash
# WITH CLAUDECODE=1 (focused)
✗ calculator.divide should throw on division by zero
  Expected error to be thrown

  at divide (calculator.ts:15:10)
  at Object.<anonymous> (calculator.test.ts:28:12)

Tests: 6 passed, 1 failed, 1 skipped, 1 todo, 9 total
Time: 145ms
```

**Notice**: Only the failure is shown, but the summary still reports all test counts. This gives Claude Code exactly what it needs: the failure to fix and confirmation that other tests passed.

### Combined Usage

**For Claude Code (AI-assisted development)**:

```bash
# Run all unit tests with AI optimization
CLAUDECODE=1 bun test:unit

# Run specific file with optimization
CLAUDECODE=1 bun test --concurrent ./src/calculator.test.ts

# Watch mode with optimization (continuous TDD)
CLAUDECODE=1 bun test --watch .test.ts .test.tsx
```

**For humans (manual testing)**:

```bash
# Run all unit tests
bun test:unit

# Run specific file
bun test ./src/calculator.test.ts

# Watch mode (no dedicated script - use raw bun test command)
bun test --watch .test.ts .test.tsx
```

### Package.json Scripts

The project uses **pattern filters** to ensure ONLY unit test files are discovered:

```json
{
  "scripts": {
    "test:unit": "bun run scripts/dev/unit-run.ts",
    "test:unit:concurrent": "bun test --concurrent .test.ts .test.tsx"
  }
}
```

> **Note**: There is no `test:unit:watch` or `test:unit:coverage` script. Use raw `bun test` commands for watch mode and coverage.

**Why pattern filters instead of directory paths or glob patterns?**

- **Pattern matching** - `.test.ts` and `.test.tsx` are treated as **pattern filters**, NOT file paths
- **Automatic separation** - Matches ONLY files containing `.test.ts` or `.test.tsx` in their names
- **Excludes .spec.ts** - Playwright spec files automatically excluded (no conflicts) ✅
- **Simpler syntax** - No need to list all directories or use glob patterns
- **Project-wide search** - Finds tests in src/, scripts/, and all subdirectories
- **Future-proof** - Works even if new directories are added

**For AI-assisted development**, Claude Code will use:

```bash
CLAUDECODE=1 bun test:unit  # Optimized output for AI context efficiency
```

**For human development**, you'll use:

```bash
bun test:unit  # Full verbose output for human review
```

### When NOT to Use CLAUDECODE=1

Avoid `CLAUDECODE=1` when:

- **Debugging passing tests**: You need to see all test output to verify test behavior
- **CI/CD pipelines**: Full output provides better visibility in logs (though it's still safe to use)
- **Test development**: Writing new tests and want to see all output
- **Human-only review**: Developers may prefer seeing all passing tests

For these scenarios, use standard commands:

```bash
# Standard output (all tests visible)
bun test:unit

# Specific directory without script
bun test --concurrent src/

# Pattern filters with full verbosity
bun test --concurrent --verbose .test.ts .test.tsx
```

## Test Structure

```typescript
import { test, expect, describe, beforeEach, afterEach } from 'bun:test'

describe('Feature', () => {
  beforeEach(() => {
    // Setup before each test
  })

  test('should do something', () => {
    expect(2 + 2).toBe(4)
    expect(value).toEqual(expectedObject)
    expect(fn).toThrow()
  })

  test.skip('skipped test', () => {})
  test.only('focused test', () => {})
  test.todo('future test')
})
```

### Cleaning up: `afterAll`, never an exit handler

Under `bun test`, `process.on('exit')` and `process.on('beforeExit')` never fire, whatever the
mode (plain, `--isolate`, `--parallel`): a cleanup registered there silently leaves its files
behind. Use `afterAll`. For something the whole run creates, register the `afterAll` in the
preload, as `scripts/test/unit-test-preload.ts` does for the throwaway `SOVRIUM_DATA_DIR`. A run
killed by a signal skips it, so write under the system temp directory, never inside the
repository.

To find the test that leaves a file inside the repository, watch the tree while the suite runs
(`fs.watch(root, { recursive: true }, …)`) and note the time of the write. Searching the sources for
the path often misses it, because the path is assembled at run time.

### A test that opens its own database resets the client memo

`getDb()` (`src/infrastructure/database/drizzle/db-bun.ts`) builds one client and keeps it in module
state: for the whole process under a plain `bun test <files>`, for the file under `--isolate`. A
test that points `DATABASE_URL` at its own file calls `resetDbCache()` in `beforeAll`, **after**
setting the variable, and again in `afterAll` once it is restored. Without the first call it reads
whichever database an earlier import opened; without the second, the next file in the same process
reads this one's.

## Assertions

Built-in Jest-compatible matchers:

```typescript
// Equality
expect(value).toBe(42)
expect(value).toEqual({ key: 'value' })
expect(value).not.toBe(null)

// Truthiness
expect(value).toBeTruthy()
expect(value).toBeFalsy()
expect(value).toBeNull()
expect(value).toBeUndefined()
expect(value).toBeDefined()

// Numbers
expect(value).toBeGreaterThan(10)
expect(value).toBeLessThan(100)
expect(value).toBeCloseTo(3.14, 2)

// Strings
expect(text).toMatch(/pattern/)
expect(text).toContain('substring')

// Arrays and iterables
expect(array).toContain(item)
expect(array).toHaveLength(5)

// Objects
expect(object).toHaveProperty('key')
expect(object).toMatchObject({ key: 'value' })

// Functions
expect(fn).toThrow()
expect(fn).toThrow(Error)
expect(fn).toThrow('error message')

// Snapshots
expect(value).toMatchSnapshot()
```

## Mocking

### Function Mocks and Spies (Safe)

```typescript
import { mock, spyOn } from 'bun:test'

// Mock functions
const mockFn = mock((x: number) => x * 2)
mockFn(5)
expect(mockFn).toHaveBeenCalled()
expect(mockFn).toHaveBeenCalledWith(5)

// Spy on object methods
const spy = spyOn(object, 'method')
spy.mockReturnValue(42)
spy.mockResolvedValue('async value')
spy.mockRejectedValue(new Error('error'))
```

### ⚠️ CRITICAL: mock.module() Process-Global Contamination

**DO NOT USE `mock.module()` IN TESTS** - It causes process-global module cache contamination.

> **📖 See Also**: For the architectural decision and recommended dependency injection patterns, see [Test Mocking Strategy](../../architecture/testing-strategy/16-test-mocking-dependency-injection-over-mock-module.md).

#### The Problem

Bun's `mock.module()` (from `bun:test`) is **process-global**, NOT file-scoped. When `file-A.test.ts` calls `mock.module('@/some/module', ...)`, ALL subsequent test files that import `@/some/module` get the mocked version, even after `mock.restore()`.

**Why This Happens**:

1. `mock.module()` replaces module entries in Bun's internal module resolution cache
2. `mock.restore()` clears mock factory registrations but does NOT evict already-cached module evaluations
3. All test files share the same Bun process (even with sequential execution)
4. The mock persists in the module cache for the lifetime of the test process

#### Linux vs macOS Gotcha

This contamination manifests differently on macOS (local) vs Linux (CI):

- **macOS (HFS+/APFS)**: Files iterated alphabetically → Contamination happens in predictable order
- **Linux (ext4)**: Files iterated by inode order → Contamination appears random/non-deterministic
- **Result**: Tests pass locally on macOS but fail randomly on GitHub Actions (Linux)

**Real-World Impact**: 24 test failures on Linux CI (all tests passed locally on macOS) caused by 2 "polluter" test files using `mock.module()`.

#### Failed Mitigation Strategies

These approaches **DO NOT** fix the contamination:

❌ **mock.restore() in afterEach()** - Clears factory registrations but NOT cached module evaluations
❌ **Sequential test execution** - Tests still share the same process and module cache
❌ **Isolated describe blocks** - Module cache is process-global, not scope-scoped
❌ **Dynamic imports** - Module cache contamination persists regardless of import style

#### Safe Solution: Dependency Injection Pattern

**Instead of** `mock.module()`, use dependency injection parameters:

```typescript
// ❌ DANGEROUS: mock.module() contaminates process-global module cache
import { mock } from 'bun:test'
import { deleteHelpers } from './delete-helpers'

test('deletes user', async () => {
  mock.module('./delete-helpers', () => ({
    buildConditions: mock(() => ({ id: 1 })),
  }))

  // This mock persists in ALL subsequent test files!
})

// ✅ SAFE: Dependency injection for test control
function deleteUser(
  userId: number,
  { buildConditionsFn = buildConditions }: { buildConditionsFn?: typeof buildConditions } = {}
) {
  const conditions = buildConditionsFn(userId)
  // Use conditions...
}

test('deletes user', async () => {
  const mockBuildConditions = mock(() => ({ id: 1 }))

  await deleteUser(1, { buildConditionsFn: mockBuildConditions })

  expect(mockBuildConditions).toHaveBeenCalledWith(1)
})
```

**Benefits**:

- ✅ No module cache contamination
- ✅ Tests remain isolated
- ✅ Works identically on macOS and Linux
- ✅ Explicit dependencies make code more testable
- ✅ Allows testing with real implementations OR mocks

#### The ONE Exception: Database Barrel Mock, Through `mockDatabaseBarrel`

The only sanctioned `mock.module()` target is the `@/infrastructure/database` barrel, and only
through the helper `mockDatabaseBarrel(overrides)`
(`src/infrastructure/database/drizzle/mock-database-barrel.ts`). A literal
`mock.module('@/infrastructure/database', …)` anywhere else fails
`sovrium/no-mock-module-for-app-modules` (`barrelMockOutsideHelper`).

```typescript
import { mock } from 'bun:test'
import { mockDatabaseBarrel } from '@/infrastructure/database/drizzle/mock-database-barrel'

mockDatabaseBarrel({ db: { insert: mock(async () => [mockRecord]) } })

const { createRecord } = await import('./module-under-test')
```

**Why a helper, and not a hand-rolled mock**: Bun patches a mocked module's exports IN PLACE and
writes re-exported bindings through to their source module, and `mock.restore()` undoes none of
it. Two hand-rolled idioms leaked process-wide for that reason:

- a stand-in `DatabaseError` without `_tag` reached the leaf `@/domain/errors/database-error`, so
  every later `catchTag('DatabaseError')` stopped matching;
- a restore taken from the mocked `import * as` namespace re-installed the fake `db` for every
  later file (22 `crud.test.ts` failures, depending on file order).

The helper snapshots the genuine surface from the DEEP modules (`drizzle/db`, `drizzle/layer`,
`drizzle/schema`, `errors`) at load, installs `{ ...real, ...overrides }` — so a genuine class is
replaced only when an override names it — and restores the snapshot in `afterAll`. Call it at
the top level, before dynamically importing the module under test.

#### Real-World Contamination Example

**Polluter File**: `crud.test.ts`

```typescript
// This contaminated delete-helpers.test.ts (23 failures)
beforeEach(() => {
  mock.module('./delete-helpers', () => ({
    buildDeleteConditions: mock(() => ({ id: 1 })),
  }))
})
```

**Victim File**: `delete-helpers.test.ts`

```typescript
// These tests failed because buildDeleteConditions always returned { id: 1 }
test('buildDeleteConditions with multiple filters', () => {
  const result = buildDeleteConditions({ id: 1, status: 'active' })
  expect(result).toEqual({ id: 1, status: 'active' }) // ❌ Failed: got { id: 1 }
})
```

**Fix**: no `mock.module()` in `crud.test.ts`; a call-counter mock `tx` with the real helper functions.

The symptom to recognise: every test passes on one machine, others fail on another, in files that are
not the ones holding the mock, because the file order differs (inode-based on Linux, alphabetical on
macOS). `mock.restore()` does not help.

#### Action Items for Developers

**DO**:

- ✅ Use dependency injection parameters for test control
- ✅ Test with real helper functions when possible
- ✅ Use `mock()` for function call tracking (NOT `mock.module()`)
- ✅ Only mock the database barrel (`@/infrastructure/database`), and only via `mockDatabaseBarrel`

**DON'T**:

- ❌ Use `mock.module()` for application modules
- ❌ Rely on `mock.restore()` to fix contamination (it doesn't)
- ❌ Assume tests passing locally means they'll pass in CI
- ❌ Mock helper functions or utilities with `mock.module()`

#### Testing Contamination

If you suspect contamination:

1. Run tests locally: `bun test:unit`
2. Check CI logs for Linux-specific failures
3. Search for `mock.module()` calls in test files: `grep -r "mock.module" src/`
4. Replace with dependency injection pattern
5. Re-run tests on Linux CI to confirm fix

#### References

- Bun issue: https://github.com/oven-sh/bun/issues (process-global mock.module behavior)
- Only the database barrel is mocked, through `mockDatabaseBarrel`

## `--parallel`, `--isolate`, and order-dependent test files

`bun test --parallel[=N]` distributes test **files** across worker
processes (distinct from `--concurrent`, which parallelises tests _within_ a file).
`bun test:unit` runs with it.

### `--isolate` as an order-dependence detector

**`--parallel` implies `--isolate`**: a fresh global object and module registry per file. A file that
only passes because an earlier one loaded and linked a module first fails loudly under it, at module
load: it runs zero tests and reports a single unnamed failure. The usual cause is a mock of the
database barrel that returns fewer exports than its importers name
(`SyntaxError: Export named '…' not found in module`); `mockDatabaseBarrel` returns them all.

```bash
# Standing probe for order-dependent test files:
bun test --isolate .test.ts .test.tsx
```

Run it after adding a `mock.module()` call, or when a test passes in the suite but fails alone.
`bun test:unit` and CI's shards both isolate, so the file would fail there too; the reverse, a file
green under `--isolate` and red in a plain `bun test <files>`, is state leaking between files.

### What `--parallel` asks of the suite

- **`--parallel` implies `--isolate`**, so the preload and every module run once per **file**, not
  once per worker. Anything the preload creates must be removed by the preload's own `afterAll`.
- **`--parallel --no-isolate` is not a middle ground**: measured on this suite it gave no speedup,
  because the gain comes from the isolated per-file execution.
- **Compare the executed count, not only the exit code**, when changing the runner's flags. A file
  that fails to load runs zero tests and reports one unnamed failure.

## Test Execution Approach

- **`bun test:unit`**: Script that runs unit tests using pattern filters (`.test.ts` and `.test.tsx`)
- **`bun test:e2e -- <path>`**: Playwright E2E tests under `specs/`, scoped to a path (a path-less run exits 2; see `.claude/rules/e2e-scope.md`)
- **`bun test:e2e:domain <dir>`**: one domain's `@regression` specs, the end-of-change run
- **`bun test:all`**: unit tests then the full `@regression` tier: release-only (`SOVRIUM_FULL_REGRESSION=1`)

## Unit vs E2E Test Execution

```bash
# Unit tests only (fast, run frequently) - ALWAYS USE SCRIPT
bun test:unit                        # ✅ CORRECT (pattern filters: .test.ts .test.tsx)
bun test                             # ❌ WRONG (discovers ALL test files including .spec.ts)

# E2E tests (slow): scoped to the change, never the whole suite (.claude/rules/e2e-scope.md)
bun test:e2e -- <spec file> --grep <ID>   # while iterating
bun test:e2e:domain <dir>                 # end of a change, per touched domain
# SOVRIUM_FULL_REGRESSION=1 bun test:e2e:regression   # release-manager only, once per cut

# Both tests sequentially (recommended before commits)
bun test:all                         # Unit tests THEN E2E regression tests
```

### Why Pattern Filters Are the Correct Approach

**The Problem with `bun test` (no filters)**: Discovers ALL test files in the project, including:

- ✅ `**/*.test.ts` (Bun unit tests) ✅
- ✅ `**/*.test.tsx` (Bun unit tests) ✅
- ❌ `**/*.spec.ts` (Playwright E2E tests - INCOMPATIBLE with Bun test runner) ❌

**Error when mixing test runners**:

```
Playwright Test did not expect test.describe() to be called here
```

This happens because Bun Test tries to run Playwright spec files, which use incompatible APIs.

**The Solution - Pattern Filters**: Use `.test.ts` and `.test.tsx` as pattern filters (NOT directory paths).

**How Pattern Filters Work**:

- Command: `bun test --isolate .test.ts .test.tsx` (`--isolate` is for CI parity — see above; the pattern filters do the selection)
- Bun treats these as **pattern filters** (NOT file paths or directories)
- Searches entire project tree (all directories)
- ONLY runs files whose names contain `.test.ts` or `.test.tsx`
- Automatically excludes `.spec.ts` files (Playwright E2E tests)

**Result**:

- ✅ 681 unit tests pass
- ✅ 0 Playwright spec files loaded
- ✅ No "test.describe is not a function" errors
- ✅ Clean separation between unit and E2E tests

## When to Use Unit Tests (Bun Test)

- Testing individual functions, classes, utilities
- Validating business logic and algorithms
- Testing edge cases and error handling
- Verifying data transformations
- Testing pure functions (no side effects)
- Fast iteration during development
- TDD (Test-Driven Development) workflow

## Unit Tests vs E2E Tests

| Aspect              | Bun Test (Unit)                                | Playwright (E2E)                                      |
| ------------------- | ---------------------------------------------- | ----------------------------------------------------- |
| **Purpose**         | Test isolated functions, classes, utilities    | Test complete user workflows, UI, full app behavior   |
| **Speed**           | Very fast (milliseconds)                       | Slower (seconds to minutes)                           |
| **Scope**           | Single units of code                           | Entire application stack                              |
| **Browser**         | No browser required                            | Real browsers (Chromium, Firefox, WebKit)             |
| **Dependencies**    | Tests pure logic, mocked dependencies          | Tests real integrations, actual dependencies          |
| **When to Run**     | Frequently (every change)                      | Less frequently (before commits, in CI/CD)            |
| **Test Files**      | `*.test.ts` (in src/ and scripts/)             | `*.spec.ts` (in specs/ directory)                     |
| **Command**         | `bun test:unit` (script with directory filter) | `playwright test` or `bun test:e2e`                   |
| **Feedback Loop**   | Immediate (watch mode)                         | Slower (full app startup)                             |
| **What It Catches** | Logic bugs, function correctness               | UI bugs, integration issues, user experience problems |

## Why Both Test Types Are Needed

- **Unit Tests (Bun)**: Fast feedback on code correctness, test edge cases, validate logic
- **E2E Tests (Playwright)**: Verify real user workflows, catch integration issues, ensure UI works
- **Complementary**: Unit tests catch most bugs quickly, E2E tests ensure everything works together
- **Cost-Effectiveness**: Fast unit tests run constantly, expensive E2E tests run selectively

## Example Unit Test

```typescript
// src/calculator.test.ts
import { test, expect, describe } from 'bun:test'
import { add, subtract, divide } from './calculator'

describe('Calculator', () => {
  describe('add', () => {
    test('should add two numbers', () => {
      expect(add(2, 3)).toBe(5)
      expect(add(-1, 1)).toBe(0)
      expect(add(0, 0)).toBe(0)
    })
  })

  describe('divide', () => {
    test('should divide two numbers', () => {
      expect(divide(10, 2)).toBe(5)
      expect(divide(9, 3)).toBe(3)
    })

    test('should throw error when dividing by zero', () => {
      expect(() => divide(10, 0)).toThrow('Division by zero')
    })
  })
})
```

## Testing Scripts in `scripts/` Directory

The `scripts/` directory contains TypeScript utility scripts executed by Bun (e.g., build tools, code generators, data exporters). These scripts should have colocated unit tests to ensure reliability.

### Script Structure

```
scripts/
├── export-schema.ts       # Script implementation
├── export-schema.test.ts  # Unit tests for the script
└── split-docs.ts          # Another TypeScript script
```

### Script Testing Guidelines

1. **Colocate tests**: Place `*.test.ts` files alongside scripts (e.g., `scripts/release/analyze-commits.test.ts`)
2. **Test pure functions**: Extract testable logic into pure functions
3. **Mock file system**: Use Bun's built-in mocking for `fs` operations
4. **Test edge cases**: Validate error handling, missing files, invalid inputs
5. **Executable scripts**: Scripts should have shebang `#!/usr/bin/env bun` and be executable

### Script Test Example

```typescript
// scripts/string-utils.ts
export function sanitizeFilename(name: string): string {
  return name.replace(/[^a-z0-9-_]/gi, '-').toLowerCase()
}

export function getVersion(pkg: { version: string }): string {
  if (!pkg.version) {
    throw new Error('Package version is required')
  }
  return pkg.version
}
```

```typescript
// scripts/string-utils.test.ts
import { test, expect, describe } from 'bun:test'
import { sanitizeFilename, getVersion } from './string-utils.ts'

describe('string-utils', () => {
  describe('sanitizeFilename', () => {
    test('should sanitize filename with special characters', () => {
      expect(sanitizeFilename('My File!@#$%^&*().txt')).toBe('my-file--------.txt')
    })

    test('should preserve hyphens and underscores', () => {
      expect(sanitizeFilename('my-awesome_file.txt')).toBe('my-awesome_file.txt')
    })

    test('should handle empty strings', () => {
      expect(sanitizeFilename('')).toBe('')
    })
  })

  describe('getVersion', () => {
    test('should return version from package object', () => {
      expect(getVersion({ version: '1.0.0' })).toBe('1.0.0')
    })

    test('should throw error when version is missing', () => {
      expect(() => getVersion({ version: '' })).toThrow('Package version is required')
    })
  })
})
```

### Running Script Tests

```bash
# Run all unit tests (including scripts)
bun test:unit                        # ✅ CORRECT (pattern filters: .test.ts .test.tsx)

# Run only script tests (specific directory if needed)
bun test scripts/                    # ✅ Safe (specific directory)

# Run specific script test
bun test scripts/release/analyze-commits.test.ts  # ✅ Safe (specific file)

# Watch mode for script development
bun test --watch .test.ts .test.tsx  # ✅ CORRECT (pattern filters with watch mode)
bun test --watch scripts/            # ✅ Safe (specific directory)
```

**Note**: The `bun test:unit` command automatically discovers script tests (`.test.ts` files in `scripts/` directory) using pattern filters, so you don't need to specify directories.

### Mocking File System Operations

```typescript
import { test, expect, mock } from 'bun:test'
import { writeFile, mkdir } from 'fs/promises'

test('should create directory and write file', async () => {
  // Mock filesystem operations
  const mockMkdir = mock(mkdir)
  const mockWriteFile = mock(writeFile)

  mockMkdir.mockResolvedValue(undefined)
  mockWriteFile.mockResolvedValue(undefined)

  // Test your script logic
  await mockMkdir('/output')
  await mockWriteFile('/output/file.txt', 'content')

  expect(mockMkdir).toHaveBeenCalledWith('/output', { recursive: true })
  expect(mockWriteFile).toHaveBeenCalledWith('/output/file.txt', 'content')
})
```

### Best Practices for Script Testing

1. **Extract logic from main execution**: Separate testable functions from script entry point
2. **Test helpers separately**: Unit test utility functions independent of main script
3. **Mock external dependencies**: Use mocks for file system, network, external APIs
4. **Test error paths**: Verify error handling for missing files, invalid data, etc.
5. **Keep tests fast**: Scripts tests should run in milliseconds like other unit tests

### Example: Testing a Build Script

```typescript
// scripts/build-helpers.ts
export function calculateBuildHash(files: string[]): string {
  return files.sort().join('|')
}

export function validateBuildConfig(config: any): void {
  if (!config.outDir) {
    throw new Error('outDir is required in build config')
  }
}
```

```typescript
// scripts/build-helpers.test.ts
import { test, expect, describe } from 'bun:test'
import { calculateBuildHash, validateBuildConfig } from './build-helpers.ts'

describe('build-helpers', () => {
  test('calculateBuildHash should sort files and create hash', () => {
    expect(calculateBuildHash(['c.ts', 'a.ts', 'b.ts'])).toBe('a.ts|b.ts|c.ts')
  })

  test('validateBuildConfig should throw on missing outDir', () => {
    expect(() => validateBuildConfig({})).toThrow('outDir is required')
  })

  test('validateBuildConfig should pass with valid config', () => {
    expect(() => validateBuildConfig({ outDir: './dist' })).not.toThrow()
  })
})
```

## Watch Mode for Continuous Testing

```bash
# Watch mode (auto-runs tests on file changes) - no dedicated script, use raw bun test
bun test --watch .test.ts .test.tsx          # ✅ Safe (pattern filters)
bun test --watch --concurrent .test.ts .test.tsx  # ✅ Safe (with concurrency)
```

**Note**: There is no `test:unit:watch` script. Use `bun test --watch .test.ts .test.tsx` directly. The pattern filters (`.test.ts` and `.test.tsx`) automatically discover ONLY unit tests, preventing Playwright conflicts.

Watch mode is perfect for TDD (Test-Driven Development):

1. Write a failing test
2. Save the file
3. Test automatically runs and fails
4. Write implementation
5. Save the file
6. Test automatically runs and passes

## Coverage Reports

```bash
# Generate coverage report - no dedicated script, use raw bun test
bun test --coverage .test.ts .test.tsx           # ✅ Safe (pattern filters)
bun test --coverage --concurrent .test.ts .test.tsx  # ✅ Safe (with concurrency)

# Coverage output shows:
# - % of statements covered
# - % of branches covered
# - % of functions covered
# - % of lines covered
```

**Note**: There is no `test:unit:coverage` script. Use `bun test --coverage .test.ts .test.tsx` directly. Pattern filters ensure ONLY unit tests are included in coverage metrics.

## Performance Benefits

- **Native Execution**: Bun executes TypeScript tests directly (no compilation)
- **Fast Startup**: 4x faster than Node.js-based test runners
- **Parallel Execution**: Tests run in parallel by default
- **Efficient Mocking**: Built-in mocking without external libraries

## Integration with Bun

- **Native command**: `bun test` is built into Bun runtime
- **No additional setup**: Test runner included with Bun installation
- **TypeScript support**: Direct TypeScript execution without transpilation
- **Jest compatibility**: Familiar API for developers coming from Jest

## Best Practices

1. **Co-locate tests with source code** - Place `*.test.ts` next to implementation
2. **Test behavior, not implementation** - Focus on what code does, not how
3. **Use descriptive test names** - Clearly state what is being tested
4. **Keep tests focused** - One assertion per test when possible
5. **Use watch mode during development** - Get immediate feedback
6. **Mock external dependencies** - Unit tests should be isolated
7. **Test edge cases** - Zero, negative, null, undefined, empty arrays
8. **Run tests before committing** - Ensure all tests pass
9. **Use `describe` blocks** - Group related tests together
10. **Avoid test interdependence** - Each test should be independent

## Common Pitfalls

- ❌ Testing implementation details instead of behavior
- ❌ Not cleaning up after tests (side effects)
- ❌ Tests that depend on execution order
- ❌ Not testing edge cases and error conditions
- ❌ Overly complex test setup
- ❌ Testing third-party library code

## When to Run Unit Tests

1. **During Development** (continuous):

   ```bash
   bun test --watch .test.ts .test.tsx              # Auto-run on file changes (pattern filters)
   CLAUDECODE=1 bun test --watch .test.ts .test.tsx # AI-optimized output
   ```

2. **Before Committing** (critical):

   ```bash
   bun test:unit                    # Ensure all tests pass (pattern filters)
   ```

3. **In CI/CD Pipeline** (critical):

   ```bash
   bun test:unit                    # Fail builds if tests fail (pattern filters)
   ```

4. **After Refactoring** (recommended):
   ```bash
   bun test:unit                    # Verify behavior unchanged (pattern filters)
   ```

**Note**: All `bun test:unit` commands use pattern filters (`.test.ts` and `.test.tsx`) to automatically discover ONLY unit tests and prevent Playwright conflicts.

## References

- Bun test documentation: https://bun.sh/docs/cli/test
- Jest matchers (compatible): https://jestjs.io/docs/expect
- Testing best practices: https://bun.sh/guides/test/lifecycle
