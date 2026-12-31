# Templates

The shapes `writing-e2e-specs` produces. Copy the shape, never the placeholder data: every
value in a real test is one a user would enter.

**Contents:** A new spec file · Adding a criterion to a home file whose regression is GREEN · A RED @spec, end to end · GIVEN-WHEN-THEN with two WHENs · Realistic data, not placeholders · Behaviour, not structure · Authentication fixtures · A performance criterion · Hand-off to spec-implementer

## A new spec file

Only for one of the four criteria in [`home-file-and-server-mode.md`](home-file-and-server-mode.md).

```typescript
/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { test, expect } from '@/specs/fixtures'

/**
 * E2E Tests for {Feature Name}
 *
 * Source: src/domain/models/app/<feature>/
 * Domain: app
 */

// Default to in-process; keep spawn only for the whole-file classes.
test.use({ serverMode: 'inprocess' })

test.describe('{Feature Name}', () => {
  test.fixme(
    'APP-FEATURE-001: should {expected behavior}',
    { tag: '@spec' },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: {Preconditions with realistic data}
      // WHEN: {User action or system event}
      // THEN: {Expected outcome - behavioral assertion}
    }
  )

  // ... more @spec tests

  // The file's ONE @regression, built by regression-test-generator while it is
  // test.fixme; each later criterion is folded in on GREEN.
  test.fixme(
    'APP-FEATURE-REGRESSION: user can complete full {feature} workflow',
    { tag: '@regression' },
    async ({ page, startServerWithSchema }) => {
      // GIVEN: one boot serves every same-config step, which stay contiguous
      await startServerWithSchema({ /* the config the steps below share */ })

      await test.step('APP-FEATURE-001: should {behavior}', async () => {
        // Logic from APP-FEATURE-001
      })

      // A different role, seed, env or auth mode is a REBOOT STEP, not a new test
      await test.step('APP-FEATURE-002: should {behavior} for a viewer', async () => {
        await startServerWithSchema({ /* the other config */ }, { freshDatabase: true })
        // Logic from APP-FEATURE-002
      })
    }
  )
})
```

## Adding a criterion to a home file whose regression is GREEN

```typescript
test.describe('Email Field', () => {
  test('APP-EMAIL-001: should create VARCHAR column...', { tag: '@spec' }, ...)
  test('APP-EMAIL-002: should validate email format...', { tag: '@spec' }, ...)
  test.fixme('APP-EMAIL-003: should enforce NOT NULL when required...', { tag: '@spec' }, ...) // ← yours, RED

  // The file's ONE @regression stays GREEN and untouched: APP-EMAIL-003 gets its
  // test.step() when spec-implementer turns it GREEN (fold-on-GREEN).
  test('APP-EMAIL-REGRESSION: user can complete full email-field workflow', { tag: '@regression' }, ...)
})
```

## A RED @spec, end to end

```typescript
test.fixme(
  'APP-FEATURE-001: should display user preferences panel with saved settings',
  { tag: '@spec' },
  async ({ page, startServerWithSchema }) => {
    // GIVEN: Application with user preferences configured
    await startServerWithSchema({
      name: 'test-app',
      userPreferences: {
        theme: 'dark',
        language: 'fr-FR',
        notifications: { email: true, push: false },
      },
    })

    // WHEN: User navigates to preferences page
    await page.goto('/settings/preferences')

    // THEN: Preferences panel displays saved settings
    await expect(page.getByRole('combobox', { name: 'Theme' })).toHaveValue('dark')
    await expect(page.getByRole('combobox', { name: 'Language' })).toHaveValue('fr-FR')
    await expect(page.getByRole('checkbox', { name: 'Email notifications' })).toBeChecked()
    await expect(page.getByRole('checkbox', { name: 'Push notifications' })).not.toBeChecked()
  }
)
```

(The config keys are illustrative. A real spec uses only keys `AppSchema` has today.)

## GIVEN-WHEN-THEN with two WHENs

Each marker on its own line; a second WHEN/THEN pair is fine.

```typescript
test.fixme(
  'APP-TABLE-FIELD-001: should validate email format in email field',
  { tag: '@spec' },
  async ({ startServerWithSchema, executeQuery }) => {
    // GIVEN: Table with email field configured
    await startServerWithSchema({ /* ... */ })

    // WHEN: Valid email is inserted
    const validResult = await executeQuery(
      "INSERT INTO contacts (email) VALUES ('user@example.com') RETURNING email"
    )

    // THEN: Email is stored successfully
    expect(validResult.email).toBe('user@example.com')

    // WHEN: Invalid email format is inserted
    // THEN: Database rejects with constraint violation
    await expect(
      executeQuery("INSERT INTO contacts (email) VALUES ('not-an-email')")
    ).rejects.toThrow(/violates check constraint/)
  }
)
```

## Realistic data, not placeholders

```typescript
// BAD - spec-implementer has to invent what should render
await startServerWithSchema({
  name: 'test-app',
  sections: [], // Empty! What should render?
  // TODO: Add test data
})

// GOOD - clear expectation, straightforward implementation
await startServerWithSchema({
  name: 'test-app',
  sections: [
    {
      id: 'hero',
      type: 'hero',
      title: 'Welcome to Our Platform',
      subtitle: 'Build amazing applications',
      ctaText: 'Get Started',
      ctaLink: '/signup',
    },
  ],
})
```

## Behaviour, not structure

```typescript
// BAD - passes on any page that has a form
test.fixme('should have a form', async ({ page }) => {
  await expect(page.locator('form')).toBeVisible()
})

// GOOD - the outcome the user gets
test.fixme(
  'APP-AUTH-001: should authenticate user with valid credentials',
  { tag: '@spec' },
  async ({ page, startServerWithSchema, signUp }) => {
    // GIVEN: Application with auth enabled and a registered user
    await startServerWithSchema({ name: 'test-app', auth: { emailAndPassword: true } })
    await signUp({ email: 'test@example.com', password: 'SecurePass123!', name: 'Test User' })

    // WHEN: User submits valid login credentials
    await page.goto('/login')
    await page.getByLabel('Email').fill('test@example.com')
    await page.getByLabel('Password').fill('SecurePass123!')
    await page.getByRole('button', { name: 'Sign In' }).click()

    // THEN: User lands on the dashboard with a session
    await expect(page).toHaveURL('/dashboard')
    await expect(page.getByRole('button', { name: 'Sign Out' })).toBeVisible()
  }
)
```

## Authentication fixtures

| Fixture                              | Use it for                                               |
| ------------------------------------ | -------------------------------------------------------- |
| `signUp({ email, password, name })`  | the registration flow itself, or a user to sign in later |
| `signIn({ email, password })`        | an explicit sign-in step                                 |
| `createAuthenticatedUser(data?)`     | a protected endpoint: creates the user and signs in      |
| `createAuthenticatedAdmin(data?)`    | role-based behaviour as an admin                         |
| `createAuthenticatedOwner(data?)`    | the owner role                                           |
| `createAuthenticatedMember(data?)`   | the member role                                          |
| `createAuthenticatedViewer(data?)`   | the viewer role                                          |

Cross-user access: one fixture call per user, each isolated. Never declare `users:` in the
schema (unsupported) and never post to `/api/auth/...` by hand when a fixture exists.

```typescript
const { user } = await createAuthenticatedUser({
  email: 'alice@example.com',
  password: 'SecurePass123!',
  name: 'Alice Johnson',
})
const response = await request.get('/api/tables/tasks/records')
expect(response.status()).toBe(200)
```

## A performance criterion

Only when the feature handles 100+ records, an expensive computation, or real-time
responsiveness, and the story states a budget. Prefer a count (requests, SQL statements,
document loads) over a clock: data-loading counts go through `bun run perf:check`, never a
`@spec` timer (`.claude/rules/data-loading.md`).

```typescript
test.fixme(
  'APP-TABLE-FILTER-PERF-001: should filter 1000 records within acceptable time',
  { tag: '@spec' },
  async ({ startServerWithSchema, page }) => {
    // GIVEN: Table with 1000 records
    // WHEN: User applies filter
    // THEN: Results appear within the story's budget
  }
)
```

## Hand-off to spec-implementer

```markdown
## RED Tests Ready for Implementation

**Feature**: {Feature Name}
**Spec File**: `specs/<dir>/<file>.spec.ts` — EXTENDED | NEW (criterion N: {gate / no home / tier / server mode})
**Server mode**: {inprocess | spawn — why}
**Effect Schema**: `src/domain/models/app/<feature>/` (verified exists)
**API Schemas**: `src/domain/models/api/<feature>/` (verified exists)
**Tests**: X new @spec tests (`test.fixme`); the file's ONE @regression {unchanged, GREEN — fold-on-GREEN | maintained, still `test.fixme`}
**Already GREEN at authoring**: {ids written as `test(` and folded, or none}
**Regression boots**: {before} → {after}{; > 9 reviewed: decision}
**User Stories**: `docs/user-stories/.../{feature}.md` — US-…-001, US-…-002

### Test Summary
- APP-FEATURE-001: {brief description} — RED because {the line that fails and why}
- APP-FEATURE-002: {brief description}

### Manual Delta Draft (if user-facing)
- **Home**: {annotation on `src/domain/models/app/<feature>/<file>.ts` node X | `<feature>.docs.md` § Y | `src/docs/<area>/<article>.md`}
- **Draft text**: {the prose itself, to land and correct in the GREEN commit}
- **Manifest**: {`src/docs/sections/<section>.ts` `stories:` entry to add, or none}

### Implementation Hints (optional)
- Related existing code: {paths}
- Special considerations: {notes}
```

### Before sending it

- [ ] The schema and API schema files exist (Read them); no `@ts-expect-error` in any spec config
- [ ] Every new @spec is `test.fixme` and its RED reason was observed, or it is GREEN and folded
- [ ] Home file extended, or a new file names its criterion and its server mode
- [ ] No new test for a config variant: a reboot step instead
- [ ] Ids from `bun run ids:next`; GIVEN/WHEN/THEN on their own lines; realistic data; behavioural assertions; auth fixtures
- [ ] One @regression call site; `regression-test-generator --check` run; boots before → after
- [ ] Code gate run once, at the end (lane `gates:lane`, solo `quality --skip-e2e --wait`), and `progress --strict` green
- [ ] Manual delta drafted as text in the brief when the change is user-facing, never as a separate docs commit

### What spec-implementer can and cannot do

It removes `.fixme`, implements, and folds the step on GREEN. It cannot change a test's
logic, assertions or expected values, invent data the test left empty, or guess intent from an
ambiguous assertion: anything of that kind comes back to you as an escalation.
