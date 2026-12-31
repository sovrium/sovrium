/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Linter } from 'eslint'

export default [
  // Test files - Allow 'any' for testing flexibility
  {
    files: [
      '**/*.test.ts',
      '**/*.test.tsx',
      '**/*.spec.ts',
      '**/*.spec.tsx',
      'specs/**/*.ts',
      'specs/**/*.tsx',
      'scripts/**/*.test.ts',
      'scripts/**/*.test.tsx',
    ],
    rules: {
      '@typescript-eslint/no-explicit-any': 'off', // Allow 'any' in tests for testing invalid inputs
      '@typescript-eslint/naming-convention': 'off', // Allow flexible naming in tests
      'no-restricted-syntax': 'off', // Allow mutations in tests for setup/mocking
      'no-param-reassign': 'off', // Allow parameter reassignment in test setup
      'functional/no-expression-statements': 'off', // Allow test assertions and setup
      'functional/no-let': 'off', // Allow let in test setup
      'functional/immutable-data': 'off', // Allow mutations in test setup
      'functional/prefer-immutable-types': 'off', // Allow mutable types in tests
      'functional/no-throw-statements': 'off', // Allow throwing in tests
      'functional/no-loop-statements': 'off', // Allow loops in tests
      'prefer-destructuring': 'off', // Allow non-destructured assignments in tests
      'unicorn/no-null': 'off', // Allow null in tests for edge cases
      // Size limits OFF for test files (comprehensive test suites require longer functions)
      'max-lines': 'off', // Tests can be comprehensive
      'max-lines-per-function': 'off', // Test functions contain multiple scenarios
      'max-statements': 'off', // Test setup can have many statements
      complexity: 'off', // Test scenarios can be complex
    },
  },

  // E2E Tests - Must use Playwright (not Bun Test)
  //
  // The law is the FILENAME, not the directory: `*.spec.ts` is Playwright and
  // `*.test.ts` is Bun Test, which is what `bun test .test.ts .test.tsx` and
  // `playwright.config.ts`'s `testMatch` both key on. Excluding `*.test.ts` here
  // states that rule, so a unit-testable helper of the E2E harness can have its
  // Bun test beside it under `specs/`.
  {
    files: ['specs/**/*.ts', 'specs/**/*.tsx'],
    ignores: ['specs/**/*.test.ts', 'specs/**/*.test.tsx'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'bun:test',
              message:
                'E2E tests (in specs/ directory) must use Playwright, not Bun Test. Import from @playwright/test instead. See docs/architecture/testing-strategy.md',
            },
          ],
        },
      ],
    },
  },

  // Unit tests in src/ must assert behaviour, not presence (ADR-010).
  //
  // Test File Presence requires a `*.test.ts` beside every `src/domain`
  // source file, and presence is cheapest to satisfy with a file that asserts
  // the module exists. `unitTestShapes` adds the four unit-test vacuous shapes
  // (module-export existence, `typeof` on an export, export identity, a test
  // with no assertion) on top of the E2E checks; see the rule's header.
  //
  // `mock.module()` for application modules contaminates Bun's process-wide
  // module cache (CLAUDE.md Coding Standards); the `@/infrastructure/database`
  // barrel is the one exception, and only inside `mockDatabaseBarrel`'s file —
  // built into the rule, which therefore also lints that (non-test) file below.
  //
  // `src/` only: `scripts/**/*.test.ts` is out of scope. The existing offenders
  // are grandfathered in `eslint-suppressions.json`; a NEW one fails
  // `bun run lint` immediately. Shrink with `bun run lint:prune-suppressions`.
  {
    files: ['src/**/*.test.ts', 'src/**/*.test.tsx'],
    rules: {
      'sovrium/no-vacuous-assertion': ['error', { unitTestShapes: true }],
      'sovrium/no-mock-module-for-app-modules': 'error',
    },
  },
  {
    files: ['src/infrastructure/database/drizzle/mock-database-barrel.ts'],
    rules: { 'sovrium/no-mock-module-for-app-modules': 'error' },
  },

  // A test's server binds the address the test calls (`sovrium/no-wildcard-test-listener`):
  // one bound to every address on an ephemeral port can share that port with another
  // process's 127.0.0.1 listener, and the test's request then reaches the other process.
  // Every file under `specs/`, since spec helpers and fixtures start servers too.
  {
    files: ['src/**/*.test.ts', 'src/**/*.test.tsx', 'scripts/**/*.test.ts', 'specs/**/*.ts'],
    rules: { 'sovrium/no-wildcard-test-listener': 'error' },
  },

  // Unit Tests - Must use Bun Test (not Playwright)
  // Enforces testing strategy: Unit tests (*.test.ts) use Bun Test
  {
    files: [
      'src/**/*.test.ts',
      'src/**/*.test.tsx',
      'scripts/**/*.test.ts',
      'scripts/**/*.test.tsx',
      // No `eslint/**` entry: `eslint/**` is a global ignore in base.config.ts,
      // so a pattern here could never reach a file (`ESLint Files Liveness`).
      'specs/**/*.test.ts',
      'specs/**/*.test.tsx',
    ],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: '@playwright/test',
              message:
                'Unit tests (*.test.ts) must use Bun Test, not Playwright. Import from bun:test instead. See docs/architecture/testing-strategy.md',
            },
          ],
        },
      ],
    },
  },
] satisfies Linter.Config[]
