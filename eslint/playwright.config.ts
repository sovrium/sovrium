/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import type { Linter } from 'eslint'
import playwright from 'eslint-plugin-playwright'

export default [
  // Playwright E2E tests
  {
    ...playwright.configs['flat/recommended'],
    files: ['specs/**'],
    rules: {
      ...playwright.configs['flat/recommended'].rules,
      '@typescript-eslint/no-explicit-any': 'off', // Allow 'any' in E2E tests
      'functional/no-loop-statements': 'off', // Allow loops in E2E tests
      'functional/no-expression-statements': 'off', // Allow expression statements in E2E tests
      'playwright/no-conditional-in-test': 'off', // Allow conditionals in E2E tests (e.g., checking element existence)
      'playwright/no-conditional-expect': 'off', // Allow conditional expects in E2E tests
      'playwright/expect-expect': 'off', // Allow tests without explicit expects (e.g., testing for no errors)
      'playwright/no-wait-for-timeout': 'off', // Allow waitForTimeout in E2E tests (sometimes needed for animations)
      'playwright/no-skipped-test': 'off', // Temporarily allow .skip() — 90% specs skipped for TDD pipeline iteration

      // Ban assertions that cannot fail. A `sovrium/*` rule rather than a
      // `no-restricted-syntax` block, because `eslint/testing.config.ts` loads
      // LAST and sets `'no-restricted-syntax': 'off'` for `specs/**` — so ANY
      // selector declared here is silently inert for the very files this config
      // exists to lint.
      //
      // A contract worth enforcing here needs a `sovrium/*` rule like the one below,
      // never a selector.
      //
      // Enabled at 'error': `bun run quality` invokes ESLint with
      // `--max-warnings 0` (`scripts/quality/check-quality.ts`), so 'warn' is NOT a
      // softer ratchet — it fails the gate identically. The pre-existing
      // violations are grandfathered in the committed `eslint-suppressions.json`
      // instead, so a NEW vacuous assertion fails immediately while the backlog
      // is drained. Shrink the baseline with `bun run lint:prune-suppressions`.
      'sovrium/no-vacuous-assertion': 'error',

      // A response body is read AFTER the awaited action, never inside a
      // floating `page.on('response')` listener or a `waitForResponse`
      // predicate, where the read races the page ("No resource with given
      // identifier"). Enforcing with no baseline. See the rule's header for the
      // sanctioned pattern.
      'sovrium/no-response-body-in-listener': 'error',
    },
  },
] satisfies Linter.Config[]
