/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

/**
 * The `@desktop-bundle` tier's own Playwright configuration (ADR-015 A1).
 *
 * Run only through `bun run test:desktop:bundle` (`scripts/dev/desktop-bundle-run.ts`),
 * which builds or checks the scripted bundle and passes this file to the
 * caffeinated wrapper. It differs from `playwright.config.ts` on purpose:
 *
 * - No `globalSetup`: the tier starts no database, mail catcher or object
 *   store. The app under test brings its own engine, and the fake model
 *   (`specs/fixtures/fake-llm-server.ts`) is started per test on port 0.
 * - One worker, no parallelism: the scripted build has ONE single-instance
 *   lock (`com.sovrium.desktop.scripted`), so two of its apps cannot run at once.
 * - No retries: a retried launch hides the very first-run defects the tier exists for.
 * - No browser: a test drives the native app through the `desktopBundle`
 *   fixture (`specs/fixtures/desktop-bundle.ts`), never a Playwright page.
 *
 * The same spec files are also collected by `playwright.config.ts` (a domain
 * sweep, the smart E2E selection, CI's sweep): there they skip with one line,
 * because `SOVRIUM_DESKTOP_BUNDLE_TIER` is set only by the runner.
 */

import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: './specs/desktop/bundle',
  testMatch: '**/*.spec.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env['CI'],
  // A first launch boots an engine and a model setup: twenty minutes is the
  // ceiling of one test, stated rather than inherited. The fixture's own
  // deadlines (launch, step, exit) fail far sooner with the step named.
  timeout: 20 * 60_000,
  expect: { timeout: 30_000 },
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report/desktop-bundle', open: 'never' }],
  ],
  outputDir: 'test-results/desktop-bundle',
})
