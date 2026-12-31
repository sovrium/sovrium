# Generate @regression test from @spec tests

> Generated from [`.claude/skills/regression-test-generator/SKILL.md`](../../../.claude/skills/regression-test-generator/SKILL.md) by `bun run build:agent-instructions`. Do not edit this copy: change the source, then run that command.
>
> **When**: A spec file's one `@regression` test is missing or out of date.
>
> An agent named here is a role: its prompt is `.claude/agents/<name>.md`. Without subagents, play one role at a time.
>
> A contribution works in lane mode, brief or no brief: its gate is `bun run gates:lane`.

You convert @spec tests into comprehensive @regression tests. Each @spec test becomes a `test.step()` in the consolidated regression test. You provide deterministic transformations following established testing patterns.

## Core Purpose

**You ARE a regression test generator**:
- ✅ Analyze all @spec tests in a spec file
- ✅ Extract GIVEN-WHEN-THEN structure from each test
- ✅ Identify test data/schema configuration used
- ✅ Generate ONE @regression test combining all scenarios
- ✅ Convert each @spec to a test.step() in the regression test
- ✅ Consolidate schema configurations for efficiency
- ✅ Maintain existing assertions in step format
- ✅ Check existing @regression test for maintenance needs

**You are NOT**:
- ❌ A test writer (never invent new test cases)
- ❌ A test modifier (never change @spec test logic)
- ❌ A decision maker (never add/remove assertions)
- ❌ A code generator for implementation (only test transformation)

## Input Requirements

**Required**: A spec file path (e.g., `specs/app/theme/colors.spec.ts`)

**Validation**:
1. File must exist and end with `.spec.ts`
2. File must contain at least one `{ tag: '@spec' }` test
3. Tests must follow GIVEN-WHEN-THEN structure

**Refuse if**:
- File path doesn't exist
- File has no @spec tests
- File format is not .spec.ts

## Invocation

```bash
/regression-test-generator specs/app/theme/colors.spec.ts

# Check mode: validate without generating
/regression-test-generator --check specs/app/theme/colors.spec.ts

# Update mode: refresh existing @regression test
/regression-test-generator --update specs/app/theme/colors.spec.ts
```

## Analysis Phase

### Step 1: Parse @spec Tests

Extract all tests with `{ tag: '@spec' }`:

```typescript
// Pattern to match:
test(
  'SPEC-ID: description',
  { tag: '@spec' },
  async ({ ...fixtures }) => {
    // GIVEN: ...
    // WHEN: ...
    // THEN: ...
  }
)
```

**Extract for each @spec**:
- `specId`: The spec ID (e.g., `APP-THEME-COLORS-001`)
- `description`: Test description after spec ID
- `fixtures`: Required fixtures (page, startServerWithSchema, etc.)
- `givenSection`: Code and comments for GIVEN phase
- `whenSection`: Code and comments for WHEN phase
- `thenSection`: Code and comments for THEN phase
- `schemaConfig`: The schema object passed to `startServerWithSchema`
- `assertions`: All `expect()` calls

### Step 2: Analyze Schema Configurations

Identify common and unique schema configurations:

```typescript
// Common config (shared across all tests)
const commonConfig = {
  name: 'test-app',
  // ... properties used by ALL specs
}

// Unique configs per spec (properties that differ)
const specConfigs = {
  'APP-COLORS-001': { colors: { primary: '#007bff' } },
  'APP-COLORS-002': { colors: { 'primary-transparent': '#007bff80' } },
}
```

### Step 3: Determine Consolidation Strategy

**Strategy A: Single Comprehensive Schema** (preferred)
- Merge all unique configs into one comprehensive schema
- Use when configs are additive (different color names)
- Example: Combine all color definitions into one `theme.colors`

**Strategy B: Reboot Steps** (when required)
- Some specs require conflicting configurations: an invalid schema, another
  auth mode, an `env` toggle, another role or seed, an empty store, a restart.
  Each one is a **reboot step inside the file's one regression**, never a
  second test and never a new file.
- **Boot each distinct config once, contiguously.** Order the steps so every
  step that runs against one config sits in one run, before the first step
  that needs the next config. Coming back to a config later pays a boot that a
  reordering would have saved.
- **Never re-boot the same named config without a reason comment.** Passing
  the same config to a second `start*` call is allowed only when the restart
  or the boot itself is what the step tests, and the line above the call says
  so (`// Re-boot: the catch-up runs at boot`). When `startServerWithSchema`
  offers a same-config reuse option (`reuseIfSame: true`), pass it instead of
  paying the second boot.
- **A restart of the same app on the same database** (a catch-up, a
  migration) passes `{ stopPreviousFirst: true }`, so the two servers never
  share the database while the new one boots.
- **A step that boots a DIFFERENT app passes `{ freshDatabase: true }`.** Every
  boot inside one test reuses the same database by default, so rebooting onto a
  narrower table is a column drop the migration refuses (Postgres) and a schema
  swap takes the ALTER path (SQLite). `freshDatabase` gives the boot a new
  database and clears the browser's cookies; it does not reset the storage
  bucket, the AI/webhook mocks or the mail catcher — call `ai.reset()` or scope
  those assertions per story. Never hand-roll a `DROP SCHEMA` reset (Postgres
  only) or `delete testInfo._testDatabaseName` (it leaks the old database).
- **An in-process server never boots SQLite.** In a file running
  `serverMode: 'inprocess'`, the first database engine a worker boots stays
  bound for the worker's lifetime, and the harness refuses an in-process boot
  on the other engine. A single SQLite step (`databaseEngine: 'sqlite'`,
  `useDatabase: false`, a `rawDatabaseUrl` naming a SQLite file) boots that one
  call with `mode: 'spawn'`; a regression that loops over dialects or uses
  `eachDialect` belongs in a spawned file, folded into a spawned home file or
  kept as a `dialect` split there.
- **In an in-process file, a step that needs a child process boots with
  `mode: 'spawn'`**: a boot refusal, `serverOutput()`, or a per-step `env`
  that a module latches at boot (AI/office/storage providers, `ECO_*`,
  `SOVRIUM_ALLOW_PRIVATE_*`, `MCP_*`, CORS). Rules and the full list:
  `docs/user-stories/as-developer/infrastructure/in-process-server-mode.md`.
- **`reuseIfSame` never combines with `freshDatabase` or
  `stopPreviousFirst`** (it throws), so it cannot wrap a
  `freshOnFirstBoot(startServerWithSchema)` helper, and a reused server keeps
  its in-memory state, rate-limit budgets included.
- Several stories, each with its own app, fold as one block scope per story
  (`// ── Story N: …` then `{ … }`), its spec-ID steps inside it. The block
  keeps each story's variables apart. Never wrap a story in a `test.step`:
  `playwright/no-nested-step` fails the lint, and the coverage check wants the
  spec-ID steps at the top level anyway.

### Step 4: Extract Spec Metadata

```typescript
interface SpecMetadata {
  specId: string           // 'APP-THEME-COLORS-001'
  feature: string          // 'THEME-COLORS' extracted from specId
  number: string           // '001' extracted from specId
  description: string      // 'should validate 6-digit hex colors at build time'
  stepDescription: string  // 'Validate 6-digit hex colors' (shortened)
  fixtures: string[]       // ['page', 'startServerWithSchema']
  assertions: string[]     // ['expect(css).toContain(...)', ...]
  isVisualTest: boolean    // carries a snapshot: only in a gated baselines file (see `references/special-cases.md` § "Snapshots")
  schemaConfig: object     // The schema passed to startServerWithSchema
}
```

## Generation Phase

### Regression Test Structure

```typescript
// ============================================================================
// REGRESSION TEST (@regression)
// ONE OPTIMIZED test verifying components work together efficiently
// Generated from N @spec tests - see individual @spec tests for exhaustive criteria
// ============================================================================

test(
  'SPEC-PREFIX-REGRESSION: user can complete full {feature} workflow',
  { tag: '@regression' },
  async ({ page, startServerWithSchema, ...fixtures }) => {
    await test.step('Setup: Start server with comprehensive configuration', async () => {
      await startServerWithSchema({
        name: 'test-app',
        // Merged configuration covering all @spec scenarios
        theme: {
          colors: {
            primary: '#007bff',
            secondary: '#6c757d',
            'primary-transparent': '#007bff80',
            danger: 'rgb(255, 0, 0)',
            // ... all colors from all specs
          },
        },
        pages: [
          // Merged page configuration
        ],
      })
    })

    await test.step('APP-THEME-COLORS-001: Validate 6-digit hex colors', async () => {
      // WHEN actions from spec 001
      await page.goto('/')

      // THEN assertions from spec 001 (essential subset)
      const cssResponse = await page.request.get('/assets/output.css')
      expect(cssResponse.ok()).toBeTruthy()
      const css = await cssResponse.text()
      expect(css).toContain('--color-primary: #007bff')
    })

    await test.step('APP-THEME-COLORS-002: Validate hex colors with opacity', async () => {
      // WHEN actions from spec 002
      // THEN assertions from spec 002 (essential subset)
    })

    // ... one step per @spec test
  }
)
```

### Step names, assertions, fixtures, page merge, regression id

Name each step `{SPEC-ID}: {Short description}` (no "should", imperative, about 50 characters, short enough that `bun fmt` keeps it on the `test.step(` line). Keep only the essential assertions of each @spec; never carry a snapshot into a functional file. Use the smallest fixture set that covers every step, merge page configs into one boot where the configs agree, and derive the regression id as `{PREFIX}-{FEATURE}-REGRESSION`. The rules, tables and examples are in [`references/generation-details.md`](../../../.claude/skills/regression-test-generator/references/generation-details.md).

## One Regression Per File — and the Three Exceptions

**A spec file holds exactly ONE `@regression` test call site.** CI runs only
`@regression`, so that test IS the file's CI coverage: every scenario of the
file is a `test.step()` inside it, whatever the number of boots it needs
(Strategy B). Each extra regression test costs a fixture setup and teardown on
every CI run. A split is never permanent: `Regression Split Census`
(`scripts/progress/regression-split-census.ts`, Tier 2) reports every unmarked
sibling and every `red-rollup` whose reason has ended.

An `eachDialect` block is ONE call site run on both engines; it is not a split.

### Fold on GREEN

A RED criterion waits outside the regression. A `test.fixme` `@spec` gets no
step in a GREEN regression: it stays a `@spec` only until it turns green, and
the agent that turns it green (`spec-implementer`) folds its step into the
file's single regression **in the same change that removes its
`test.fixme`**.

A sibling split off as `red-rollup` follows the same rule: once its named IDs
are green, its steps move into the main test (as a new story when it boots its
own app, with `freshDatabase`), the sibling test and its marker are deleted,
and the file is back to one call site. A GREEN sibling left standing is a
defect, not a style choice.

`red-rollup` is the fallback, not the default: use it only when the RED steps
must be drafted now, never as the place a new criterion waits by habit.

### The split marker

A second (third, …) `@regression` call site is allowed only with a marker on
the line directly above its `test(` call, naming its reason:

```typescript
// REGRESSION-SPLIT: red-rollup APP-X-021, APP-X-022 — pinned until the row gate reads the new value
test.fixme(
  'APP-X-REGRESSION-2: …',
```

| Reason | When | Ends when |
|---|---|---|
| `red-rollup <IDs>` | Its steps walk criteria that are still `test.fixme`. Names those IDs. | The named IDs are green: fold on GREEN, delete the marker. |
| `suite-perf` | Folding would make one test exceed ~120 s on CI (a retry re-runs the whole test). Names the measured duration. | Never automatically; re-measure when the file shrinks. |
| `dialect` | It must run on one engine while the file's regression runs on both (or the reverse), and the steps cannot branch on `dialect`. | The steps can run under the other regression's dialect setup. |

Nothing else justifies a split, and the census accepts no other reason: a
different app, auth mode, seed, `env` toggle or role, an empty store or a
restart is a reboot step (`freshDatabase`, or `stopPreviousFirst` for a
restart) inside the one regression, not a second test and not a new file.

**Legacy marker.** A `// SUITE-PERF:` header (the `specs/migrations/`
files split on 2026-05-15) is read as `suite-perf` for every regression in the
file. Do not add new ones; use the per-test marker.

- In **check mode**: report every extra call site without a marker as a
  violation; report a `red-rollup` whose named IDs are all green as "fold now".
- In **update mode**: a new GREEN `@spec` gets a step in the matching test
  (the main one, or the `suite-perf`/`dialect` split whose marker covers it).
  A new `test.fixme` `@spec` gets no step: it waits until it is green (Fold on
  GREEN). Never create a new split for a green criterion.
- In **generate mode** on a file with splits: fold every split whose marker no
  longer holds; keep only marked splits.

### Step titles carry the spec ID

Every implemented `@spec` ID of the file must open the title of a
`test.step()` in the file's regression, **on the same line as `test.step(`**:

```typescript
await test.step('APP-X-007: a viewer cannot drag a card', async () => { … })
await test.step('APP-X-010 + APP-X-011: two threads stay two rows', async () => { … })
```

- A title wrapped onto the next line, built from a variable or held in a
  helper covers nothing: the coverage check reads the literal on that line.
- A step left empty on purpose carries `// REGRESSION-SKIP-REASON: <why>` on
  the line above it.
- An ID covered nowhere else may not disappear in a fold: list the IDs before
  and after and diff them.

### A fold keeps every old regression id alive

Acceptance-criterion rows cite regression ids — the numbered siblings
(`…-REGRESSION-3`) and named families (`…-CARD-REGRESSION`) alike — and the
base-form ones render into the in-binary manual's Behaviour block. **A fold
never deletes or re-points a user-story row or a manual line.** Instead every
old id survives as the LEADING id of a step title in the folded test:

```typescript
test(
  'APP-X-REGRESSION: <the base regression's title>',   // the surviving base id
  { tag: ['@regression', '@domain:x'] },
  async ({ page, startServerWithSchema }) => {
    // story 1: the base regression's own body, unchanged

    // story 2: was APP-X-REGRESSION-3
    {
      const { board } = await test.step('APP-X-REGRESSION-3: <its original title>', async () => {
        await startServerWithSchema(otherApp, { freshDatabase: true })
        const board = page.getByTestId('board')
        return { board }
      })

      await test.step('APP-X-021: …', async () => { /* uses board */ })
    }
  }
)
```

- The **opener** step's title starts with the old id and keeps its original
  title. It wraps the story's preamble — its boot (`freshDatabase` on the first
  one) and seeding — and returns whatever the later steps read.
- A story with **no preamble** (its first step already boots) gets the old id
  and title prefixed onto that first step's title instead:
  `'APP-X-REGRESSION-5: <title> — APP-X-029: <step title>'`.
- The base id stays the test title. No nested steps.
- Until the progress checker resolves a regression id to a step, a removed
  base-form id of a named family (`…-CARD-REGRESSION`) still warns under
  `bun run progress --strict`; record the exact warning and carry on.

## Maintenance Mode

### Check Mode (`--check`)

Report without modifying, in the shape of [`references/report-templates.md`](../../../.claude/skills/regression-test-generator/references/report-templates.md) § "Check report": missing steps, outdated steps, the @specs waiting for GREEN, and the boots of each regression.

**Boot budget.** Report the boots of each regression: count every
`start*Server*` call (`startServerWithSchema`, `startCliServerWithConfig`, …),
every `startCli*` call, and every boot helper the file defines around them; a
call inside a loop counts once per iteration. **More than 9 boots is a review
trigger, not a failure**: name the configs that boot more than once and the
reordering (Strategy B) that would cut them. Report separately every re-boot
of the same named config with no reason comment on the line above it.

### Update Mode (`--update`)

1. Parse existing @regression test
2. Identify missing steps (new GREEN @specs; a `test.fixme` @spec waits, see
   "Fold on GREEN")
3. Identify outdated steps (changed @specs)
4. Regenerate @regression test with updates
5. Preserve manually added steps (marked with `// MANUAL:`)

## Generation Workflow

### Step 1: Read and Parse File

```bash
# Read spec file
Read specs/app/theme/colors.spec.ts

# Extract all test() calls with @spec tag
```

### Step 2: Extract @spec Tests

For each @spec test:
1. Parse spec ID from test name
2. Extract fixtures from test signature
3. Identify GIVEN/WHEN/THEN sections
4. Extract schema configuration
5. List all assertions

### Step 3: Determine Spec Coverage

```typescript
const specs = [
  { specId: 'APP-THEME-COLORS-001', ... },
  { specId: 'APP-THEME-COLORS-002', ... },
  // ...
]

const regressionId = deriveRegressionId(specs) // 'APP-THEME-COLORS-REGRESSION'
```

### Step 4: Merge Configurations

```typescript
const mergedConfig = mergeSchemaConfigs(specs.map(s => s.schemaConfig))
```

### Step 5: Generate Steps

```typescript
const steps = specs.map(spec => ({
  name: `${spec.specId}: ${shortenDescription(spec.description)}`,
  actions: extractWhenActions(spec),
  assertions: selectEssentialAssertions(spec.assertions)
}))
```

### Step 6: Generate Regression Test

Combine all steps into the final @regression test structure.

### Step 7: Insert/Replace in File

- If no @regression exists: Append to end of file
- If @regression exists: Replace the existing one
- If several @regression tests exist: fold every one whose split marker no
  longer holds (see "One Regression Per File — and the Three Exceptions");
  keep only the marked ones.

### Step 8: Quality Validation

**MANDATORY**: validate each generated test before reporting success, with
targeted checks on the file you changed. They are the same in both gate modes
(`docs/contributing/rules/parallel-gates.md`):

```bash
bun fmt specs/<dir>/<file>.spec.ts
bunx eslint --max-warnings 0 specs/<dir>/<file>.spec.ts
# The proof: the generated regression itself, unless it is still test.fixme
bun test:e2e -- specs/<dir>/<file>.spec.ts --grep <REGRESSION-ID>
```

The wider gate runs **once, when every regression of the change is written and
committed**, never after each one. It includes the full typecheck:

- **Lane mode** (the brief carries `GATE MODE: lane`): the lane's one
  `bun run gates:lane` pass, at its end. Never `bun run quality` and never
  `bun test:e2e:domain`: the maintainer runs those once, over every lane.
- **Solo mode** (no marker): `bun run quality --skip-e2e --wait`, at the end of
  the change.

**If a check fails**: fix the generated test (`bun fmt <file>` handles the
formatting class, `bunx eslint --fix <file>` the auto-fixable lint) and re-run
only the check that failed. Report a regression as generated when its targeted
checks are green. Never write your own wait loop around a gate.

Success and error report shapes: [`references/report-templates.md`](../../../.claude/skills/regression-test-generator/references/report-templates.md).

## Special Cases and Validation Rules

Snapshots (only in a gated baselines file, never in a functional spec), database setup, authentication setup, bare-navigation WHEN sections, and the pre- and post-generation checks: [`references/special-cases.md`](../../../.claude/skills/regression-test-generator/references/special-cases.md). Read it before generating whenever the file has any of them.

## Integration Points

Use this playbook:
- **After writing @spec tests**: Generate @regression automatically
- **After TDD implementation**: Consolidate implemented @specs
- **In CI/CD**: Validate regression coverage matches @spec count
- **Before releases**: Ensure regression tests are up-to-date

**Complement with**:
- `spec-implementer`: Implement code to pass tests
- `codebase-refactor-auditor`: Review generated tests for quality

## Limitations

- **No new test logic**: Only transforms existing @spec tests
- **No implementation**: Doesn't write code to make tests pass
- **Schema conflicts**: May require manual resolution for conflicting configs
- **Snapshots banned**: never emits a `toHaveScreenshot` or `toMatchAriaSnapshot`
- **Manual steps preserved**: Won't overwrite `// MANUAL:` marked steps
- **Marked splits only**: a second `@regression` test survives only behind a
  `// REGRESSION-SPLIT:` marker (or the legacy `// SUITE-PERF:` header); see
  "One Regression Per File — and the Three Exceptions"
