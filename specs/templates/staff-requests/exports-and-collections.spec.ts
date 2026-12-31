/**
 * Copyright (c) 2025-2026 ESSENTIAL SERVICES
 *
 * This source code is licensed under the Business Source License 1.1
 * found in the LICENSE.md file in the root directory of this source tree.
 */

import { readFile } from 'node:fs/promises'
import { expect, test } from '@/specs/fixtures/hermetic'
import { INES, signIn, useSeededTemplate } from './meridian'
import type { Page } from '@playwright/test'

/**
 * E2E Tests for the staff-requests template: exports and collections (area OPS)
 *
 * Source: docs/user-stories/template-apps/staff-requests/stories.md (US-TEMPLATE-STAFF-REQUESTS-012)
 * Rows: docs/user-stories/template-apps/staff-requests/stories.md, OPS-01 and OPS-02
 *
 * Both rows in scope are wired: each criterion asserts what the template does,
 * and the regression folds them.
 */

// ── The criteria ──────────────────────────────────────────────────────────────

/** APP-TEMPLATE-STAFF-REQUESTS-051 — OPS-01 */
async function expectResponsesDownloaded(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/time_off_responses`)
  const download = page.waitForEvent('download')
  await page
    .getByRole('group', { name: 'Time-off controls' })
    .getByRole('button', { name: 'Export CSV' })
    .click()
  const file = await download
  expect(file.suggestedFilename()).toMatch(/\.csv$/)
  const csv = await readFile(String(await file.path()), 'utf8')
  // A header and one line per request
  expect(csv.trim().split(/\r?\n/)).toHaveLength(7)
  expect(csv).toContain('Annual leave')
}

/** APP-TEMPLATE-STAFF-REQUESTS-052 — OPS-02 */
async function expectFormsCollected(page: Page, url: string): Promise<void> {
  await page.goto(`${url}/forms`)
  await expect(page.getByRole('heading', { level: 1, name: 'Forms' })).toBeVisible()
  // The forms gathered in collections: the requests, and the onboarding
  for (const collection of ['Requests', 'Onboarding']) {
    await expect(page.getByRole('heading', { level: 2, name: collection })).toBeVisible()
  }
  await expect(page.getByRole('link', { name: 'Ask for time off' })).toBeVisible()
}

test.describe('US-TEMPLATE-STAFF-REQUESTS-012: Exports and collections', () => {
  const app = useSeededTemplate()

  test.beforeEach(async ({ page }) => {
    await signIn(page, app.url(), INES)
  })

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-051: OPS-01 · Export CSV above the time-off requests downloads a copy, a header and one line per request',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: Ines on the time-off responses
      // WHEN: she presses Export CSV
      // THEN: a CSV with a header and six lines
      await expectResponsesDownloaded(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-052: OPS-02 · the template adds a Forms page gathering its forms in collections',
    { tag: ['@spec', '@domain:templates'] },
    async ({ page }) => {
      // GIVEN: the template, where /forms lists the forms in collections
      // WHEN: Ines opens it
      // THEN: a Requests and an Onboarding collection, each form linked
      await expectFormsCollected(page, app.url())
    }
  )

  test(
    'APP-TEMPLATE-STAFF-REQUESTS-OPS-REGRESSION: the responses leave the desk as a file',
    { tag: ['@regression', '@domain:templates'] },
    async ({ page }) => {
      test.setTimeout(300_000)

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-051: a copy of the responses', async () => {
        await expectResponsesDownloaded(page, app.url())
      })

      await test.step('APP-TEMPLATE-STAFF-REQUESTS-052: the forms in collections', async () => {
        await expectFormsCollected(page, app.url())
      })
    }
  )
})
