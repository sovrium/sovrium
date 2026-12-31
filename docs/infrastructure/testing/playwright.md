# Playwright E2E Testing Framework

## Overview

**Package**: `@playwright/test`
**Version**: 1.66.1 (exact pin — see the pinning note below)
**Purpose**: Modern end-to-end testing framework for testing complete user workflows, UI interactions, and application behavior across real browsers. Playwright complements Bun's unit tests by verifying full application functionality from a user's perspective.

## What Playwright Provides

1. **Cross-Browser Testing** - Tests run on Chromium, Firefox, and WebKit (Safari)
2. **Real Browser Automation** - Interacts with actual browser engines, not simulations
3. **User Workflow Validation** - Verifies complete user journeys and interactions
4. **Visual Testing** - Screenshots, videos, and traces for debugging
5. **API Testing** - Can test HTTP APIs without browser UI
6. **Network Control** - Intercept and mock network requests
7. **Auto-Wait** - Smart waiting for elements to be ready before interactions
8. **Parallel Execution** - Fast test execution across multiple workers

## When to Use E2E Tests (Playwright)

- Testing complete user workflows (login, checkout, form submission)
- Verifying UI interactions (buttons, forms, navigation)
- Testing across multiple browsers
- Validating visual appearance and layout
- Testing API endpoints with real HTTP calls
- Ensuring integrations work correctly
- Testing authentication and authorization flows
- Verifying production-like scenarios

## Running Playwright Tests

> **Scope rule** (`.claude/rules/e2e-scope.md`): one file while iterating, the touched
> domain(s) at the end of a change, the full suite for `release-manager` only.
> `scripts/dev/e2e-run.ts` (behind every `test:e2e*` script) exits 2 on a run naming no
> `specs/` path unless `SOVRIUM_FULL_REGRESSION=1` is set.

```bash
# One spec file, one test (while iterating)
bun test:e2e -- specs/cli/help-command.spec.ts --grep <ID>

# One domain's @regression specs (end of a change; >60 files is refused)
bun test:e2e:domain tables/views
bun test:e2e:domain theming -- --list   # list only, run nothing

# The full suite: release-manager's alone, once per cut
SOVRIUM_FULL_REGRESSION=1 bun test:e2e:regression

# Run tests in specific browser
playwright test --project=chromium
playwright test --project=firefox
playwright test --project=webkit

# Run tests in headed mode (visible browser)
playwright test --headed

# Run tests in debug mode
playwright test --debug

# Run tests in UI mode (interactive)
playwright test --ui

# Generate code (record interactions)
playwright codegen http://localhost:3000

# Show test report
playwright show-report

# Run specific test by name
playwright test -g "test name pattern"

# Run tests matching pattern
playwright test specs/api/auth/

# Parallel execution (default)
playwright test --workers 4

# Run tests in serial
playwright test --workers 1
```

## Configuration: playwright.config.ts

### Where the authority lives

`playwright.config.ts` is the single source of truth. This page deliberately does NOT reproduce
it. Read the config; the rationale for each non-obvious
value is in a comment beside it. Documented below are only the decisions a reader needs that the
config alone does not explain.

### Load-bearing configuration decisions

| Setting                       | Value                                                                                                             | Why it is what it is                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| ----------------------------- | ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `timeout` (per-test)          | `180_000` — **same on CI and locally**                                                                            | Deliberately NOT split by platform. The per-test budget belongs to the test (its server boots), not the runner. A CI-only budget makes any heavy test CI-green and locally-impossible, and it corrupts per-file overrides — see the comment in `playwright.config.ts`. This is a fallback; heavy tests pin their own via `test.setTimeout`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `globalTimeout` (whole suite) | 55 min per CI shard; locally 150 min for the full suite (`SOVRIUM_FULL_REGRESSION=1`), 60 min for every other run | Chosen per kind of run by `specs/fixtures/suite-budget.ts` (`CI` wins over the full-suite variable). The local full suite got its own budget on 2026-11-24, when the unsharded run (1858 tests, ~340 worker-minutes) hit the 60-minute wall with 47 tests unrun; `scripts/release/regression-log.ts` reports that case as `global-timeout`, first. On CI, **three nested caps**: `globalTimeout` (55) < the E2E step's `timeout-minutes` (60) < the job's (75), in `.github/workflows/ci.yml`; `suite-budget.test.ts` holds the order.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `workers`                     | `CI_WORKERS` env (2 per shard on CI), 6 locally                                                                   | A CI machine has 4 vCPU and 16 GB, and each worker runs a server, a Chromium and a test database. Locally, lower 6 only on a measured reason: see the comment in `playwright.config.ts`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `retries`                     | `CI_RETRIES` env (2 on CI), 0 locally                                                                             | Flake resilience on CI only — a local retry would hide a real failure from the author.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `expect.timeout`              | `10_000`                                                                                                          | Unchanged by the per-test unification: ordinary assertion failures still report in ~10s, so only a genuine hang consumes the full per-test budget.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `snapshotPathTemplate`        | includes `{-platform}`                                                                                            | **LIVE** (P9, 2026-10-13). Only the `-linux` set is committed, minted by `.github/workflows/update-snapshots.yml`; ARIA files resolve through the same template. A gated macOS run fails on "missing" instead of comparing against Linux pixels. See § Snapshot baselines below.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `@playwright/test` version    | pinned EXACT `1.66.1`                                                                                             | Held at 1.60.0 until 2026-10-05 (1.61.0's ESM loader crashed the S3 -> aws-crypto chain at load; fixed by 1.63). Lifted to 1.63 and re-held the same day: on the x86_64 CI runner 1.63's first connection to `localhost` waited ~4 s per server boot (`specs/authentication`: 6.98 test-minutes on 1.60, 13.10 on 1.63 with `localhost`, 6.56 with `127.0.0.1`). Lifted again once the fixtures bind and address `127.0.0.1` by default (`TEST_SERVER_BIND_HOST`, `specs/fixtures/server.ts`); two exceptions keep `localhost` and still pay the ~4 s on the runner: a strict transport posture (non-loopback `BASE_URL` or bind, no `SOVRIUM_ALLOW_INSECURE`), because the request cookie jar sends a `Secure` cookie over http only to `localhost`, and specs asserting the default CLI banner (Bun `fetch` clients, unaffected). Moved to 1.64.1 (Chromium 156) on 2026-10-23; its forwarded device `screen` never reaches a page, because the `context` fixture builds a bare context. Moved to 1.65.1 (Chromium 159) on 2026-11-25; on macOS Chromium 159 needs `--use-mock-keychain` (passed by the document renderer), and every `-linux` baseline must be regenerated by `update-snapshots.yml`. Moved to 1.66.1 (Chromium 160, Firefox 162) on 2026-12-20; a cookie added by `url` now takes the RFC 6265 default path without the trailing slash, and the `-linux` baselines are again stale until `update-snapshots.yml` re-mints them. Every bump is validated by a timing probe on the CI runner. |

### Snapshot baselines

Live since P9 (2026-10-13), behind a gate. Contract:
`docs/architecture/testing-strategy/19-per-platform-snapshots.md`; authoring rules:
`.claude/rules/e2e-snapshots.md`.

| Run                                  | Env                                         | Result                                                                                |
| ------------------------------------ | ------------------------------------------- | ------------------------------------------------------------------------------------- |
| any developer run, `bun run quality` | none                                        | baseline tests (`requireSnapshotGate()`) **skip**                                     |
| assert                               | `SOVRIUM_SNAPSHOTS=1`                       | compared; a missing baseline **fails and writes nothing** (`updateSnapshots: 'none'`) |
| mint                                 | `SOVRIUM_SNAPSHOTS=1 UPDATE_SNAPSHOTS=true` | written — by `update-snapshots.yml` on the Linux runner only                          |

- **Producing a baseline**: push the branch; the release-manager dispatches
  `.github/workflows/update-snapshots.yml` on it (`--ref <branch>`), which runs the discovered
  files' `@regression` tests `--project=chromium --update-snapshots=all --workers=1` and
  commits `specs/**/__snapshots__/**` back — only when every regenerated test passed; a failed
  run commits nothing and uploads `test-results/`. Accepting a diff is a re-dispatch.
- **Never formatted**: `specs/**/__snapshots__/` is in `.prettierignore`, since Playwright
  compares baselines byte for byte and a re-indented `.aria.yml` would fail the next run (the
  formatter, `bun fmt`, reads that file).
- **Never on macOS**: `scripts/dev/e2e-run.ts` refuses any snapshot update off Linux (exit 2),
  and `.gitignore` drops `-darwin` / `-win32` baseline files. A gated macOS run reports every
  baseline missing — expected.
- **CI asserts** them from the E2E job of `ci.yml`, which sets `SOVRIUM_SNAPSHOTS=1`
  only when a `-linux` baseline is tracked (`git ls-files`), so CI stays green before the
  first dispatch.

### Per-test timeout overrides

The fallback above is a runaway-catcher, not a budget. A test that legitimately needs longer
declares it in-file, which applies on **both** platforms:

```typescript
test.setTimeout(180_000) // inside the test body
test.describe.configure({ timeout: 180_000 }) // for a whole file
```

Never wrap such an override in an `if (!process.env.CI)` guard. That pattern only existed to work
around the old platform-split fallback, and its unconditional form once LOWERED the CI budget and
shipped deterministic timeouts in v0.7.0.

## Test File Structure

### Location and Naming

- **Location**: All E2E tests are in the `specs/` directory
- **Naming**: `*.spec.ts` (Playwright convention)

### Example Test

```typescript
import { test, expect } from '@playwright/test'

test.describe('Feature Name', () => {
  test('should perform user workflow', async ({ page }) => {
    // Navigate to page
    await page.goto('http://localhost:3000')

    // Interact with elements
    await page.click('button#login')
    await page.fill('input[name="email"]', 'user@example.com')
    await page.fill('input[name="password"]', 'password123')
    await page.click('button[type="submit"]')

    // Assertions
    await expect(page.locator('h1')).toHaveText('Dashboard')
    await expect(page).toHaveURL(/.*dashboard/)
  })

  test('should handle errors gracefully', async ({ page }) => {
    await page.goto('http://localhost:3000/login')
    await page.click('button[type="submit"]') // Submit without filling

    await expect(page.locator('.error')).toBeVisible()
    await expect(page.locator('.error')).toHaveText('Email is required')
  })
})
```

## Playwright Fixtures and APIs

```typescript
// Page fixture (most common)
test('test with page', async ({ page }) => {
  await page.goto('https://example.com')
})

// Browser context (for isolation)
test('test with context', async ({ context }) => {
  const page = await context.newPage()
})

// Browser instance (for low-level control)
test('test with browser', async ({ browser }) => {
  const context = await browser.newContext()
})

// Request fixture (API testing without browser)
test('API test', async ({ request }) => {
  const response = await request.get('https://api.example.com/users')
  expect(response.ok()).toBeTruthy()
})
```

## Common Playwright Patterns

### Selectors

```typescript
// CSS selectors
await page.click('.submit-button')
await page.locator('#username').fill('user')

// Text selectors
await page.click('text=Sign In')
await page.getByText('Welcome').isVisible()

// Role-based selectors (recommended - accessible)
await page.getByRole('button', { name: 'Submit' }).click()
await page.getByRole('textbox', { name: 'Email' }).fill('user@example.com')

// Data-testid (recommended for stability)
await page.getByTestId('submit-button').click()
```

### Waiting and Assertions

```typescript
// Auto-waiting (built-in)
await page.click('button') // Waits for button to be actionable

// Explicit waits
await page.waitForSelector('.loaded')
await page.waitForURL('**/dashboard')
await page.waitForLoadState('networkidle')

// Assertions (auto-retry until timeout)
await expect(page.locator('h1')).toHaveText('Title')
await expect(page).toHaveURL(/dashboard/)
await expect(page.locator('.error')).toBeVisible()
await expect(page.locator('.spinner')).toBeHidden()
```

### Screenshots and Videos

```typescript
// Screenshot
await page.screenshot({ path: 'screenshot.png' })
await page.locator('.element').screenshot({ path: 'element.png' })

// Videos (configured in playwright.config.ts)
use: {
  video: 'on-first-retry', // Record video on failure
}
```

### Network Interception

```typescript
// Mock API responses
await page.route('**/api/users', (route) => {
  route.fulfill({
    status: 200,
    body: JSON.stringify([{ id: 1, name: 'User' }]),
  })
})

// Abort requests (images, CSS)
await page.route('**/*.{png,jpg,jpeg}', (route) => route.abort())
```

### Test Isolation

```typescript
// Before each test
test.beforeEach(async ({ page }) => {
  await page.goto('http://localhost:3000')
  // Set up authentication, state, etc.
})

// After each test
test.afterEach(async ({ page }) => {
  // Clean up data, log out, etc.
})

// Storage state (persist authentication)
await page.context().storageState({ path: 'auth.json' })
```

## Integration with Bun

- Command: `bun test:e2e -- <path>` (runs `scripts/dev/e2e-run.ts`, which spawns `bun --bun <playwright cli> test` under a macOS power assertion)
- Combined: `bun test:all` (`bun test:unit && bun test:e2e:regression`) is a full-suite run, so it is release-only and refused without `SOVRIUM_FULL_REGRESSION=1`
- Execution: Playwright runs as separate process, uses Bun for TypeScript
- Compatibility: Works seamlessly with Bun's TypeScript support
- No compilation needed: Playwright executes TypeScript tests directly

## Test Execution Flow

```bash
# When running: bun test:all   (release-manager only: SOVRIUM_FULL_REGRESSION=1)
# 1. Runs unit tests first: bun test:unit
# 2. If unit tests pass, runs the full @regression tier: bun test:e2e:regression
# 3. If either fails, entire test suite fails (fail-fast strategy)
```

## Why Unit Tests Run First (Fail-Fast Strategy)

- **Speed**: Unit tests are faster (milliseconds vs seconds)
- **Early Feedback**: Catch obvious bugs before expensive E2E tests
- **Cost-Effective**: No point running slow E2E tests if unit tests fail
- **CI/CD Efficiency**: Fails build quickly if basic logic is broken
- **Resource Savings**: Avoids browser startup if code is fundamentally broken

## Debugging E2E Tests

### Debug Mode (Step Through Test)

```bash
playwright test --debug
```

### UI Mode (Interactive Test Runner)

```bash
bun test:e2e:ui
```

Use the script, not a bare `playwright test --ui`. Per
[ADR-028](../../architecture/decisions/028-playwright-runner-stays-on-node.md)
every entry point routes through `scripts/dev/e2e-run.ts`, which pins the runtime by
identity (`process.execPath`) and, on macOS outside CI, wraps the run in a
`caffeinate` power assertion — a host sleep mid-run freezes every worker and the
failures that follow look like anything but sleep. A bare invocation has neither
guard. The same applies to the generic `playwright test …` forms listed under
"Essential Commands" above.

### Trace Viewer (Inspect Test Execution)

```bash
# Traces captured automatically on retry (configured in playwright.config.ts)
playwright show-trace trace.zip
```

### Headed Mode (See Browser)

```bash
playwright test --headed
```

### Slow Motion (See Interactions Clearly)

```typescript
test.use({ launchOptions: { slowMo: 1000 } }) // 1 second delay
```

### Console Logging

```typescript
page.on('console', (msg) => console.log(msg.text()))
```

## When to Run E2E Tests

1. **While iterating** (plan, execution, feature work): the spec file you are working on.

   ```bash
   bun test:e2e -- specs/tables/views/<file>.spec.ts --grep <ID>
   ```

2. **At the end of a plan or dev process**, only if runtime behaviour changed: each
   touched domain's `@regression` specs.

   ```bash
   bun test:e2e:domain tables/views
   ```

3. **In CI** (every push and PR to `main`): the full `@regression` + `@packaging` tier,
   Playwright CLI called directly by `.github/workflows/ci.yml`.

4. **Release preflight**, once per cut, `release-manager` alone:

   ```bash
   SOVRIUM_FULL_REGRESSION=1 bun test:e2e:regression
   ```

5. **Debugging one test**:
   ```bash
   bun test:e2e -- specs/authentication/<file>.spec.ts --grep <ID> --headed --debug
   ```

## DO NOT Run E2E Tests as Frequently as Unit Tests

- E2E tests are slow (browser startup, navigation, rendering)
- Resource-intensive (CPU, memory for browser instances)
- Best for validating complete features, not every code change
- Use unit tests for fast feedback, E2E tests for validation

## Tagged Test Execution

As your E2E suite grows, use Playwright's tagging system to run specific test categories based on context.

### Test Tags

Sovrium uses three test tags for efficient test execution:

| Tag           | Purpose             | When to Run  | Command                                |
| ------------- | ------------------- | ------------ | -------------------------------------- |
| `@spec`       | Specification (TDD) | Development  | `playwright test --project=spec`       |
| `@regression` | Regression (CI/CD)  | Every push   | `playwright test --project=regression` |
| `@spec`       | Critical paths      | Every commit | `playwright test --project=critical`   |

### Example: Tagged Tests

```typescript
import { test, expect } from '@playwright/test'

// Specification test - Run during development (TDD)
test('user can enter email', { tag: '@spec' }, async ({ page }) => {
  await page.goto('/login')
  await page.getByLabel('Email').fill('user@example.com')
  await expect(page.getByLabel('Email')).toHaveValue('user@example.com')
})

// Regression test - Run in CI/CD (consolidated workflow)
test('user can complete login flow', { tag: '@regression' }, async ({ page }) => {
  await page.goto('/login')
  await page.getByLabel('Email').fill('user@example.com')
  await page.getByLabel('Password').fill('password123')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await expect(page).toHaveURL('/dashboard')
})

// Multiple tags - Test serves multiple purposes
test('user can save work', { tag: ['@spec', '@regression'] }, async ({ page }) => {
  // Runs in both spec and regression suites
  await page.goto('/editor')
  await page.getByRole('textbox').fill('Important data')
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByText('Saved')).toBeVisible()
})
```

### Running Tagged Tests

```bash
# Development - Spec tests only (fast feedback)
playwright test --project=spec
playwright test --grep="@spec"

# CI/CD - Regression tests (comprehensive coverage)
playwright test --project=regression
playwright test --grep="@regression"

```

Neither line above is a local command for an agent: both are the whole tier. Scope a run
with a path (`bun test:e2e -- specs/<dir> --grep=@regression`, or `bun test:e2e:domain
<dir>`); the full sweep is CI's and `release-manager`'s (`.claude/rules/e2e-scope.md`).

### Configuration

The tagged projects are configured in `playwright.config.ts`:

```typescript
// playwright.config.ts
export default defineConfig({
  projects: [
    {
      name: 'spec',
      grep: /@spec/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      name: 'regression',
      grep: /@regression/,
      use: { ...devices['Desktop Chrome'] },
    },
  ],
})
```

### When to Use Each Tag

**`@spec` - Specification Tests:**

- Write during TDD (RED → GREEN cycle)
- One test per acceptance criterion
- Granular, focused tests
- Run during active development
- Fast feedback for feature work

**`@regression` - Regression Tests:**

- Consolidate multiple spec tests into one
- Cover complete user workflows
- Fewer tests, broader coverage
- Run in CI/CD pipelines
- Efficient validation before deployment

### Migration Strategy

**Phase 1: Development (TDD)**

```typescript
// Write spec test first
test.fixme('user can reset password', { tag: '@spec' }, async ({ page }) => {
  // RED test - defines completion criteria
})
```

**Phase 2: Implementation**

```typescript
// Remove .fixme when feature works
test('user can reset password', { tag: '@spec' }, async ({ page }) => {
  // GREEN test - feature complete
})
```

**Phase 3: Add Regression Coverage**

```typescript
// Keep spec test, add regression test
test('user can reset password', { tag: '@spec' }, ...)  // Keep for debugging
test('password management flow', { tag: '@regression' }, ...)  // Add consolidated
```

**Phase 4: Add to Regression Suite**

```typescript
// Add @regression tag for CI coverage
test('user can reset password', { tag: ['@spec', '@regression'] }, async ({ page }) => {
  // Now runs in both spec (development) and regression (CI/CD) suites
})
```

See [Testing Strategy - Test Execution Strategies](../../architecture/testing-strategy.md#test-execution-strategies) for complete documentation.

## Browser Support

Playwright tests run on three browser engines:

- **Chromium** - Chrome, Edge, Opera, Brave (most common)
- **Firefox** - Mozilla Firefox
- **WebKit** - Safari, iOS Safari (Apple browsers)

## Mobile Testing (Optional)

```typescript
// Uncomment in playwright.config.ts
{
  name: 'Mobile Chrome',
  use: { ...devices['Pixel 5'] },
},
{
  name: 'Mobile Safari',
  use: { ...devices['iPhone 12'] },
},
```

## CI/CD Integration

Sovrium's CI step (`.github/workflows/ci.yml`, job `e2e`) is the authority; the shape, in short:

- **Ten shards after `TypeCheck`** (`fail-fast: false`). Each builds `./sovrium`, picks its
  spec files by path, lists their tests (`--test-list`, `--list`) for the floor gate, and runs
  `bun --bun ./node_modules/.bin/playwright test --grep "@regression|@packaging" --test-list <files>`
  with `--reporter=dot,json,./scripts/test/e2e-live-failure-reporter.ts`.
- **Spawned servers run the binary** (`SOVRIUM_E2E_BINARY=./sovrium`); in-process files run inside
  the workers as they do locally.
- **The change-class gate** skips the shards when only tooling and prose changed, and fails open.

CI calls Playwright directly, so the local full-suite guard in `scripts/dev/e2e-run.ts` does not
apply to it. More: [workflows.md](../cicd/workflows.md); the decision:
[ADR-047](../../architecture/decisions/047-e2e-architecture-in-process-binary-and-gated-ci.md).

## Playwright Output Files

Ignored in .gitignore:

- `/test-results/` - Test execution results and artifacts
- `/playwright-report/` - HTML test reports (view with `playwright show-report`)
- `/blob-report/` - Binary reports for distributed testing
- `/playwright/.cache/` - Cached browser binaries
- `/playwright/.auth/` - Authentication state files

## Playwright Best Practices (Official)

These best practices come directly from [Playwright's official documentation](https://playwright.dev/docs/best-practices). Following these guidelines ensures resilient, maintainable E2E tests.

### 1. Test User-Visible Behavior

Focus on what users see and interact with, not implementation details like function names, CSS classes, or internal structure.

**✅ DO:**

```typescript
// Test user-visible behavior
test('user can log in', async ({ page }) => {
  await page.goto('/login')
  await page.getByLabel('Email').fill('user@example.com')
  await page.getByLabel('Password').fill('password123')
  await page.getByRole('button', { name: 'Sign in' }).click()

  await expect(page).toHaveURL('/dashboard')
  await expect(page.getByRole('heading')).toHaveText('Welcome')
})
```

**❌ DON'T:**

```typescript
// Don't test implementation details
test('user can log in', async ({ page }) => {
  await page.locator('.login-form-input-email').fill('user@example.com') // CSS class
  await page.locator('button#submit-btn-v2').click() // Internal ID
  await expect(page.locator('div.dashboard-container')).toBeVisible()
})
```

### 2. Use Role-Based Locators

Prioritize user-facing attributes and ARIA roles over CSS selectors or XPath.

**Locator Priority (Best to Worst):**

1. `page.getByRole('button', { name: 'Submit' })` - **Recommended**
2. `page.getByLabel('Email address')` - Form labels
3. `page.getByPlaceholder('Enter email')` - Input placeholders
4. `page.getByText('Welcome')` - Visible text
5. `page.getByTestId('submit-button')` - Test IDs
6. `page.locator('.submit-btn')` - **Last resort** (CSS/XPath)

**✅ DO:**

```typescript
// Use role-based locators
await page.getByRole('button', { name: 'Add to cart' }).click()
await page.getByLabel('Email').fill('user@example.com')
await expect(page.getByRole('heading', { name: 'Products' })).toBeVisible()
```

**❌ DON'T:**

```typescript
// Don't use CSS classes
await page.locator('.btn-primary.add-to-cart').click()
await page.locator('input.email-input').fill('user@example.com')
await expect(page.locator('h1.products-heading')).toBeVisible()
```

### 3. Use Web-First Assertions (Auto-Waiting)

Playwright's web-first assertions automatically wait until the expected condition is met.

**✅ DO:**

```typescript
// Auto-waits until element is visible (retries up to timeout)
await expect(page.getByText('Success')).toBeVisible()
await expect(page).toHaveURL(/.*dashboard/)
await expect(page.getByRole('button')).toBeEnabled()
```

**❌ DON'T:**

```typescript
// No auto-waiting - returns immediately
const isVisible = await page.getByText('Success').isVisible()
expect(isVisible).toBe(true) // May fail if element appears after delay
```

### 4. Chain and Filter Locators

Narrow searches to specific page sections for more resilient tests.

**✅ DO:**

```typescript
// Chain locators to find element within specific context
const productCard = page.getByRole('article').filter({ hasText: 'Blue T-Shirt' })
await productCard.getByRole('button', { name: 'Add to cart' }).click()
```

**❌ DON'T:**

```typescript
// Ambiguous - which product if there are multiple?
await page.getByRole('button', { name: 'Add to cart' }).click()
```

### 5. Avoid Manual Waits

Never use arbitrary timeouts. Trust Playwright's auto-waiting.

**✅ DO:**

```typescript
// Playwright waits for element to be actionable
await page.getByRole('button', { name: 'Submit' }).click()
await expect(page.getByText('Success')).toBeVisible()
```

**❌ DON'T:**

```typescript
// Arbitrary wait - fragile and slow
await page.waitForTimeout(3000)
```

**When explicit waits ARE needed:**

```typescript
// Wait for specific load state
await page.waitForLoadState('networkidle')

// Wait for URL
await page.waitForURL('**/dashboard')

// Wait for response
await page.waitForResponse('**/api/data')
```

### 6. Test Isolation

Each test must run independently with its own storage, session data, and cookies.

**✅ DO:**

```typescript
test.describe('User Features', () => {
  test.beforeEach(async ({ page }) => {
    // Each test gets fresh state
    await page.goto('/login')
    await page.getByLabel('Email').fill('user@example.com')
    await page.getByLabel('Password').fill('password123')
    await page.getByRole('button', { name: 'Sign in' }).click()
  })

  test('can view profile', async ({ page }) => {
    await page.getByRole('link', { name: 'Profile' }).click()
    await expect(page).toHaveURL('/profile')
  })
})
```

**❌ DON'T:**

```typescript
// Shared state - tests depend on execution order
let authToken: string

test('user logs in', async ({ page }) => {
  authToken = await page.evaluate(() => localStorage.getItem('token'))
})

test('user views profile', async ({ page }) => {
  // Assumes previous test ran first
  await page.evaluate((token) => localStorage.setItem('token', token), authToken)
})
```

### 7. Avoid Testing Third-Party Services

Don't test external sites or APIs you don't control. Mock them instead.

**✅ DO:**

```typescript
// Mock external API
test('displays weather data', async ({ page }) => {
  await page.route('**/api.weather.com/current', (route) => {
    route.fulfill({
      status: 200,
      body: JSON.stringify({ temperature: 72, condition: 'sunny' }),
    })
  })

  await page.goto('/weather')
  await expect(page.getByText('72°F')).toBeVisible()
})
```

**❌ DON'T:**

```typescript
// Don't test external services
test('displays weather data', async ({ page }) => {
  // Test fails if API is down or data changes
  await page.goto('/weather')
  await expect(page.getByText(/\d+°F/)).toBeVisible()
})
```

### 8. Use Codegen for Locators

Generate resilient locators automatically with Playwright's codegen tool.

```bash
# Record interactions and generate locators
npx playwright codegen http://localhost:3000
```

Codegen prioritizes:

1. Role-based locators
2. Text content
3. Test IDs
4. CSS selectors (fallback)

### 9. Use Soft Assertions for Multiple Checks

Soft assertions don't stop execution at first failure, showing all issues.

**✅ DO:**

```typescript
test('product card shows all info', async ({ page }) => {
  await page.goto('/products/123')

  // All assertions run even if some fail
  await expect.soft(page.getByRole('heading')).toBeVisible()
  await expect.soft(page.getByText('$99.99')).toBeVisible()
  await expect.soft(page.getByRole('img')).toBeVisible()
  await expect.soft(page.getByRole('button', { name: 'Add to cart' })).toBeEnabled()

  // Test fails if ANY soft assertion failed
})
```

**❌ DON'T:**

```typescript
// Stops at first failure
test('product card shows all info', async ({ page }) => {
  await expect(page.getByRole('heading')).toBeVisible()
  await expect(page.getByText('$99.99')).toBeVisible() // If this fails, rest don't run
  await expect(page.getByRole('img')).toBeVisible()
})
```

### Common Anti-Patterns

#### ❌ Don't Use `page.waitForTimeout()`

```typescript
// BAD
await page.waitForTimeout(3000)

// GOOD
await expect(page.getByText('Loaded')).toBeVisible()
```

#### ❌ Don't Use Implementation Details

```typescript
// BAD
await page.locator('#submit-btn-2023-v2').click()

// GOOD
await page.getByRole('button', { name: 'Submit' }).click()
```

#### ❌ Don't Chain `.isVisible()` with `expect()`

```typescript
// BAD - No auto-waiting
expect(await page.getByText('Welcome').isVisible()).toBe(true)

// GOOD - Auto-waiting
await expect(page.getByText('Welcome')).toBeVisible()
```

## Best Practices Summary

1. **Keep E2E tests focused** - Test user workflows, not implementation details
2. **Use role-based locators** - `getByRole`, `getByLabel`, `getByText` over CSS selectors
3. **Use web-first assertions** - `await expect()` for auto-waiting
4. **Avoid manual waits** - No `waitForTimeout()`, trust auto-waiting
5. **Test isolation** - Each test runs independently with fresh state
6. **Mock external services** - Don't test third-party APIs
7. **Use descriptive test names** - Clearly state what user action is being tested
8. **Chain locators** - Narrow searches to specific page sections
9. **Use soft assertions** - See all failures, not just the first one
10. **Leverage auto-waiting** - Trust Playwright's built-in waits
11. **Use screenshots/traces for debugging** - Visual feedback for failed tests
12. **Test critical paths first** - Authentication, checkout, core workflows
13. **Run E2E tests strategically** - Before commits and in CI, not constantly
14. **Use codegen** - Generate resilient locators automatically

## Common Pitfalls

- **Too many E2E tests** - Slow test suite, long feedback loop
- **Testing implementation details** - Brittle tests that break on refactoring
- **Not using auto-wait** - Flaky tests with manual `setTimeout()`
- **Sharing state between tests** - Tests fail when run in isolation
- **Testing everything in E2E** - Unit tests are better for edge cases

## Reading a Failed Run

A local run that fails in bulk is far more often the HOST than the code. Work this
list top-down before triaging anything as a defect.

### 1. Check whether the machine was awake

```bash
pmset -g log | rg '\s(Sleep|DarkWake)\s{2,}'
```

The `\s{2,}` is not decoration: the event type sits in a padded column, and a naive
`rg -i sleep` also matches assertion lines and every `wakeAt=` field, which buries the
handful of lines that matter in thousands.

Read each sleep and its wake as one frozen interval: a stall group that starts and ends on those two
times is the machine, not the suite, and the sum of the intervals is the time the sweep lost. The
reasons to look for are `'Idle Sleep'`, `'Maintenance Sleep'` and `'Dark Wake Thermal Emergency'`.

Two guards exist now, so this should be rare. `scripts/dev/e2e-run.ts` holds a
`caffeinate` power assertion for every local `test:e2e*` run, and a probe in
`specs/global-setup.ts` writes `test-results/host-suspend.log` and prints a banner if
the host freezes anyway. **The absence of that file means the run was clean** — it is
created lazily, because Playwright wipes `test-results/` at run start.

Note what `caffeinate` cannot do: a `Dark Wake Thermal Emergency` is forced by macOS
regardless of any power assertion. If a caffeinated run still shows one, that is the
trigger to measure `workers: 4` locally (see the `workers` comment in
`playwright.config.ts`) — and it is the only such trigger.

### 2. Match the failure against the three sleep fingerprints

| Fingerprint                                                                                | What it means                                             |
| ------------------------------------------------------------------------------------------ | --------------------------------------------------------- |
| `net::ERR_NETWORK_IO_SUSPENDED`                                                            | Chromium was frozen mid-navigation.                       |
| `S3Error: The difference between the request time and the server's time is too large`      | Host clock vs the MinIO container after a wake.           |
| `PostgresError: terminating connection due to administrator command` / `Connection closed` | The testcontainer dropped connections across the suspend. |

The S3 one obeys a **15-minute rule**: MinIO's SigV4 window is 15 minutes, so only
sleeps longer than that produce it. In the table above, the 3m29s sleep produced
**zero** skew errors while the other four produced 33 between them. That asymmetry is
the control — it is what rules out every explanation other than sleep.

The amplifier is worth knowing: `s3ValidateBucket`
(`src/infrastructure/storage/storage-service-live.ts`) runs a blocking bucket check at
**every** server boot with no retry, and the spec fixture defaults
`STORAGE_PROVIDER=s3`. One skewed clock therefore makes every test server in the
window refuse to start.

### 3. Recognise a frozen worker group

A stall group of **exactly `workers` tests** with identical 15–17-minute durations
means the workers were frozen, not slow. Ordinary slowness does not produce identical
durations across unrelated specs. Such a group can even contain a PASS, when the
freeze happened to fit inside the 180 s per-test budget.

The tell for the cascade is the ~1–3 second failures that follow immediately after a
stall group and pass when re-run alone.

### 4. `Server exited before starting (code 1)`

Almost always the storage pre-flight, a config decode, or a migration — not the test.

The thrown message already **contains** the child's full output: `waitForServerPort`
calls `exitedBeforeStart(code, outputBuffer.join('\n'))` and that buffer is uncapped
(`specs/fixtures/server.ts`, `specs/fixtures/server-startup-signatures.ts`). What
loses it is the terminal reporter's rendering of a very long error, so read the
authoritative copy out of the HTML report instead. Server logs are attached per test
as `server-N-logs.txt`.

```bash
python3 - <<'EOF'
import base64, io, json, zipfile
h = open('playwright-report/index.html', encoding='utf-8').read()
TAG = '<template id="playwrightReportBase64">'
i = h.index(TAG) + len(TAG); j = h.index('</template>', i)
raw = h[i:j].strip()
raw = raw.split(',', 1)[1] if raw.startswith('data:') else raw   # <- REQUIRED
z = zipfile.ZipFile(io.BytesIO(base64.b64decode(raw)))
for n in (x for x in z.namelist() if x != 'report.json'):
    for t in json.loads(z.read(n)).get('tests', []):
        for r in t.get('results', []):
            for a in r.get('attachments', []):
                if a.get('contentType', '').startswith('text/plain'):
                    print(f"--- {t.get('title', '?')} :: {a['name']} ---")
                    print(a['body'])
EOF
```

Two traps, both of which fail confusingly rather than obviously:

- The template's content starts with `data:application/zip;base64,`. Feed it straight
  to a base64 decoder and you get `BadZipFile: File is not a zip file`. The prefix
  **must** be stripped.
- The attachment body is a **plain string**, not base64. Calling `b64decode` on it
  raises `binascii.Error: Incorrect padding`.

Grepping `index.html` for a `PK\x03\x04` zip header does not work either — the payload
is base64-encoded, so the header never appears literally. And `playwright-report/data/`
holds only screenshots and `error-context` markdown; the server logs are not there.

### 5. Only then, treat it as a defect

Re-run the single spec **alone** on an awake machine before calling anything a
regression. Contention and freezes both manufacture failures that do not reproduce.

See also [`e2e-process-cleanup.md`](./e2e-process-cleanup.md) for zombie processes left
behind by an interrupted run.

### Follow-ups

- **`s3ValidateBucket` has no retry** (`src/infrastructure/storage/storage-service-live.ts`).
  One transient S3 error at boot refuses the whole server. That amplified the 2026-09-03
  incident from "a few timeouts" into "nothing boots for 15 minutes", but it is also a
  production liability in its own right: a self-hosted instance should not refuse to
  start because object storage blipped once. Adding a bounded retry is a **product
  behaviour change** and needs its own spec — owner `product-specs-architect`, not a
  harness change.

## Troubleshooting

### Browsers Not Installed

```bash
bunx playwright install
bunx playwright install --with-deps  # Install system dependencies
```

### Tests Timing Out

- Increase timeout in `playwright.config.ts`: `timeout: 60000` (60 seconds)
- Use `test.setTimeout(120000)` for specific tests
- Check if application is slow to start

### Flaky Tests

- Use auto-waiting instead of manual timeouts
- Increase retries in CI: `retries: 2`
- Use `test.fail()` to mark known flaky tests
- Investigate with trace viewer: `playwright show-trace`

### Selector Not Found

- Use `page.pause()` to inspect page state
- Try more robust selectors (role-based, test IDs)
- Verify element is visible: `await expect(locator).toBeVisible()`

## Playwright vs Other Tools

| Tool                 | Purpose                       | When to Run              | Speed                    |
| -------------------- | ----------------------------- | ------------------------ | ------------------------ |
| **Playwright**       | E2E testing (full workflows)  | Before commits, in CI/CD | Slow (seconds-minutes)   |
| **Bun Test**         | Unit testing (isolated logic) | Continuously, during dev | Very fast (milliseconds) |
| **TypeScript (tsc)** | Type checking                 | Before commits, in CI/CD | Medium (seconds)         |
| **ESLint**           | Code quality                  | Before commits, in CI/CD | Fast (seconds)           |
| **Prettier**         | Code formatting               | Before commits, on save  | Very fast (milliseconds) |

## Example Workflow

```bash
# 1. Write code
# 2. Run unit tests continuously
bun test --watch

# 3. Before committing: the quality gate, then the touched domain if behaviour changed
bun run quality && bun test:e2e:domain <dir>

# 4. Commit code
git add . && git commit -m "feat: add feature"

# 5. In CI, everything runs again, including the full @regression tier
#    (Playwright CLI direct; locally the full suite is release-manager's only)
```

## References

- **Playwright Documentation**: https://playwright.dev/
- **Test API Reference**: https://playwright.dev/docs/api/class-test
- **Best Practices**: https://playwright.dev/docs/best-practices
- **Locators**: https://playwright.dev/docs/locators
- **Assertions**: https://playwright.dev/docs/test-assertions
- **Auto-Waiting**: https://playwright.dev/docs/actionability
